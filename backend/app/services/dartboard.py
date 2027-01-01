"""Dartboard geometry and the scatter of throws.

A throw lands around the centre of its target. The deviation is normally
distributed with the same spread (sigma, in mm) in every direction.
"""

from __future__ import annotations

from collections.abc import Collection
from dataclasses import dataclass
from functools import cache

import numpy as np

from app.services.match import DartBand

# Numbers clockwise, starting at the top.
SEGMENTS = (20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5)

# Official radii in mm: bullseye, bull, then the two wires of triple and double ring
RINGS = (6.35, 15.9, 99.0, 107.0, 162.0, 170.0)
_R_BULLSEYE, _R_BULL = RINGS[:2]
_R_TRIPLE = RINGS[2:4]
_R_DOUBLE = RINGS[4:]

MAX_DART = 60
BULL = "Bull"


@dataclass(frozen=True)
class Target:
    """A field to aim at. BULL stands for bull and bullseye: same target point."""

    field: str
    points: int
    is_double: bool
    x: float
    y: float


def _build_targets() -> tuple[Target, ...]:
    targets = [Target(BULL, 25, False, 0.0, 0.0)]
    # The single is aimed at the centre of its large outer area.
    rings = (
        ("", 1, (_R_TRIPLE[1] + _R_DOUBLE[0]) / 2),
        ("D", 2, sum(_R_DOUBLE) / 2),
        ("T", 3, sum(_R_TRIPLE) / 2),
    )
    for index, number in enumerate(SEGMENTS):
        angle = np.radians(18 * index)
        for prefix, factor, radius in rings:
            targets.append(
                Target(
                    field=f"{prefix}{number}",
                    points=factor * number,
                    is_double=factor == 2,
                    x=float(radius * np.sin(angle)),
                    y=float(radius * np.cos(angle)),
                )
            )
    return tuple(targets)


TARGETS = _build_targets()
FIELDS = frozenset(target.field for target in TARGETS)


def score_points(x: np.ndarray, y: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Points and "is a double" for every position in mm (centre = 0, 0)."""
    radius = np.hypot(x, y)
    angle = np.degrees(np.arctan2(x, y))
    number = np.array(SEGMENTS)[((angle + 9) // 18).astype(int) % len(SEGMENTS)]
    in_triple = (radius >= _R_TRIPLE[0]) & (radius <= _R_TRIPLE[1])
    in_double = (radius >= _R_DOUBLE[0]) & (radius <= _R_DOUBLE[1])
    points = np.select(
        [radius <= _R_BULLSEYE, radius <= _R_BULL, radius > _R_DOUBLE[1]],
        [50, 25, 0],
        default=number * np.where(in_triple, 3, np.where(in_double, 2, 1)),
    )
    return points, in_double | (radius <= _R_BULLSEYE)


def land(x: float, y: float) -> tuple[int, DartBand]:
    """Value and band of a single dart at a position in mm."""
    points, is_double = score_points(np.array([x]), np.array([y]))
    value = int(points[0])
    radius = float(np.hypot(x, y))
    if value == 0:
        band = DartBand.MISS
    elif radius <= _R_BULLSEYE:
        band = DartBand.BULLSEYE
    elif radius <= _R_BULL:
        band = DartBand.BULL
    elif is_double[0]:
        band = DartBand.DOUBLE
    elif _R_TRIPLE[0] <= radius <= _R_TRIPLE[1]:
        band = DartBand.TRIPLE
    else:
        band = DartBand.SINGLE
    return value, band


@cache
def _scatter() -> tuple[np.ndarray, np.ndarray]:
    """Fixed, evenly spread sample of a normal distribution with sigma = 1.

    Not random, so the same profile always leads to the same suggestions.
    """
    size = 27_000
    index = np.arange(size)
    radius = np.sqrt(-2 * np.log(1 - (index + 0.5) / size))
    # Spiral with the golden angle: no two points share a radius or a direction.
    angle = index * np.pi * (3 - np.sqrt(5))
    return radius * np.cos(angle), radius * np.sin(angle)


@dataclass(frozen=True)
class HitTable:
    """Probability of every score, one row per target and one column per score."""

    any_field: np.ndarray
    doubles: np.ndarray  # only the part that lands in a double field


def build_hit_table(
    sigma: float, strong_sigma: float, strong_fields: Collection[str]
) -> HitTable:
    scatter_x, scatter_y = _scatter()
    any_field = np.zeros((len(TARGETS), MAX_DART + 1))
    doubles = np.zeros_like(any_field)
    for row, target in enumerate(TARGETS):
        spread = strong_sigma if target.field in strong_fields else sigma
        points, is_double = score_points(
            target.x + spread * scatter_x, target.y + spread * scatter_y
        )
        any_field[row] = np.bincount(points, minlength=MAX_DART + 1)
        doubles[row] = np.bincount(points[is_double], minlength=MAX_DART + 1)
    return HitTable(any_field / scatter_x.size, doubles / scatter_x.size)
