"""Calculated checkout suggestions as display text.

Solved profiles are kept in memory. The key contains all profile values, so a
changed profile can never use an outdated result.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from functools import lru_cache

from app.services.checkout_solver import (
    DARTS_PER_VISIT,
    MAX_REMAINING,
    Solution,
    VisitPlan,
    follow_plan,
    plan_finish,
    plan_visit,
    solve,
)
from app.services.dartboard import MAX_DART, build_hit_table


@dataclass(frozen=True)
class ThrowValues:
    """Accuracy of a player, see app/models/throw_profile.py."""

    sigma: float
    strong_sigma: float
    strong_fields: frozenset[str]


# For players without a throw profile
STANDARD_VALUES = ThrowValues(sigma=35, strong_sigma=35, strong_fields=frozenset())


@dataclass(frozen=True)
class Route:
    """Targets if every dart hits; `leave` is 0 if they finish the leg."""

    darts: list[str]
    leave: int

    @property
    def text(self) -> str:
        targets = " ".join(self.darts)
        return targets if self.leave == 0 else f"{targets} → Rest {self.leave}"


# Darts left → remaining score → text
PlanTexts = dict[int, dict[int, str]]


@dataclass(frozen=True)
class VisitSuggestions:
    """Routes for the fewest visits per leg, and those for a finish in this visit."""

    first: Route | None  # before the first dart
    later: PlanTexts  # for the rest of the visit
    finish_first: Route | None  # None if no finish is possible
    finish_later: PlanTexts


@lru_cache(maxsize=64)
def _solve_profile(values: ThrowValues) -> dict[bool, Solution]:
    hits = build_hit_table(values.sigma, values.strong_sigma, values.strong_fields)
    return {double_out: solve(hits, double_out) for double_out in (True, False)}


@lru_cache(maxsize=128)
def _finish_plan(values: ThrowValues, double_out: bool) -> VisitPlan:
    return plan_finish(_solve_profile(values)[double_out])


async def prepare_profile(values: ThrowValues) -> dict[bool, Solution]:
    """Solve a profile in a worker thread, so that other requests keep running."""
    return await asyncio.to_thread(_solve_profile, values)


def _route(plan: VisitPlan, remaining: int, darts_left: int) -> Route:
    return Route(*follow_plan(plan, remaining, darts_left))


async def suggest_visit(
    values: ThrowValues, remaining: int, single_out: bool
) -> VisitSuggestions:
    """Suggestions for a visit that starts with `remaining` points left."""
    solutions = await prepare_profile(values)
    plan = plan_visit(solutions[not single_out], remaining)
    later: PlanTexts = {n: {} for n in range(1, DARTS_PER_VISIT)}
    for score, darts_left in plan:
        if darts_left < DARTS_PER_VISIT:
            later[darts_left][score] = _route(plan, score, darts_left).text
    first = None
    if remaining <= MAX_REMAINING:
        first = _route(plan, remaining, DARTS_PER_VISIT)

    finish_plan = _finish_plan(values, not single_out)
    finish_later: PlanTexts = {n: {} for n in range(1, DARTS_PER_VISIT)}
    for score, darts_left in finish_plan:
        lowest = remaining - (DARTS_PER_VISIT - darts_left) * MAX_DART
        if darts_left < DARTS_PER_VISIT and lowest <= score <= remaining:
            finish_later[darts_left][score] = _route(
                finish_plan, score, darts_left
            ).text
    finish_first = None
    if (remaining, DARTS_PER_VISIT) in finish_plan:
        finish_first = _route(finish_plan, remaining, DARTS_PER_VISIT)
    return VisitSuggestions(first, later, finish_first, finish_later)
