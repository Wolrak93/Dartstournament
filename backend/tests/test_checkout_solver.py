"""Tests for the checkout solver."""

from functools import cache

import numpy as np
import pytest

from app.services.checkout_solver import (
    MAX_REMAINING,
    Solution,
    follow_plan,
    plan_finish,
    plan_visit,
    solve,
)
from app.services.dartboard import BULL, TARGETS, build_hit_table


@cache
def _solution(
    sigma: int, double_out: bool = True, strong: tuple[str, ...] = ()
) -> Solution:
    return solve(build_hit_table(sigma, 12, strong), double_out)


def _route(solution: Solution, remaining: int, darts: int = 3) -> str:
    targets, left = follow_plan(plan_visit(solution, remaining), remaining, darts)
    return " ".join(targets) + (f" → {left}" if left else "")


@pytest.mark.parametrize(
    ("sigma", "expected"),
    [
        (12, {50: "18 D16", 61: "B D18", 100: "T20 D20", 170: "T20 T20 BE"}),
        (25, {50: "18 D16", 61: "B D18", 100: "T20 D20", 170: "T19 T19 16 → 40"}),
        (40, {50: "BE", 61: "B D18", 100: "T7 T19 D11", 170: "T7 T7 T7 → 107"}),
    ],
)
def test_reference_routes_double_out(sigma, expected):
    solution = _solution(sigma)
    assert {score: _route(solution, score) for score in expected} == expected


def test_reference_routes_single_out():
    solution = _solution(25, double_out=False)
    assert _route(solution, 20) == "20"
    assert _route(solution, 25) == "B"
    assert _route(solution, 100) == "T20 20 20"


def test_last_dart_sets_up_a_double_instead_of_a_risky_bullseye():
    plan = plan_visit(_solution(25), 100)
    assert follow_plan(plan, 50, 1) == (["18"], 32)


def test_strong_field_changes_the_route():
    assert _route(_solution(25), 40) == "D20"
    assert _route(_solution(25, strong=("D16",)), 40) == "8 D16"


@pytest.mark.parametrize("double_out", [True, False])
@pytest.mark.parametrize("sigma", [12, 60])
def test_no_target_busts_when_hit(sigma, double_out):
    solution = _solution(sigma, double_out)
    doubles = {t.field for t in TARGETS if t.is_double} | {"BE"}
    for start in range(2 if double_out else 1, MAX_REMAINING + 1):
        for (remaining, _darts), (label, points) in plan_visit(solution, start).items():
            left = remaining - points
            if left == 0:
                assert label in doubles or not double_out
            else:
                assert left >= (2 if double_out else 1)


def test_visits_grow_with_the_spread():
    visits = [_solution(sigma).visits[2:] for sigma in (12, 25, 40)]
    assert (visits[0] < visits[1]).all()
    assert (visits[1] < visits[2]).all()


def test_plan_covers_every_situation_of_a_visit():
    plan = plan_visit(_solution(25), 100)
    assert [r for r, darts in plan if darts == 3] == [100]
    assert {r for r, darts in plan if darts == 2} == set(range(40, 101))
    assert {r for r, darts in plan if darts == 1} == set(range(2, 101))


def test_visit_may_start_above_the_highest_solved_score():
    plan = plan_visit(_solution(25), 250)
    assert follow_plan(plan, 190, 2) == (["T19", "T19"], 76)
    assert not any(darts == 3 for _, darts in plan)
    assert plan_visit(_solution(25), 501) == {}


# ---------------------------------------------------------------------------
# Finish in this visit
# ---------------------------------------------------------------------------


def _finish(solution: Solution, remaining: int, darts: int = 3) -> str:
    targets, left = follow_plan(plan_finish(solution), remaining, darts)
    assert left == 0
    return " ".join(targets)


def test_reference_routes_for_a_finish_in_this_visit():
    expected = {40: "D20", 50: "BE", 100: "T20 D20", 170: "T20 T20 BE"}
    assert {score: _finish(_solution(35), score) for score in expected} == expected
    assert _finish(_solution(35, double_out=False), 100) == "T20 20 20"


def test_finish_depends_on_the_strong_fields():
    assert _finish(_solution(25), 40) == "D20"
    assert _finish(_solution(25, strong=("D16",)), 40) == "8 D16"


@pytest.mark.parametrize("double_out", [True, False])
@pytest.mark.parametrize("sigma", [10, 60])
def test_every_possible_finish_is_found(sigma, double_out):
    plan = plan_finish(_solution(sigma, double_out))
    last = {t.points for t in TARGETS if t.is_double or not double_out} | {50}
    fields = {t.points for t in TARGETS} | {50}
    possible = last
    for darts in (1, 2, 3):
        assert {score for score, left in plan if left == darts} == possible
        assert all(follow_plan(plan, score, darts)[1] == 0 for score in possible)
        possible = possible | {rest + field for rest in possible for field in fields}


@pytest.mark.parametrize("double_out", [True, False])
def test_finish_has_the_best_chance(double_out):
    """Compared with a plain recursion over all targets that lead to a finish."""
    hits = build_hit_table(30, 30, ())
    plan = plan_finish(_solution(30, double_out))
    lowest = 2 if double_out else 1

    @cache
    def chances(remaining: int, darts: int) -> dict[str, float]:
        result = {}
        for row, target in enumerate(TARGETS):
            points, label = target.points, target.field
            finishes = target.is_double or not double_out
            if label == BULL:
                label = "BE" if remaining == 50 else "B"
                points, finishes = (50, True) if remaining == 50 else (25, finishes)
            left = remaining - points
            if not (left == 0 and finishes) and best(left, darts - 1) == 0:
                continue
            table = hits.doubles if double_out else hits.any_field
            chance = table[row, remaining] if remaining <= 60 else 0.0
            for score, share in enumerate(hits.any_field[row]):
                if share > 0 and remaining - score >= lowest:
                    chance += share * best(remaining - score, darts - 1)
            result[label] = chance
        return result

    def best(remaining: int, darts: int) -> float:
        if darts == 0 or remaining < lowest:
            return 0.0
        return max(chances(remaining, darts).values(), default=0.0)

    for remaining in (*range(lowest, 62), 100, 121, 170):
        for darts in (1, 2, 3):
            options = chances(remaining, darts)
            assert ((remaining, darts) in plan) == bool(options)
            if options:
                label, _points = plan[remaining, darts]
                assert options[label] == pytest.approx(max(options.values()), rel=1e-9)


# ---------------------------------------------------------------------------
# Comparison with a simple and slow solver
# ---------------------------------------------------------------------------


def _solve_simply(sigma: int, double_out: bool, highest: int) -> list[float]:
    """Same rules, written as a plain recursion without NumPy tricks."""
    hits = build_hit_table(sigma, sigma, ())
    lowest = 2 if double_out else 1
    visits = [0.0] * (highest + 1)

    def allowed(row: int, remaining: int) -> bool:
        target = TARGETS[row]
        points, finishes = target.points, target.is_double or not double_out
        if target.field == BULL and remaining == 50:
            points, finishes = 50, True
        left = remaining - points
        return left >= lowest or (left == 0 and finishes)

    def best(remaining: int, darts: int, start: int, guess: float, memo: dict) -> float:
        if darts == 0:
            return guess if remaining == start else visits[remaining]
        if (remaining, darts) not in memo:
            costs = []
            for row in range(len(TARGETS)):
                if not allowed(row, remaining):
                    continue
                cost = 0.0
                for points in np.flatnonzero(hits.any_field[row]):
                    chance = hits.any_field[row, points]
                    left = remaining - int(points)
                    if left == 0:
                        out = hits.doubles[row, points] if double_out else chance
                        cost += (chance - out) * guess
                    elif left < lowest:
                        cost += chance * guess
                    else:
                        cost += chance * best(left, darts - 1, start, guess, memo)
                costs.append(cost)
            memo[remaining, darts] = min(costs)
        return memo[remaining, darts]

    for start in range(lowest, highest + 1):
        guess = 5.0
        while True:
            value = 1 + best(start, 3, start, guess, {})
            if abs(value - guess) < 1e-6:
                break
            guess = value
        visits[start] = value
    return visits


@pytest.mark.parametrize("double_out", [True, False])
def test_matches_a_simple_solver(double_out):
    simple = _solve_simply(20, double_out, highest=26)
    np.testing.assert_allclose(
        _solution(20, double_out).visits[:27], simple, atol=1e-3
    )
