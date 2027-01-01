"""Camera model (lens distortion + homography), measured from one picture."""

from collections.abc import Sequence

import cv2
import numpy as np
from numpy.typing import ArrayLike

from app.camera.fields import polar
from app.services.dartboard import RINGS

# The user clicks the outer corners of the double ring between these numbers.
CLICK_ANGLES = {"20 und 1": 9, "6 und 10": 99, "3 und 19": 189, "11 und 14": 279}
FIT_POINTS, FIT_ERROR = 150, 1.0  # a right calibration has about 300 points, 0.5 mm


class CalibrationError(ValueError):
    """The calibration failed for a known reason. The text is for the user."""


class Camera:
    """Maps pixels to the board plane. "u" are pixels without lens distortion."""

    def __init__(self, size: Sequence[int], params: ArrayLike) -> None:
        self.size = tuple(size)  # width, height
        self.half = self.size[0] / 2
        self.centre = np.array(self.size) / 2
        self.p = np.asarray(params, float)  # 8 x homography, k1, k2
        self.H = np.append(self.p[:8], 1).reshape(3, 3)
        self.G = np.linalg.inv(self.H)
        self._pose()

    def undistort(self, px: ArrayLike) -> np.ndarray:
        q = (np.asarray(px, float) - self.centre) / self.half
        r2 = (q**2).sum(-1, keepdims=True)
        return q * (1 + self.p[8] * r2 + self.p[9] * r2**2) * self.half

    def distort(self, u: ArrayLike) -> np.ndarray:
        q = np.asarray(u, float) / self.half
        ru = np.linalg.norm(q, axis=-1, keepdims=True)
        r = ru.copy()
        for _ in range(12):
            r = ru / np.maximum(1 + self.p[8] * r**2 + self.p[9] * r**4, 0.2)
        return (
            q * np.where(ru > 0, r / np.maximum(ru, 1e-9), 1) * self.half + self.centre
        )

    def u_to_board(self, u: ArrayLike) -> np.ndarray:
        q = np.asarray(u, float) / self.half
        h = q @ self.H[:, :2].T + self.H[:, 2]
        return h[..., :2] / h[..., 2:]

    def board_to_u(self, b: ArrayLike) -> np.ndarray:
        h = np.asarray(b, float) @ self.G[:, :2].T + self.G[:, 2]
        return h[..., :2] / h[..., 2:] * self.half

    def to_board(self, px: ArrayLike) -> np.ndarray:
        return self.u_to_board(self.undistort(px))

    def to_px(self, b: ArrayLike) -> np.ndarray:
        return self.distort(self.board_to_u(b))

    def _pose(self) -> None:
        """Focal length and position of the camera (needed for heights only)."""
        a, b = self.G[:, 0], self.G[:, 1]
        with np.errstate(all="ignore"):
            f = np.array(
                [
                    -(a[0] * b[0] + a[1] * b[1]) / (a[2] * b[2]),
                    (a[0] ** 2 + a[1] ** 2 - b[0] ** 2 - b[1] ** 2)
                    / (b[2] ** 2 - a[2] ** 2),
                ]
            )
        weight = np.array([abs(a[2] * b[2]), abs(b[2] ** 2 - a[2] ** 2)])
        ok = np.isfinite(f) & (f > 0.05) & (f < 25)
        focal = (
            np.sqrt((f[ok] * weight[ok]).sum() / weight[ok].sum()) if ok.any() else 1
        )
        m = np.diag([1 / focal, 1 / focal, 1]) @ self.G
        m /= (np.linalg.norm(m[:, 0]) + np.linalg.norm(m[:, 1])) / 2
        if m[2, 2] < 0:
            m = -m
        r3 = np.cross(m[:, 0], m[:, 1])
        rot = np.c_[m[:, :2], r3]
        self.position = -np.linalg.inv(rot) @ m[:, 2]  # x, y, height above the board
        self.P = np.diag([focal, focal, 1]) @ np.c_[rot, m[:, 2]]
        self.foot = self.position[:2]

    def space_to_px(self, xyz: ArrayLike) -> np.ndarray:
        h = np.asarray(xyz, float) @ self.P[:, :3].T + self.P[:, 3]
        u = h[..., :2] / np.where(h[..., 2:] > 1e-3, h[..., 2:], np.nan) * self.half
        return self.distort(u)


def _chroma(image: np.ndarray) -> np.ndarray:
    """Red against green: the colours of the rings."""
    lab = cv2.cvtColor(image, cv2.COLOR_BGR2LAB).astype(np.float32)
    return cv2.GaussianBlur(lab[..., 1] - 128, (0, 0), 0.7)


def _sample(img: np.ndarray, px: np.ndarray) -> np.ndarray:
    m = px.astype(np.float32).reshape(-1, 1, 2)
    return cv2.remap(img, m, None, cv2.INTER_LINEAR, borderValue=-999).ravel()


def _measure(
    chroma: np.ndarray, cam: Camera, window: float
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Find the colour borders of the double and triple ring.

    Returns pixels, true mm and the direction in which each point was measured: a ring
    only tells the radius, a wire between two numbers only the angle.
    """
    px, mm, direction = [], [], []

    def add(profile, points, value, true, angle):
        above = np.flatnonzero((profile[:-1] - value) * (profile[1:] - value) <= 0)
        if len(above) == 1:
            px.append(points[above[0]])
            mm.append(true)
            direction.append(polar(angle, 1.0))

    for s in range(20):
        sign = 1 if s % 2 == 0 else -1  # the 20 has red rings
        for da in (-6, -3, 0, 3, 6):
            for inner, outer in (RINGS[2:4], RINGS[4:6]):
                # The middle of a ring stays correct even if the picture is blurred
                middle = (inner + outer) / 2
                r = np.arange(middle - 4 - window, middle + 4 + window, 0.1)
                pts = cam.to_px(polar(18 * s + da, r))
                v = sign * _sample(chroma, pts)
                if np.abs(v).max() > 200:
                    continue
                low = np.median(np.r_[v[:15], v[-15:]])
                top = int(np.argmax(v))
                if v[top] - low < 10:
                    continue
                inside = v > (v[top] + low) / 2
                i = j = top
                while i > 0 and inside[i - 1]:
                    i -= 1
                while j < len(v) - 1 and inside[j + 1]:
                    j += 1
                if i > 0 and j < len(v) - 1 and 4 < r[j] - r[i] < 14:
                    px.append((pts[i] + pts[j]) / 2)
                    mm.append(polar(18 * s + da, middle))
                    direction.append(polar(18 * s + da, 1.0))
        for r in (102, 103, 104, 165, 166, 167):
            a = 18 * s + 9 + np.degrees(np.arange(-window, window, 0.1) / r)
            pts = cam.to_px(polar(a, r))
            v = sign * _sample(chroma, pts)
            if np.abs(v).max() > 200:
                continue
            left, right = np.median(v[:12]), np.median(v[-12:])
            if left > 7 and right < -7:
                add(v, pts, (left + right) / 2, polar(18 * s + 9, r), 18 * s + 99)
    return np.array(px), np.array(mm), np.array(direction)


def _fit(
    size: Sequence[int],
    params: np.ndarray,
    px: np.ndarray,
    mm: np.ndarray,
    direction: np.ndarray,
    with_lens: bool,
    tolerance: float,
) -> tuple[np.ndarray, np.ndarray]:
    """Robust Gauss-Newton fit of the camera parameters."""
    p = np.array(params, float)
    n = 10 if with_lens else 8

    def residual(q):
        return ((Camera(size, q).to_board(px) - mm) * direction).sum(1)

    lam = 1e-3
    r = residual(p)
    for _ in range(30):
        d = np.abs(r)
        s = max(tolerance * np.median(d), 0.15)
        w = 1 / (1 + (d / s) ** 2) ** 2
        J = np.empty((len(r), n))
        for i in range(n):
            q = p.copy()
            h = max(abs(p[i]) * 1e-5, 1e-6)
            q[i] += h
            J[:, i] = (residual(q) - r) / h
        A = J.T @ (w[:, None] * J)
        q = p.copy()
        q[:n] -= np.linalg.solve(A + lam * np.diag(np.diag(A)), J.T @ (w * r))
        new = residual(q)
        if (w * new**2).sum() < (w * r**2).sum():
            done = (w * r**2).sum() - (w * new**2).sum() < 1e-8 * (w * r**2).sum()
            p, r, lam = q, new, lam / 5
            if done:
                break
        else:
            lam *= 8
            if lam > 1e8:
                break
    return p, np.abs(r)


def calibrate(image: np.ndarray, clicks: ArrayLike) -> tuple[Camera, float, int]:
    """clicks: pixels in the order of CLICK_ANGLES.

    Returns the camera, its error in mm and the number of measured points.
    """
    size = image.shape[1::-1]
    q = (np.asarray(clicks, float) - np.array(size) / 2) / (size[0] / 2)
    target = polar(np.array(list(CLICK_ANGLES.values())), RINGS[5])
    H, _ = cv2.findHomography(q, target)
    params = np.append((H / H[2, 2]).ravel()[:8], [0, 0])
    chroma = _chroma(image)
    for step, window in enumerate((9, 7, 5, 4, 4, 4, 4)):
        px, mm, way = _measure(chroma, Camera(size, params), window)
        if len(px) < 60:
            raise CalibrationError(
                "Zu wenige Feldgrenzen gefunden - bitte neu klicken."
            )
        # Tolerant at first: the edges of the board are far off after the clicks
        tolerance = 4 if step < 4 else 1.5
        params, error = _fit(size, params, px, mm, way, step > 0, tolerance)
    good = error < 2.5
    if good.mean() < 0.6:
        raise CalibrationError("Das Raster passt nicht zum Board - bitte neu klicken.")
    return Camera(size, params), float(np.sqrt((error[good] ** 2).mean())), len(px)


def fit(image: np.ndarray, cam: Camera) -> tuple[int, float]:
    """Number of all measured points, also of those that do not match, and the median
    error in mm; (n, inf) below 30 points.
    """
    px, mm, way = _measure(_chroma(image), cam, 4)
    if len(px) < 30:
        return len(px), float("inf")
    error = np.abs(((cam.to_board(px) - mm) * way).sum(1))
    return len(px), float(np.median(error))


def shows_board(image: np.ndarray, cam: Camera) -> bool:
    """Whether the whole board is visible at the place where the calibration has it."""
    points, error = fit(image, cam)
    return points >= FIT_POINTS and error < FIT_ERROR


def draw_grid(image: np.ndarray, cam: Camera) -> np.ndarray:
    """Draw the wires into the picture, to check a calibration by eye."""
    for r in RINGS:
        pts = cam.to_px(polar(np.linspace(0, 360, 121), r))
        cv2.polylines(image, [np.int32(pts)], False, (255, 255, 0), 1, cv2.LINE_AA)
    for s in range(20):
        pts = cam.to_px(polar(18 * s + 9, np.linspace(RINGS[1], RINGS[5], 12)))
        cv2.polylines(image, [np.int32(pts)], False, (255, 255, 0), 1, cv2.LINE_AA)
    return image
