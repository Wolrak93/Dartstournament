"""Three virtual cameras on the light ring, with known hits.

The positions come from phone photos of the real board. The lens distortion uses
another formula than the calibration, so the tests are not circular.
"""

from collections.abc import Iterator

import cv2
import numpy as np

from app.camera.calibration import CLICK_ANGLES, Camera, calibrate
from app.camera.fields import polar
from app.services.dartboard import RINGS

SIZE = (1280, 720)
FOCAL = 616.0  # about 100 degrees diagonally
LENS = (-0.10, 0.012)
POSITIONS = ((-267, 178, 200), (-3, -310, 215), (290, 195, 170))
BARRELS = {
    "brass": (70, 125, 170),
    "black": (32, 30, 30),
    "silver": (175, 175, 175),
    "red": (50, 45, 170),
}


def _texture(rng: np.random.Generator) -> np.ndarray:
    """Picture of the board and the surround, 3 px per mm, 960 mm wide."""
    n = 2880
    y, x = np.mgrid[0:n, 0:n].astype(np.float32)
    x, y = (x - n / 2) / 3, (n / 2 - y) / 3
    r = np.hypot(x, y)
    index = (((np.degrees(np.arctan2(x, y)) % 360) + 9) // 18).astype(int) % 20
    dark = index % 2 == 0
    img = np.where(dark[..., None], (38, 38, 38), (165, 200, 215)).astype(np.float32)
    ring = ((r > 99) & (r < 107)) | ((r > 162) & (r < 170))
    img[ring & dark] = (70, 60, 200)
    img[ring & ~dark] = (60, 135, 25)
    img[r < 15.9] = (60, 135, 25)
    img[r < 6.35] = (70, 60, 200)
    img[r > 170] = (30, 30, 30)
    img[r > 225] = (70, 70, 72)
    img[r > 350] = (105, 110, 112)
    blot = cv2.resize(rng.normal(0, 1, (360, 360)).astype(np.float32), (n, n))
    img += (blot * 5)[..., None]
    for q in RINGS:
        cv2.circle(img, (n // 2, n // 2), int(q * 3), (170, 170, 170), 3)
    for s in range(20):
        p, q = polar(18 * s + 9, np.array([15.9, 176])) * [3, -3] + n / 2
        cv2.line(img, np.int32(p).tolist(), np.int32(q).tolist(), (170, 170, 170), 4)
    return np.clip(img, 0, 255).astype(np.uint8)


class SimCamera:
    def __init__(self, position: tuple, rng: np.random.Generator) -> None:
        c = np.array(position, float)
        look = c * [0.12, 0.12, 0] - c
        z = look / np.linalg.norm(look)
        x = np.cross(z, [0, 1, 0]) if abs(z[1]) < 0.75 else np.array([1.0, 0, 0])
        x -= z * (x @ z)
        x /= np.linalg.norm(x)
        y = np.cross(z, x)
        roll = np.radians(rng.normal(0, 5))
        x, y = np.cos(roll) * x + np.sin(roll) * y, np.cos(roll) * y - np.sin(roll) * x
        self.R, self.c = np.array([x, y, z]), c

    def depth(self, p: np.ndarray) -> np.ndarray:
        return (np.asarray(p, float) - self.c) @ self.R[2]

    def project(self, p: np.ndarray) -> np.ndarray:
        q = (np.asarray(p, float) - self.c) @ self.R.T
        u = q[..., :2] / np.maximum(q[..., 2:], 1.0)
        r2 = np.minimum((u**2).sum(-1, keepdims=True), 3.0)
        d = u * (1 + LENS[0] * r2 + LENS[1] * r2**2)
        return d * FOCAL + np.array(SIZE) / 2

    def board_picture(self, texture: np.ndarray) -> np.ndarray:
        w, h = SIZE
        px = np.stack(np.meshgrid(np.arange(w), np.arange(h)), -1).astype(float)
        d = (px - np.array(SIZE) / 2) / FOCAL
        u = d.copy()
        for _ in range(15):
            r2 = (u**2).sum(-1, keepdims=True)
            u = d / (1 + LENS[0] * r2 + LENS[1] * r2**2)
        ray = np.concatenate([u, np.ones((h, w, 1))], -1) @ self.R
        t = -self.c[2] / np.where(np.abs(ray[..., 2]) < 1e-6, 1e-6, ray[..., 2])
        hit = self.c + ray * t[..., None]
        m = (hit[..., :2] * [3, -3] + texture.shape[0] / 2).astype(np.float32)
        img = cv2.remap(texture, m, None, cv2.INTER_AREA, borderValue=(105, 110, 112))
        img[t <= 0] = (95, 98, 100)
        return img


class Dart:
    def __init__(
        self, tip: tuple, rng: np.random.Generator, colour: str = "brass"
    ) -> None:
        self.tip = np.array([*tip, 0.0])
        lean = np.radians(rng.normal([0, 7], [5, 5]))  # the flight hangs or stands up
        d = np.array([np.sin(lean[0]), np.sin(lean[1]), 1.0])
        self.d = d / np.linalg.norm(d)
        self.colour = np.array(BARRELS[colour], float)
        self.shaft = np.array([(25, 25, 25), (40, 40, 190)][rng.integers(2)], float)
        self.flight = rng.integers(30, 220, 3).astype(float)
        self.turn = rng.uniform(0, np.pi / 2)
        self.shadow = rng.uniform(0, 2 * np.pi, 2)

    def pieces(self) -> Iterator[tuple[float, float, np.ndarray]]:
        """Discs along the axis: distance from the tip, radius and colour."""
        for s in np.arange(0, 25, 0.6):
            yield s, 1.15, np.array([45.0, 45, 45])
        for s in np.arange(25, 76, 0.6):
            groove = int(s) % 5 == 0
            yield s, 3.3 if s > 29 else 2.4, self.colour * (0.45 if groove else 1)
        for s in np.arange(76, 112, 0.8):
            yield s, 2.2, self.shaft


def render(cam: SimCamera, background: np.ndarray, darts: list[Dart]) -> np.ndarray:
    img = background.copy()
    for dart in darts:  # soft shadows on the board
        layer = img.copy()
        for a in dart.shadow:
            end = dart.tip + np.array([np.cos(a), np.sin(a), 0]) * 35
            p, q = cam.project([dart.tip, end])
            cv2.line(layer, np.int32(p).tolist(), np.int32(q).tolist(), (0, 0, 0), 5)
        img = cv2.addWeighted(cv2.GaussianBlur(layer, (0, 0), 2), 0.18, img, 0.82, 0)
    todo = []
    for dart in darts:
        for s, r, c in dart.pieces():
            p = dart.tip + dart.d * s
            todo.append((cam.depth(p), "disc", p, r, c))
        u = np.cross(dart.d, [0, 1, 0])
        u /= np.linalg.norm(u)
        v = np.cross(dart.d, u)
        for k in range(4):
            a = dart.turn + k * np.pi / 2
            w = np.cos(a) * u + np.sin(a) * v
            b, e = dart.tip + dart.d * 106, dart.tip + dart.d * 146
            fin = np.array([b, b + w * 17 + dart.d * 10, e + w * 17, e])
            shade = dart.flight * (0.75 + 0.12 * k)
            todo.append((cam.depth(fin.mean(0)), "fin", fin, 0, shade))
    todo.sort(key=lambda q: -q[0])
    for depth, kind, p, r, c in todo:
        if depth < 15:
            continue
        if kind == "disc":
            q = np.int32(cam.project(p) * 16).tolist()
            radius = max(int(r * FOCAL / depth * 16), 8)
            cv2.circle(img, q, radius, c.tolist(), -1, cv2.LINE_AA, 4)
        else:
            q = np.int32(np.clip(cam.project(p), -3000, 4000) * 16)
            cv2.fillPoly(img, [q], c.tolist(), cv2.LINE_AA, 4)
    return img


class Simulation:
    """Scene with darts; read() returns noisy, compressed pictures."""

    def __init__(self, seed: int = 0) -> None:
        self.rng = np.random.default_rng(seed)
        texture = _texture(self.rng)
        self.cams = [SimCamera(p, self.rng) for p in POSITIONS]
        self.backgrounds = [c.board_picture(texture) for c in self.cams]
        self.darts: list[Dart] = []
        small = (SIZE[1] // 2, SIZE[0] // 2, 3)
        self.noise = [
            cv2.resize(self.rng.normal(0, 4.5, small).astype(np.float32), SIZE)
            for _ in range(8)
        ]
        self.refresh()

    def refresh(self) -> None:
        self.clean = [
            render(c, b, self.darts) for c, b in zip(self.cams, self.backgrounds)
        ]

    def throw(self, tip: tuple, colour: str = "brass") -> None:
        self.darts.append(Dart(tip, self.rng, colour))
        self.refresh()

    def pull(self, count: int = 99) -> None:
        del self.darts[:count]
        self.refresh()

    def read(self) -> list[np.ndarray]:
        out = []
        for img in self.clean:
            light = 1 + self.rng.normal(0, 0.012)
            noise = np.roll(
                self.noise[self.rng.integers(8)], self.rng.integers(500, size=2), (0, 1)
            )
            jpg = cv2.addWeighted(img.astype(np.float32), light, noise, 1, 0)
            jpg = cv2.convertScaleAbs(cv2.max(jpg, 0))
            data = cv2.imencode(".jpg", jpg, [cv2.IMWRITE_JPEG_QUALITY, 85])[1]
            out.append(cv2.imdecode(data, cv2.IMREAD_COLOR))
        return out

    def click_points(self, i: int, error: float = 3.0) -> np.ndarray:
        p = polar(np.array(list(CLICK_ANGLES.values())), RINGS[5])
        px = self.cams[i].project(np.c_[p, np.zeros(4)])
        return px + self.rng.normal(0, error, px.shape)


def calibrated(seed: int = 3) -> tuple[Simulation, list[Camera]]:
    """A simulation and its three cameras, measured like the real ones."""
    sim = Simulation(seed)
    pictures = sim.read()
    cams = []
    for i, picture in enumerate(pictures):
        cam, error, _ = calibrate(picture, sim.click_points(i, 4))
        assert error < 0.5
        cams.append(cam)
    return sim, cams
