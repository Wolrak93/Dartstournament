"""Computer opponent of the quickmatch: aims like the checkout suggestions and misses
with the spread that leads to the chosen average.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from app.services.checkout_solver import DARTS_PER_VISIT, Solution, plan_visit
from app.services.dartboard import BULL, MAX_DART, TARGETS, Target, land
from app.services.match import DartBand

# Simulated 3-dart average (501, Double-Out) for every spread in mm
_AVERAGES = (
    7.1, 10.8, 14.0, 19.4, 22.5, 26.6, 31.7, 39.3, 51.3, 62.9, 72.0, 84.4, 107.7
)  # fmt: skip
_SPREADS = (80, 60, 50, 40, 35, 30, 25, 20, 15, 12, 10, 8, 5)

_TARGETS_BY_LABEL = {target.field: target for target in TARGETS}
_TARGETS_BY_LABEL |= dict.fromkeys(("B", "BE"), _TARGETS_BY_LABEL[BULL])


@dataclass(frozen=True)
class ThrownDart:
    value: int
    band: DartBand


def spread_for_average(average: float) -> float:
    return round(float(np.interp(average, _AVERAGES, _SPREADS)), 1)


def _best_scoring(solution: Solution) -> Target:
    expected = solution.rules.hits @ np.arange(MAX_DART + 1)
    return TARGETS[int(expected.argmax())]


def throw_visit(
    solution: Solution,
    spread: float,
    remaining: int,
    single_out: bool,
    rng: np.random.Generator,
) -> list[ThrownDart]:
    """Up to three darts; a finish or a bust ends the visit early."""
    plan = plan_visit(solution, remaining)
    lowest = 1 if single_out else 2
    darts: list[ThrownDart] = []
    for darts_left in range(DARTS_PER_VISIT, 0, -1):
        # Above the range of the plan, only the points count.
        if (remaining, darts_left) in plan:
            target = _TARGETS_BY_LABEL[plan[remaining, darts_left][0]]
        else:
            target = _best_scoring(solution)
        dx, dy = rng.normal(0, spread, 2)
        value, band = land(target.x + float(dx), target.y + float(dy))
        darts.append(ThrownDart(value, band))
        remaining -= value
        if remaining < lowest:
            break
    return darts
