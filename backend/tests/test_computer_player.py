"""Tests for the computer player of the quickmatch."""

from functools import cache

import numpy as np
import pytest

from app.services.checkout_solver import Solution, solve
from app.services.computer_player import (
    ThrownDart,
    spread_for_average,
    throw_visit,
)
from app.services.dartboard import TARGETS, build_hit_table, land
from app.services.match import DartBand


@cache
def _solution(spread: float, double_out: bool = True) -> Solution:
    return solve(build_hit_table(spread, spread, frozenset()), double_out)


def _throw(
    remaining: int, spread: float = 1, single_out: bool = False, seed: int = 1
) -> list[ThrownDart]:
    rng = np.random.default_rng(seed)
    solution = _solution(spread, not single_out)
    return throw_visit(solution, spread, remaining, single_out, rng)


class _Missing:
    """Generator that moves every dart by the same distance."""

    def __init__(self, dx: float, dy: float) -> None:
        self.offset = np.array([dx, dy])

    def normal(self, _mean: float, _spread: float, _size: int) -> np.ndarray:
        return self.offset


@pytest.mark.parametrize(
    ("x", "y", "expected"),
    [
        (0, 0, (50, DartBand.BULLSEYE)),
        (10, 0, (25, DartBand.BULL)),
        (0, 103, (60, DartBand.TRIPLE)),
        (0, 166, (40, DartBand.DOUBLE)),
        (0, 130, (20, DartBand.SINGLE)),
        (0, 171, (0, DartBand.MISS)),
    ],
)
def test_land(x, y, expected):
    assert land(x, y) == expected


def test_a_higher_average_needs_a_smaller_spread():
    spreads = [spread_for_average(average) for average in range(10, 101)]
    assert spreads == sorted(spreads, reverse=True)
    assert spread_for_average(39.3) == 20
    assert 5 < spread_for_average(100) < 8


def test_a_nearly_perfect_player_scores_with_triple_20():
    assert _throw(501) == [ThrownDart(60, DartBand.TRIPLE)] * 3


def test_a_nearly_perfect_player_takes_the_big_fish():
    assert _throw(170) == [
        ThrownDart(60, DartBand.TRIPLE),
        ThrownDart(60, DartBand.TRIPLE),
        ThrownDart(50, DartBand.BULLSEYE),
    ]


def test_the_visit_ends_with_the_finish():
    darts = _throw(40)
    assert sum(dart.value for dart in darts) == 40
    assert darts[-1].band in (DartBand.DOUBLE, DartBand.BULLSEYE)


def test_single_out_finishes_on_any_field():
    assert sum(dart.value for dart in _throw(1, single_out=True)) == 1


@pytest.mark.parametrize(
    ("spot", "value"),
    [("2", 2), ("T20", 60)],
    ids=["zero without a double", "too much"],
)
def test_the_visit_ends_with_a_bust(spot, value):
    fields = {target.field: target for target in TARGETS}
    aim, hit = fields["D1"], fields[spot]  # 2 left: only double 1 finishes
    darts = throw_visit(
        _solution(20), 20, 2, False, _Missing(hit.x - aim.x, hit.y - aim.y)
    )
    assert [dart.value for dart in darts] == [value]


@pytest.mark.parametrize("average", [20, 40, 80])
def test_the_average_is_reached(average):
    spread = spread_for_average(average)
    solution = _solution(spread)
    rng = np.random.default_rng(average)
    points = visits = 0
    for _leg in range(100):
        remaining = 501
        while remaining > 0:
            darts = throw_visit(solution, spread, remaining, False, rng)
            visits += 1
            left = remaining - sum(dart.value for dart in darts)
            on_double = darts[-1].band in (DartBand.DOUBLE, DartBand.BULLSEYE)
            if left >= 2 or (left == 0 and on_double):
                points += remaining - left
                remaining = left
    assert points / visits == pytest.approx(average, rel=0.15)
