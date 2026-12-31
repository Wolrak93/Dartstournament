"""Fields of the board at positions in mm (centre 0/0, x right, y up)."""

import numpy as np
from numpy.typing import ArrayLike

from app.services.dartboard import RINGS, SEGMENTS

_BULLSEYE, _BULL, _TRIPLE_IN, _TRIPLE_OUT, _DOUBLE_IN, _DOUBLE_OUT = RINGS


def polar(angle_deg: ArrayLike, radius: ArrayLike) -> np.ndarray:
    """Position from a clockwise angle (0 = top) and a radius."""
    a = np.radians(angle_deg)
    return np.stack([radius * np.sin(a), radius * np.cos(a)], -1)


def field_label(p: ArrayLike) -> str:
    """Field at a position, named as on the buttons of the app."""
    r = np.hypot(*p)
    n = SEGMENTS[int((np.degrees(np.arctan2(p[0], p[1])) % 360 + 9) // 18) % 20]
    if r <= _BULLSEYE:
        return "BE"
    if r <= _BULL:
        return "B"
    if r > _DOUBLE_OUT:
        return "0"
    if _TRIPLE_IN <= r <= _TRIPLE_OUT:
        return f"T{n}"
    return f"D{n}" if r >= _DOUBLE_IN else str(n)


def wire_distance(p: ArrayLike) -> float:
    """Distance to the next wire in mm."""
    r = np.hypot(*p)
    ring = min(abs(r - q) for q in RINGS)
    if r <= _BULL or r > _DOUBLE_OUT:
        return ring
    a = np.degrees(np.arctan2(p[0], p[1])) % 18
    return min(ring, r * np.radians(abs(a - 9)))


def neighbours(p: ArrayLike, reach: float = 8.0, count: int = 3) -> list[str]:
    """Other fields within reach, nearest first."""
    own = field_label(p)
    distances = _field_distances(np.asarray(p, float))
    near = sorted((d, name) for name, d in distances.items() if d <= reach)
    return [name for _, name in near if name != own][:count]


def _field_distances(p: np.ndarray) -> dict[str, float]:
    """Distance in mm from a position to every field (0 inside of it)."""
    r = float(np.hypot(*p))
    angle = np.degrees(np.arctan2(p[0], p[1]))
    found = {
        "BE": max(r - _BULLSEYE, 0.0),
        "B": max(_BULLSEYE - r, r - _BULL, 0.0),
        "0": max(_DOUBLE_OUT - r, 0.0),
    }
    for index, n in enumerate(SEGMENTS):
        inside = abs((angle - 18 * index + 180) % 360 - 180) <= 9
        sides = [polar(18 * index + side, 1.0) for side in (-9, 9)]

        def distance(low: float, high: float) -> float:
            if inside:
                return max(low - r, r - high, 0.0)
            # Outside of the wedge the nearest point is on one of its two wires
            return float(
                min(np.linalg.norm(p - u * np.clip(p @ u, low, high)) for u in sides)
            )

        found[str(n)] = min(
            distance(_BULL, _TRIPLE_IN), distance(_TRIPLE_OUT, _DOUBLE_IN)
        )
        found[f"T{n}"] = distance(_TRIPLE_IN, _TRIPLE_OUT)
        found[f"D{n}"] = distance(_DOUBLE_IN, _DOUBLE_OUT)
    return found
