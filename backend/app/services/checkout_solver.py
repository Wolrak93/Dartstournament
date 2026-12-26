"""Finds the targets that finish a leg in the fewest visits on average.

For a score s at the start of a visit, visits[s] is the average number of visits
still needed. Within a visit, the best target is found backwards from the last
dart. A bust leads back to s, so visits[s] depends on itself and is iterated until
it no longer changes.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from app.services.dartboard import BULL, MAX_DART, TARGETS, HitTable

MAX_REMAINING = 230
DARTS_PER_VISIT = 3

_TOLERANCE = 1e-6
_MAX_ITERATIONS = 2000
# Cost of a target that must not be suggested
_EXCLUDED = 1e9
_BULL_ROW = next(row for row, target in enumerate(TARGETS) if target.field == BULL)

# Best target per (remaining score, darts left): label and points if it is hit
VisitPlan = dict[tuple[int, int], tuple[str, int]]


class _Rules:
    """Everything that depends only on the out mode and the hit table."""

    def __init__(self, hits: HitTable, double_out: bool) -> None:
        self.lowest = 2 if double_out else 1
        self.hits = hits.any_field
        remaining = np.arange(MAX_REMAINING + 1)

        # Score after a dart, one row per remaining score, one column per points
        self.after = remaining[:, None] - np.arange(MAX_DART + 1)
        self.is_bust = self.after < self.lowest  # finishing is handled separately

        # Probability of finishing, one row per target, one column per remaining score
        finishing = hits.doubles if double_out else hits.any_field
        self.finish = np.zeros((len(TARGETS), MAX_REMAINING + 1))
        self.finish[:, 1 : MAX_DART + 1] = finishing[:, 1:]

        # Points if the target is hit. The bull counts 50 only if that is needed.
        points = np.array([target.points for target in TARGETS])
        self.points = np.repeat(points[:, None], MAX_REMAINING + 1, axis=1)
        self.points[_BULL_ROW, 50] = 50
        finishes = np.array([t.is_double or not double_out for t in TARGETS])
        can_finish = np.repeat(finishes[:, None], MAX_REMAINING + 1, axis=1)
        can_finish[_BULL_ROW, 50] = True

        # A hit must not bust.
        left = remaining - self.points
        self.is_excluded = (left < self.lowest) & ~((left == 0) & can_finish)

    def play_visit(
        self, visits: np.ndarray, start: int, start_visits: float
    ) -> tuple[float, list[tuple[int, np.ndarray]]]:
        """Best targets of a visit that starts at `start`.

        `start_visits` is the value of `start` itself. Returns the visits needed
        after this one and, for 1, 2 and 3 darts left, the lowest remaining score
        and the best target rows from there on.
        """
        value = visits.copy()
        if start <= MAX_REMAINING:
            value[start] = start_visits
        best_rows = []
        for darts_left in range(1, DARTS_PER_VISIT + 1):
            thrown = DARTS_PER_VISIT - darts_left
            low = max(self.lowest, start - thrown * MAX_DART)
            window = slice(low, min(start, MAX_REMAINING) + 1)
            outcome = np.where(
                self.is_bust[window],
                start_visits,
                value[np.maximum(self.after[window], 0)],
            )
            # `outcome` counts reaching 0 as a bust, so finishing is taken out again.
            cost = self.hits @ outcome.T - self.finish[:, window] * start_visits
            cost[self.is_excluded[:, window]] = _EXCLUDED
            rows = cost.argmin(axis=0)
            best_rows.append((low, rows))
            value = value.copy()
            value[window] = cost[rows, np.arange(rows.size)]
        return float(value[min(start, MAX_REMAINING)]), best_rows


@dataclass(frozen=True)
class Solution:
    """Solved leg of one player for one out mode."""

    rules: _Rules
    visits: np.ndarray  # average visits still needed, by score


def solve(hits: HitTable, double_out: bool) -> Solution:
    rules = _Rules(hits, double_out)
    visits = np.zeros(MAX_REMAINING + 1)
    estimate = 5.0
    for start in range(rules.lowest, MAX_REMAINING + 1):
        for _ in range(_MAX_ITERATIONS):
            after_visit, _rows = rules.play_visit(visits, start, estimate)
            change = 1 + after_visit - estimate
            estimate += change
            if abs(change) < _TOLERANCE:
                break
        visits[start] = estimate
    return Solution(rules, visits)


def _describe(rules: _Rules, row: int, remaining: int) -> tuple[str, int]:
    """Label of a target and the points if it is hit."""
    points = int(rules.points[row, remaining])
    label = TARGETS[row].field
    if label == BULL:
        label = "BE" if points == 50 else "B"
    return label, points


def plan_visit(solution: Solution, start: int) -> VisitPlan:
    """Best target for every situation in a visit that starts at `start`."""
    start_visits = solution.visits[start] if start <= MAX_REMAINING else 0.0
    _value, best_rows = solution.rules.play_visit(
        solution.visits, start, start_visits
    )
    plan: VisitPlan = {}
    for darts_left, (low, rows) in enumerate(best_rows, start=1):
        for remaining, row in enumerate(rows, start=low):
            plan[remaining, darts_left] = _describe(solution.rules, row, remaining)
    return plan


def plan_finish(solution: Solution) -> VisitPlan:
    """Targets with the best chance to finish within the darts that are left.

    Has only the situations in which a finish is possible. Every target leads to the
    finish if it is hit, even if another one had more lucky misses.
    """
    rules = solution.rules
    left = np.arange(MAX_REMAINING + 1) - rules.points
    chance = np.zeros(MAX_REMAINING + 1)  # of finishing, by remaining score
    plan: VisitPlan = {}
    for darts_left in range(1, DARTS_PER_VISIT + 1):
        after_dart = np.where(rules.is_bust, 0, chance[np.maximum(rules.after, 0)])
        chances = rules.hits @ after_dart.T + rules.finish
        leads_to_finish = (left == 0) | (chance[np.maximum(left, 0)] > 0)
        chances[rules.is_excluded | ~leads_to_finish] = 0
        rows = chances.argmax(axis=0)
        chance = chances.max(axis=0)
        for remaining in np.flatnonzero(chance).tolist():
            plan[remaining, darts_left] = _describe(rules, rows[remaining], remaining)
    return plan


def follow_plan(
    plan: VisitPlan, remaining: int, darts_left: int
) -> tuple[list[str], int]:
    """Targets if every dart hits, and the score that is left afterwards."""
    darts = []
    while darts_left > 0 and remaining > 0:
        label, points = plan[remaining, darts_left]
        darts.append(label)
        remaining -= points
        darts_left -= 1
    return darts, remaining
