"""Tests for the dartboard geometry and the scatter of throws."""

import math

import numpy as np
import pytest

from app.services.dartboard import BULL, FIELDS, TARGETS, build_hit_table, score_points

ROW = {target.field: row for row, target in enumerate(TARGETS)}


def _at(radius: float, degrees: float) -> tuple[int, bool]:
    """Points at a radius and a clockwise angle from the top."""
    angle = math.radians(degrees)
    points, is_double = score_points(
        np.array([radius * math.sin(angle)]), np.array([radius * math.cos(angle)])
    )
    return int(points[0]), bool(is_double[0])


@pytest.mark.parametrize(
    ("radius", "degrees", "expected"),
    [
        (0, 0, (50, True)),
        (6.3, 0, (50, True)),
        (6.4, 0, (25, False)),
        (15.8, 0, (25, False)),
        (16, 0, (20, False)),
        (98.9, 0, (20, False)),
        (99.1, 0, (60, False)),
        (106.9, 0, (60, False)),
        (107.1, 0, (20, False)),
        (161.9, 0, (20, False)),
        (162.1, 0, (40, True)),
        (169.9, 0, (40, True)),
        (170.1, 0, (0, False)),
        # Borders of the segment: 5 | 20 | 1
        (130, -9.1, (5, False)),
        (130, -8.9, (20, False)),
        (130, 8.9, (20, False)),
        (130, 9.1, (1, False)),
        (130, 90, (6, False)),
        (130, 180, (3, False)),
        (130, 270, (11, False)),
    ],
)
def test_score_points(radius, degrees, expected):
    assert _at(radius, degrees) == expected


def test_points_on_the_border_between_5_and_20():
    """Rounding must not lead to a segment that does not exist."""
    angle = np.nextafter(-9, -10)  # so close that adding 9 and taking % 360 gives 360
    radii = np.linspace(20, 160, 2000)
    points, _ = score_points(
        radii * np.sin(np.radians(angle)), radii * np.cos(np.radians(angle))
    )
    assert set(points) <= {5, 15, 20, 60}


def test_targets_are_61_different_fields():
    assert len(TARGETS) == len(FIELDS) == 61
    assert {"20", "D16", "T19", BULL} <= FIELDS


def test_every_target_point_lies_in_its_field():
    for target in TARGETS:
        points, is_double = score_points(np.array([target.x]), np.array([target.y]))
        if target.field == BULL:
            assert points[0] == 50
        else:
            assert (points[0], is_double[0]) == (target.points, target.is_double)


@pytest.mark.parametrize("sigma", [10, 25, 60])
def test_probabilities_add_up_to_one(sigma):
    hits = build_hit_table(sigma, sigma, ())
    np.testing.assert_allclose(hits.any_field.sum(axis=1), 1)
    assert (hits.doubles <= hits.any_field).all()


@pytest.mark.parametrize("sigma", [10, 25, 60])
def test_bull_matches_the_exact_formula(sigma):
    hits = build_hit_table(sigma, sigma, ())
    bullseye = hits.doubles[ROW[BULL], 50]
    bull_or_better = hits.any_field[ROW[BULL], [25, 50]].sum()

    def exact(radius: float) -> float:
        return 1 - math.exp(-(radius**2) / (2 * sigma**2))

    assert bullseye == pytest.approx(exact(6.35), rel=0.005)
    assert bull_or_better == pytest.approx(exact(15.9), rel=0.005)


def test_strong_fields_use_their_own_spread():
    normal = build_hit_table(25, 25, ())
    strong = build_hit_table(25, 12, {"D16", "20"})
    assert strong.doubles[ROW["D16"], 32] > 2 * normal.doubles[ROW["D16"], 32]
    assert strong.any_field[ROW["20"], 20] > normal.any_field[ROW["20"], 20]
    for field in ("D20", "T20", "D8"):
        np.testing.assert_array_equal(
            strong.any_field[ROW[field]], normal.any_field[ROW[field]]
        )
