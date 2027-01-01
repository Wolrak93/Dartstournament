"""A dart as a line per camera, found between two still pictures, and its hit."""

from dataclasses import dataclass
from dataclasses import field as dc_field
from itertools import combinations, product

import cv2
import numpy as np

from app.camera.calibration import Camera
from app.camera.fields import field_label, polar, wire_distance

# Limit for the line of a dart, relative to the one that decides if there is a dart.
# The noise of the real cameras ends at 0.5; 0.4 to 0.6 give the same results.
FINE = 0.5
# Extra cost in mm of a line that is not the best one of its camera: for the shorter
# length, and in general. With them, the lines of the cameras are matched.
WORSE, SECOND = 1.0, 0.3


def region(cam: Camera) -> np.ndarray:
    """Part of the picture in which a dart in the board can be seen."""
    a = np.linspace(0, 360, 60, endpoint=False)
    ring = polar(a, 195)
    mask = np.zeros(cam.size[::-1], np.uint8)
    for z in (0, 40, 80, 110):
        pts = cam.space_to_px(np.c_[ring, np.full(len(a), z)])
        pts = pts[np.isfinite(pts).all(1)]
        if len(pts) > 3:
            pts = np.clip(pts, -4000, 4000).astype(np.int32)
            cv2.fillConvexPoly(mask, cv2.convexHull(pts), 255)
    return mask > 0


def difference(before: np.ndarray, after: np.ndarray, roi: np.ndarray) -> np.ndarray:
    """How much every pixel differs, independent of the overall brightness.

    1 is the limit from which on it counts as a change.
    """
    # Only the part around the region is calculated
    ys, xs = np.flatnonzero(roi.any(1)), np.flatnonzero(roi.any(0))
    box = np.s_[ys[0] : ys[-1] + 1, xs[0] : xs[-1] + 1]
    a, b, inside = before[box], after[box], roi[box]

    def total(img):
        return cv2.transform(img, np.ones((1, 3), np.float32))

    a, b = (np.float32(x) + 4 for x in (a, b))
    grid = np.s_[::5, ::5]
    level = a[grid].max(2)
    sample = inside[grid] & (level < 249) & (level > 29)
    if sample.sum() > 50:
        a *= np.median(b[grid][sample] / a[grid][sample], axis=0).astype(np.float32)
    a, b = (cv2.GaussianBlur(x, (0, 0), 0.7) for x in (a, b))
    k = np.ones((3, 3), np.uint8)
    d = cv2.max(cv2.subtract(cv2.erode(a, k), b), cv2.subtract(b, cv2.dilate(a, k)))
    d = total(cv2.max(d, np.zeros_like(d)))
    out = np.zeros(roi.shape, np.float32)
    # Dark areas are compared more strictly: a black point on a black field
    out[box] = d / (14 + 0.05 * total(a)) * inside
    return out


def mask(diff: np.ndarray, limit: float = 1.0, size: int = 12) -> np.ndarray:
    """Pixels above the limit without small specks."""
    found = (diff > limit).astype(np.uint8)
    found = cv2.morphologyEx(found, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
    n, lab, st, _ = cv2.connectedComponentsWithStats(found)
    keep = st[:, 4] >= size
    keep[0] = False
    return keep[lab]


def changes(before: np.ndarray, after: np.ndarray, roi: np.ndarray) -> np.ndarray:
    """Mask of the pixels that differ."""
    return mask(difference(before, after, roi))


@dataclass
class Axis:
    """Line of a dart on the board plane as seen by one camera."""

    point: np.ndarray  # front end of the visible dart in mm
    normal: np.ndarray
    offset: float
    away: np.ndarray  # direction from the tip to the flight
    length: float
    score: float = 0.0

    def distance(self, p: np.ndarray) -> float:
        return abs(self.normal @ p - self.offset)

    def gap(self, p: np.ndarray) -> float:
        """How far the tip lies in front of the visible part (negative: inside)."""
        return -(p - self.point) @ self.away


def _rough_lines(points, count):
    """The lines that cover the longest distance without big holes, best one first.

    Tries every direction instead of random ones: the same picture always gives the
    same lines. Returns (score, point, direction).
    """
    q = points[:: len(points) // 1200 + 1]
    middle = q.mean(0)
    q = q - middle
    found = []
    for angle in np.radians(np.arange(0, 180, 1.5)):
        d = np.array([np.cos(angle), np.sin(angle)])
        t = q @ np.array([-d[1], d[0]])
        s = np.floor(q @ d / 4).astype(int)
        s -= s.min()
        for shift in (0, 2.5):
            strip = np.floor((t + shift) / 5).astype(int)
            low = strip.min()
            filled = np.zeros((strip.max() - low + 1, s.max() + 1), bool)
            filled[strip - low, s] = True
            total = filled.sum(1)
            for k in np.flatnonzero(total >= 7):
                found.append((total[k], angle, (k + low + 0.5) * 5 - shift, filled[k]))
    found.sort(key=lambda f: -f[0])
    scored = []
    for total, angle, offset, filled in found[:150]:
        # Bins next to an empty stretch of more than 40 px count as another object
        s = np.flatnonzero(filled)
        runs = np.split(s, np.flatnonzero(np.diff(s) > 10) + 1)
        scored.append((max(len(run) for run in runs), total, angle, offset))
    scored.sort(reverse=True)
    lines = []
    for score, _, angle, offset in scored:
        d = np.array([np.cos(angle), np.sin(angle)])
        c = middle + offset * np.array([-d[1], d[0]])
        if score < 7 or len(lines) == count:
            break
        # Nearly the same line leads to the same result
        if all(
            abs(np.sin(angle - a)) > 0.07 or abs(offset - o) > 8
            for _, _, _, a, o in lines
        ):
            lines.append((score, c, d, angle, offset))
    return [line[:3] for line in lines]


def find_axes(
    new: np.ndarray, old: np.ndarray, cam: Camera, count: int = 3
) -> list[Axis]:
    """Possible centre lines of the thin object in new. old: earlier darts."""
    y, x = np.nonzero(new)
    if len(x) < 40:
        return []
    P = cam.undistort(np.c_[x, y])
    axes = []
    for score, c, d in _rough_lines(P, count):
        axis = _exact_line(P, old[y, x], c, d, cam)
        if axis is not None:
            axis.score = float(score)
            axes.append(axis)
    return axes


def _exact_line(P, was, c, d, cam):
    """The middle between both edges, only where the dart is thin."""
    for _ in range(4):
        m = np.array([-d[1], d[0]])
        s, t = (P - c) @ d, (P - c) @ m
        rows = []
        for q in range(int(s.min() // 3), int(s.max() // 3) + 1):
            a = (s >= 3 * q) & (s < 3 * q + 3) & (np.abs(t) < 45)
            if a.sum() < 3:
                continue
            u = np.sort(t[a])
            cuts = np.split(u, np.flatnonzero(np.diff(u) > 3) + 1)
            run = min(cuts, key=lambda z: max(z[0], -z[-1], 0))
            if max(run[0], -run[-1], 0) > 4 or len(run) < 3:
                continue
            hidden = was[a][np.abs(t[a] - run.mean()) < np.ptp(run) / 2 + 4].any()
            rows.append((3 * q + 1.5, (run[0] + run[-1]) / 2, np.ptp(run), hidden))
        if len(rows) < 5:
            return None
        R = np.array(rows, float)
        thin = R[:, 2] < 1.7 * max(np.percentile(R[:, 2], 35), 3)
        free = thin & (R[:, 3] == 0)
        use = free if free.sum() >= 8 else thin
        if use.sum() < 5:
            return None
        k = R[use]
        w = np.ones(len(k))
        for _ in range(8):
            slope, start = np.polyfit(k[:, 0], k[:, 1], 1, w=w)
            e = np.abs(k[:, 1] - slope * k[:, 0] - start)
            w = 1 / (1 + (e / max(1.5 * np.median(e), 0.3)) ** 2)
        c = c + m * start
        d = (d + m * slope) / np.hypot(1, slope)

    # The front end is the one closer to the foot point of the camera
    # Specks of a shadow in line with the dart do not belong to it
    runs = np.split(R[:, 0], np.flatnonzero(np.diff(R[:, 0]) > 7) + 1)
    longest = max(len(run) for run in runs)
    body = np.concatenate([run for run in runs if len(run) >= min(4, longest)])
    s0, s1 = body[0] - 1.5, body[-1] + 1.5
    ends = [c + d * s0, c + d * s1]
    depth = [(np.append(e / cam.half, 1) @ cam.H[2]) * cam.H[2, 2] for e in ends]
    mm = [cam.u_to_board(e) for e in ends]
    far = [np.linalg.norm(q - cam.foot) if z > 0 else 1e9 for q, z in zip(mm, depth)]
    f = int(np.argmin(far))
    tip = mm[f]
    if far[f] > 800:
        return None
    # Direction from a second point close by: the far end may be behind the horizon
    near = cam.u_to_board(ends[f] + (ends[1 - f] - ends[f]) * 0.1)
    away = (near - tip) / np.linalg.norm(near - tip)
    normal = np.array([-away[1], away[0]])
    return Axis(tip, normal, float(normal @ tip), away, float(s1 - s0))


@dataclass
class Hit:
    pos: np.ndarray
    field: str
    sure: bool
    reason: str
    views: int
    residual: float
    axes: list = dc_field(default_factory=list)


def _cross(axes):
    N = np.array([a.normal for a in axes])
    c = np.array([a.offset for a in axes])
    p = np.linalg.lstsq(N, c, rcond=None)[0]
    # A line is less exact the further the visible part is away from the hit
    w = np.array([1 / (0.4 + 0.015 * np.clip(a.gap(p), 0, 200)) for a in axes])
    p = np.linalg.lstsq(N * w[:, None], c * w, rcond=None)[0]
    return p, float(np.abs(N @ p - c).max()), np.linalg.svd(N)[1].min()


def locate(found: list[list[Axis]]) -> Hit | None:
    """Combine the lines of all cameras. found: the possible lines per camera."""
    found = [[a for a in f if a is not None] for f in found]
    seen = [f for f in found if f]
    if not seen:
        return None
    possible = []
    for k in range(len(seen), 1, -1):
        for cams in combinations(seen, k):
            for group in product(*cams):
                p, e, angle = _cross(group)
                gaps = [a.gap(p) for a in group]
                if angle < 0.25 or np.linalg.norm(p) > 260:
                    continue
                # A large gap is normal: a black barrel is invisible on a black field
                if min(gaps) < -25 or e > 4:
                    continue
                wrong_end = max(0, -min(gaps) - 6) * 0.1
                # A line that is not the best one of its camera needs a good reason
                worse = sum(1 - a.score / f[0].score for a, f in zip(group, cams))
                second = sum(a is not f[0] for a, f in zip(group, cams))
                cost = e + min(0.01 * max(gaps), 1) + wrong_end + 3 * (len(seen) - k)
                cost += WORSE * worse + SECOND * second
                possible.append((cost, p, e, k, group))
    if not possible:
        # Only one usable camera: the visible end of the dart
        a = min((f[0] for f in seen), key=lambda q: -q.length)
        return Hit(a.point, field_label(a.point), False, "nur 1 Kamera", 1, 0.0, [a])
    _, p, e, k, axes = min(possible, key=lambda c: c[0])
    axes = list(axes)
    reasons = []
    if k < len(seen):
        reasons.append("Kameras uneinig")
    if len(found) > 2 and k < 3 and k == len(seen):
        reasons.append("nur 2 Kameras")
    if e > 1.5:
        reasons.append("ungenau")
    if wire_distance(p) < 1.5:
        reasons.append("knapp am Draht")
    # Two agreeing cameras are fine as long as the wire is not close
    sure = not reasons or (reasons == ["nur 2 Kameras"] and wire_distance(p) > 2.5)
    return Hit(p, field_label(p), sure, ", ".join(reasons), k, e, axes)
