# Cycle 5 — Personalised Checkout Profiles Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Players describe their accuracy on the phone, and the main screen suggests the checkout route that finishes the leg in the fewest visits on average for exactly this player.

**Architecture:** `services/dartboard.py` turns a spread into the probability of every score per target. `services/checkout_solver.py` uses these tables to find the best target for every situation. Only the profile values are stored; solved profiles live in an in-memory cache. The match state carries the plan for the whole visit, so the main screen reacts to every dart without another request.

**Tech Stack:** FastAPI, SQLAlchemy (async, SQLite), NumPy (new), pytest; React, TypeScript, Vite, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-23-cycle5-checkout-profiles-design.md`

---

## Working Rules

- One feature branch per task, created from `development`: `git switch development && git switch -c <branch>`.
- **Never merge without the user's explicit approval.** Each task ends with a summary and a request to test. After approval: `git switch development && git merge --no-ff <branch>`, `git branch -d <branch>`, `git push origin development`, tick the task in `TODO.md`. Feature branches are never pushed.
- Code, comments and docs in English; UI texts in German.
- Baseline before Cycle 5: 485 backend tests, 215 frontend tests, 0 ESLint errors (1 known warning), 31 `ruff` findings (all E501, in files that existed before). New code must not add findings.
- All code in this plan was run in a throwaway copy of the project: 547 backend and 250 frontend tests passed. Not covered by that: the look in a real browser and on a real phone.
- Diffs are shown without file headers. Apply them by content; line numbers may shift.

**Full backend test run** — four parts at the same time, all must report `passed`:

```bash
cd backend
A="tests/test_api_betting.py tests/test_mobile.py tests/test_api_final_legs.py"
B="tests/test_api_ko_progression.py"
C="tests/test_api_matches.py tests/test_api_players.py tests/test_api_tournaments.py tests/test_api_throw_profile.py"
[ -f tests/test_api_throw_profile.py ] || C="${C% *}"   # created in Task 36
uv run python -m pytest $A -q -p no:cacheprovider &
uv run python -m pytest $B -q -p no:cacheprovider &
uv run python -m pytest $C -q -p no:cacheprovider &
uv run python -m pytest tests -q -p no:cacheprovider $(printf -- '--ignore=%s ' $A $B $C) &
wait
uv run ruff check . --statistics
```

**Full frontend check:**

```bash
cd frontend
npx vitest run --shard=1/2 & npx vitest run --shard=2/2 & npm run lint & npx tsc -b & wait
```

**Manual checks:** never use ports 8000 or 5173 (the user's own servers, real database). Copy `backend/darts.db` into a temporary directory, start the backend from that directory on port 8011 and Vite on port 5181 with `VITE_API_URL=http://127.0.0.1:8011`. Confirm in the backend log that it listens on 8011 before any write request.

---

## File Map

| File | Task | Responsibility |
|---|---|---|
| `backend/app/services/dartboard.py` | 35 | Geometry, targets, probability of every score |
| `backend/app/services/checkout_solver.py` | 35 | Average visits per score, best target per situation |
| `backend/app/services/checkout_plans.py` | 36 | Cache of solved profiles, plans as text |
| `backend/app/models/throw_profile.py`, `schemas/throw_profile.py`, `repositories/throw_profile_repo.py` | 36 | Stored profile values |
| `backend/app/routers/throw_profiles.py` | 36 | Read, save and delete the own profile |
| `backend/app/routers/matches.py`, `schemas/match.py` | 36 | Personal suggestions in the match state |
| `frontend/src/utils/dartboard.ts` | 37 | Geometry and simulated throws for the display |
| `frontend/src/mobile/throwProfile/*` | 37 | Dartboard, editor, section on the profile page |
| `frontend/src/screens/ScoreEntryScreen.tsx` | 38 | Personal plan after every dart |

---

## Task 35: Checkout Solver

**Branch:** `feature/checkout-solver`

**Files:**
- Modify: `backend/pyproject.toml`, `backend/uv.lock`
- Create: `backend/app/services/dartboard.py`, `backend/app/services/checkout_solver.py`
- Test: `backend/tests/test_dartboard.py`, `backend/tests/test_checkout_solver.py`

- [ ] **Step 1: Add NumPy**

Run (in `backend/`): `uv add numpy`

If uv fails with "os error 396" (hard links into OneDrive), run `UV_LINK_MODE=copy uv add numpy` instead. Check with `git diff --ignore-space-at-eol` that only NumPy was added to `pyproject.toml` and `uv.lock`.

- [ ] **Step 2: Write the failing geometry tests**

Create `backend/tests/test_dartboard.py`:

```python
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

    assert bullseye == pytest.approx(exact(6.35), abs=0.01)
    assert bull_or_better == pytest.approx(exact(15.9), abs=0.01)


def test_strong_fields_use_their_own_spread():
    normal = build_hit_table(25, 25, ())
    strong = build_hit_table(25, 12, {"D16", "20"})
    assert strong.doubles[ROW["D16"], 32] > 2 * normal.doubles[ROW["D16"], 32]
    assert strong.any_field[ROW["20"], 20] > normal.any_field[ROW["20"], 20]
    for field in ("D20", "T20", "D8"):
        np.testing.assert_array_equal(
            strong.any_field[ROW[field]], normal.any_field[ROW[field]]
        )
```

- [ ] **Step 3: Run them to verify they fail**

Run (in `backend/`): `uv run python -m pytest tests/test_dartboard.py -q`
Expected: FAIL with `ModuleNotFoundError: No module named 'app.services.dartboard'`.

- [ ] **Step 4: Implement the geometry**

Create `backend/app/services/dartboard.py`:

```python
"""Dartboard geometry and the scatter of throws.

A throw lands around the centre of its target. The deviation is normally
distributed with the same spread (sigma, in mm) in every direction.
"""

from __future__ import annotations

from collections.abc import Collection
from dataclasses import dataclass
from functools import cache

import numpy as np

# Numbers clockwise, starting at the top.
SEGMENTS = (20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5)

# Official radii in mm
_R_BULLSEYE = 6.35
_R_BULL = 15.9
_R_TRIPLE = (99.0, 107.0)
_R_DOUBLE = (162.0, 170.0)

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
    number = np.array(SEGMENTS)[(((angle + 9) % 360) // 18).astype(int)]
    in_triple = (radius >= _R_TRIPLE[0]) & (radius <= _R_TRIPLE[1])
    in_double = (radius >= _R_DOUBLE[0]) & (radius <= _R_DOUBLE[1])
    points = np.select(
        [radius <= _R_BULLSEYE, radius <= _R_BULL, radius > _R_DOUBLE[1]],
        [50, 25, 0],
        default=number * np.where(in_triple, 3, np.where(in_double, 2, 1)),
    )
    return points, in_double | (radius <= _R_BULLSEYE)


@cache
def _scatter() -> tuple[np.ndarray, np.ndarray]:
    """Fixed, evenly spread sample of a normal distribution with sigma = 1.

    Not random, so the same profile always leads to the same suggestions.
    """
    rings, spokes = 150, 180
    ring, spoke = np.meshgrid(np.arange(rings), np.arange(spokes), indexing="ij")
    radius = np.sqrt(-2 * np.log(1 - (ring + 0.5) / rings))
    # Shifting every ring avoids that all points lie on the same spokes.
    angle = 2 * np.pi * (spoke + (ring * 0.618) % 1) / spokes
    return (radius * np.cos(angle)).ravel(), (radius * np.sin(angle)).ravel()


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
```

- [ ] **Step 5: Run the tests**

Run: `uv run python -m pytest tests/test_dartboard.py -q`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add backend/pyproject.toml backend/uv.lock backend/app/services/dartboard.py backend/tests/test_dartboard.py
git commit -m "feat: add dartboard geometry and throw scatter" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

- [ ] **Step 7: Write the failing solver tests**

The last test compares the solver with an independent, simple implementation of the same rules.

Create `backend/tests/test_checkout_solver.py`:

```python
"""Tests for the checkout solver."""

from functools import cache

import numpy as np
import pytest

from app.services.checkout_solver import (
    MAX_REMAINING,
    Solution,
    follow_plan,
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
```

- [ ] **Step 8: Run them to verify they fail**

Run: `uv run python -m pytest tests/test_checkout_solver.py -q`
Expected: FAIL with `ModuleNotFoundError: No module named 'app.services.checkout_solver'`.

- [ ] **Step 9: Implement the solver**

Create `backend/app/services/checkout_solver.py`:

```python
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


def plan_visit(solution: Solution, start: int) -> VisitPlan:
    """Best target for every situation in a visit that starts at `start`."""
    start_visits = solution.visits[start] if start <= MAX_REMAINING else 0.0
    _value, best_rows = solution.rules.play_visit(
        solution.visits, start, start_visits
    )
    plan: VisitPlan = {}
    for darts_left, (low, rows) in enumerate(best_rows, start=1):
        for remaining, row in enumerate(rows, start=low):
            points = int(solution.rules.points[row, remaining])
            label = TARGETS[row].field
            if label == BULL:
                label = "BE" if points == 50 else "B"
            plan[remaining, darts_left] = (label, points)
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
```

- [ ] **Step 10: Run the tests**

Run: `uv run python -m pytest tests/test_dartboard.py tests/test_checkout_solver.py -q`
Expected: PASS, 44 tests.

- [ ] **Step 11: Measure the duration**

Run (in `backend/`):

```bash
uv run python -c "
import time
from app.services.checkout_solver import solve
from app.services.dartboard import build_hit_table
for sigma in (10, 25, 60):
    start = time.time()
    hits = build_hit_table(sigma, sigma, ())
    solve(hits, True), solve(hits, False)
    print(sigma, round(time.time() - start, 2), 's')"
```

Expected: each line below 2 s (0.3 to 0.5 s in the throwaway copy).

- [ ] **Step 12: Full test run and commit**

Run the full backend test run from the working rules. Expected: every part reports `passed`, 529 tests in total; `ruff` still reports 31 findings, all E501.

```bash
git add backend/app/services/checkout_solver.py backend/tests/test_checkout_solver.py
git commit -m "feat: add solver for personal checkouts" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

- [ ] **Step 13: Hand over to the user**

There is nothing to click yet. Show the suggested routes for a few scores and spreads as a table instead, summarise the result in German and ask for approval. **Do not merge before the user approves.** Afterwards follow the merge steps in the working rules.

---

## Task 36: Throw Profile API

**Branch:** `feature/throw-profile-api`

**Files:**
- Create: `backend/app/services/checkout_plans.py`, `backend/app/models/throw_profile.py`, `backend/app/schemas/throw_profile.py`, `backend/app/repositories/throw_profile_repo.py`, `backend/app/routers/throw_profiles.py`
- Modify: `backend/app/models/__init__.py`, `backend/app/main.py`, `backend/app/repositories/match_repo.py`, `backend/app/routers/matches.py`, `backend/app/routers/mobile.py`, `backend/app/schemas/match.py`, `backend/app/schemas/mobile.py`
- Test: `backend/tests/test_api_throw_profile.py`, `backend/tests/test_ws.py`

`create_all()` creates the new table on startup, so there is no migration step.

- [ ] **Step 1: Write the failing API tests**

Create `backend/tests/test_api_throw_profile.py`:

```python
"""API tests for throw profiles and the personal checkout suggestions."""

from __future__ import annotations

import asyncio

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

import app.models  # noqa: F401
from app.auth import create_mobile_token
from app.database import Base, get_db
from app.main import app as fastapi_app
from app.services import checkout_plans
from tests.test_api_ko_progression import _lightning, _start_ko

TEST_DB_URL = "sqlite+aiosqlite:///:memory:"
PATH = "/mobile/throw-profile"
PROFILE = {"sigma": 25, "strong_sigma": 12, "strong_fields": ["D16"]}


@pytest.fixture
def client():
    """TestClient wired to an isolated in-memory DB."""
    loop = asyncio.new_event_loop()
    engine = create_async_engine(TEST_DB_URL, connect_args={"check_same_thread": False})
    session_factory = async_sessionmaker(
        engine, class_=AsyncSession, expire_on_commit=False
    )

    async def create_tables():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

    async def override_get_db():
        async with session_factory() as session:
            yield session

    loop.run_until_complete(create_tables())
    fastapi_app.dependency_overrides[get_db] = override_get_db
    yield TestClient(fastapi_app)
    fastapi_app.dependency_overrides.clear()
    loop.run_until_complete(engine.dispose())
    loop.close()


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _auth(player_id: int) -> dict[str, str]:
    token = create_mobile_token(player_id=player_id, name="Test")
    return {"Authorization": f"Bearer {token}"}


def _create_player(client: TestClient, name: str = "Lars") -> int:
    return client.post("/players", json={"name": name}).json()["id"]


def _save(client: TestClient, player_id: int, **changes) -> None:
    response = client.put(PATH, json=PROFILE | changes, headers=_auth(player_id))
    assert response.status_code == 204, response.text


def _start_match(client: TestClient, player_count: int) -> dict:
    """Start the first Vorrunde match; player 1 throws first."""
    ids = [_create_player(client, f"P{i}") for i in range(player_count)]
    body = {"player_ids": ids, "mode": "fixed"}
    tournament_id = client.post("/tournaments", json=body).json()["id"]
    match = client.post(f"/tournaments/{tournament_id}/start").json()[0]
    _begin(client, match["id"], match)
    return match


def _begin(client: TestClient, match_id: int, match: dict) -> None:
    throw = {
        "winner_id": match["player1_id"],
        "best_player_id": match["player1_id"],
        "best_opponent_id": match["player2_id"],
    }
    assert client.post(f"/matches/{match_id}/bull-throw", json=throw).status_code == 200
    assert client.post(f"/matches/{match_id}/start").status_code == 200


def _throw(client: TestClient, match_id: int, player_id: int, *darts: int) -> None:
    body = {"player_id": player_id} | {f"dart{i}": d for i, d in enumerate(darts, 1)}
    assert client.post(f"/matches/{match_id}/visits", json=body).status_code == 201


def _state(client: TestClient, match_id: int) -> dict:
    return client.get(f"/matches/{match_id}/state").json()


def _match_with_40_left(client: TestClient) -> dict:
    """Singles match: player 1 is next and has 40 left."""
    match = _start_match(client, 9)
    for darts in ((60, 60, 60), (60, 20, 1)):
        _throw(client, match["id"], match["player1_id"], *darts)
        _throw(client, match["id"], match["player2_id"], 0, 0, 0)
    return match


# ---------------------------------------------------------------------------
# Profile
# ---------------------------------------------------------------------------


def test_profile_life_cycle(client: TestClient):
    player_id = _create_player(client)
    headers = _auth(player_id)
    assert client.get(PATH, headers=headers).json() is None

    _save(client, player_id)
    assert client.get(PATH, headers=headers).json() == PROFILE

    _save(client, player_id, sigma=40, strong_fields=["20", "T20", "Bull"])
    changed = client.get(PATH, headers=headers).json()
    assert changed["sigma"] == 40
    assert changed["strong_fields"] == ["20", "T20", "Bull"]

    # Deleting twice is harmless.
    for _ in range(2):
        assert client.delete(PATH, headers=headers).status_code == 204
    assert client.get(PATH, headers=headers).json() is None


def test_profiles_are_separate(client: TestClient):
    lars, mike = _create_player(client, "Lars"), _create_player(client, "Mike")
    _save(client, lars)
    assert client.get(PATH, headers=_auth(mike)).json() is None


@pytest.mark.parametrize(
    "changes",
    [
        {"sigma": 61},
        {"strong_sigma": 9},
        {"sigma": 20, "strong_sigma": 21},
        {"strong_fields": ["D21"]},
        {"strong_fields": ["BE"]},
        {"strong_fields": ["D16", "D16"]},
    ],
)
def test_invalid_profiles_are_rejected(client: TestClient, changes: dict):
    headers = _auth(_create_player(client))
    response = client.put(PATH, json=PROFILE | changes, headers=headers)
    assert response.status_code == 422


def test_login_is_required(client: TestClient):
    assert client.get(PATH).status_code in (401, 403)


def test_spectators_have_no_profile(client: TestClient):
    body = {"name": "Anna", "pin": "4711"}
    guest = client.post("/mobile/auth/register", json=body).json()
    headers = {"Authorization": f"Bearer {guest['token']}"}
    assert client.get(PATH, headers=headers).status_code == 403
    assert client.put(PATH, json=PROFILE, headers=headers).status_code == 403
    assert client.delete(PATH, headers=headers).status_code == 403
    assert client.get("/mobile/me", headers=headers).json()["is_spectator"] is True


def test_failed_calculation_keeps_the_old_profile(client: TestClient, monkeypatch):
    player_id = _create_player(client)
    _save(client, player_id)

    def fail(_values):
        raise RuntimeError("broken")

    monkeypatch.setattr(checkout_plans, "_solve_profile", fail)
    response = client.put(PATH, json=PROFILE | {"sigma": 30}, headers=_auth(player_id))
    assert response.status_code == 500
    assert response.json()["code"] == "calculation_failed"
    assert client.get(PATH, headers=_auth(player_id)).json() == PROFILE


# ---------------------------------------------------------------------------
# Match state
# ---------------------------------------------------------------------------


def test_without_profile_the_standard_table_is_used(client: TestClient):
    match = _match_with_40_left(client)
    state = _state(client, match["id"])
    assert state["checkout_suggestion"]["text"] == "D20"
    assert state["checkout_plan"] is None


def test_profile_changes_the_suggestion_of_a_running_match(client: TestClient):
    match = _match_with_40_left(client)
    _save(client, match["player1_id"])
    state = _state(client, match["id"])
    assert state["checkout_suggestion"] == {
        "darts": ["8", "D16"],
        "is_finish": True,
        "leave": 0,
        "text": "8 D16",
    }
    # Darts left → remaining score → text
    assert state["checkout_plan"]["2"]["32"] == "D16"
    assert state["checkout_plan"]["1"]["40"] == "8 → Rest 32"
    assert "1" not in state["checkout_plan"]["1"]

    client.delete(PATH, headers=_auth(match["player1_id"]))
    assert _state(client, match["id"])["checkout_suggestion"]["text"] == "D20"


def test_first_dart_above_230_leads_to_a_plan(client: TestClient):
    match = _start_match(client, 9)
    _save(client, match["player1_id"])
    _throw(client, match["id"], match["player1_id"], 20, 20, 11)
    _throw(client, match["id"], match["player2_id"], 0, 0, 0)
    state = _state(client, match["id"])
    assert state["remaining_p1"] == 250
    assert state["checkout_suggestion"] is None
    assert state["checkout_plan"]["2"]["190"] == "T19 T19 → Rest 76"


def test_doubles_use_the_profile_of_the_thrower(client: TestClient):
    match = _start_match(client, 10)
    assert match["player3_id"] is not None
    _save(client, match["player1_id"], strong_fields=[])
    _save(client, match["player3_id"])
    order = [match[f"player{i}_id"] for i in (1, 2, 3, 4)]
    plans = {}
    for _ in range(4):
        state = _state(client, match["id"])
        thrower = state["current_player_id"]
        plans[thrower] = state["checkout_plan"]
        _throw(client, match["id"], thrower, 0, 0, 0)
    assert set(plans) == set(order)
    assert plans[match["player1_id"]] is not None
    assert plans[match["player3_id"]] is not None
    assert plans[match["player2_id"]] is None
    assert plans[match["player4_id"]] is None


def test_lightning_round_uses_single_out(client: TestClient):
    tournament_id = _start_ko(client, 11)
    match = _lightning(client, tournament_id)[0]
    match_id = match.get("match_id") or match["id"]
    _begin(client, match_id, match)
    _save(client, match["player1_id"], strong_fields=[])
    _throw(client, match_id, match["player1_id"], 60, 60, 60)
    _throw(client, match_id, match["player2_id"], 0, 0, 0)
    _throw(client, match_id, match["player1_id"], 60, 20, 16)
    _throw(client, match_id, match["player2_id"], 0, 0, 0)
    state = _state(client, match_id)
    assert (state["remaining_p1"], state["single_out_mode"]) == (25, True)
    assert state["checkout_suggestion"]["text"] == "B"


def test_failed_calculation_falls_back_to_the_standard_table(
    client: TestClient, monkeypatch
):
    match = _match_with_40_left(client)
    _save(client, match["player1_id"])

    async def fail(*_args):
        raise RuntimeError("broken")

    monkeypatch.setattr("app.routers.matches.suggest_visit", fail)
    state = _state(client, match["id"])
    assert state["checkout_suggestion"]["text"] == "D20"
    assert state["checkout_plan"] is None
```

Modify `backend/tests/test_ws.py`:

```diff
@@ -14,6 +14,7 @@ from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_asyn
 from sqlalchemy.pool import NullPool
 
 import app.models  # noqa: F401 — register all ORM models before create_all()
+from app.auth import create_mobile_token
 from app.database import Base, get_db
 from app.main import app
 
@@ -250,6 +251,31 @@ def test_ws_receives_score_update_after_visit(client):
         assert d["remaining_after"] == init_msg["data"]["starting_score_p1"] - 60
 
 
+def test_ws_receives_checkout_update_after_profile_change(client):
+    """Only running matches of the player are told to reload the suggestions."""
+    _, match_ids = _create_and_start_tournament(client)
+    match_id = match_ids[0]
+
+    with client.websocket_connect(f"/ws/match/{match_id}") as ws:
+        player1_id = ws.receive_json()["data"]["player1_id"]
+        token = create_mobile_token(player_id=player1_id, name="P")
+        headers = {"Authorization": f"Bearer {token}"}
+        profile = {"sigma": 30, "strong_sigma": 20, "strong_fields": []}
+
+        # Not started yet: the next message is the bull throw, not checkout_update.
+        client.put("/mobile/throw-profile", json=profile, headers=headers)
+        client.post(f"/matches/{match_id}/bull-throw", json={"winner_id": player1_id})
+        assert ws.receive_json()["type"] == "match_state"
+        client.post(f"/matches/{match_id}/start")
+        ws.receive_json()  # in_progress broadcast
+
+        expected = {"type": "checkout_update", "data": {"match_id": match_id}}
+        client.put("/mobile/throw-profile", json=profile, headers=headers)
+        assert ws.receive_json() == expected
+        client.delete("/mobile/throw-profile", headers=headers)
+        assert ws.receive_json() == expected
+
+
 def test_ws_receives_match_finished_on_checkout(client):
     """Finishing a match by checkout broadcasts match_finished."""
     _, match_ids = _create_and_start_tournament(client)
```

- [ ] **Step 2: Run them to verify they fail**

Run (in `backend/`): `uv run python -m pytest tests/test_api_throw_profile.py tests/test_ws.py -q`
Expected: FAIL with `ImportError: cannot import name 'checkout_plans' from 'app.services'`.

- [ ] **Step 3: Implement the cache and the plan texts**

Create `backend/app/services/checkout_plans.py`:

```python
"""Personal checkout suggestions as display text.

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
    plan_visit,
    solve,
)
from app.services.dartboard import build_hit_table


@dataclass(frozen=True)
class ThrowValues:
    """Accuracy of a player, see app/models/throw_profile.py."""

    sigma: int
    strong_sigma: int
    strong_fields: frozenset[str]


@dataclass(frozen=True)
class Route:
    """Targets if every dart hits; `leave` is 0 if they finish the leg."""

    darts: list[str]
    leave: int

    @property
    def text(self) -> str:
        targets = " ".join(self.darts)
        return targets if self.leave == 0 else f"{targets} → Rest {self.leave}"


@dataclass(frozen=True)
class VisitSuggestions:
    first: Route | None  # before the first dart
    # Texts for the rest of the visit: darts left → remaining score → text
    later: dict[int, dict[int, str]]


@lru_cache(maxsize=64)
def _solve_profile(values: ThrowValues) -> dict[bool, Solution]:
    hits = build_hit_table(values.sigma, values.strong_sigma, values.strong_fields)
    return {double_out: solve(hits, double_out) for double_out in (True, False)}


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
    later: dict[int, dict[int, str]] = {n: {} for n in range(1, DARTS_PER_VISIT)}
    for score, darts_left in plan:
        if darts_left < DARTS_PER_VISIT:
            later[darts_left][score] = _route(plan, score, darts_left).text
    first = None
    if remaining <= MAX_REMAINING:
        first = _route(plan, remaining, DARTS_PER_VISIT)
    return VisitSuggestions(first, later)
```

- [ ] **Step 4: Store the profile**

Create `backend/app/models/throw_profile.py`:

```python
from sqlalchemy import JSON, ForeignKey, Integer
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class ThrowProfile(Base):
    """Accuracy of a player. Without a row, the standard checkouts are suggested."""

    __tablename__ = "throw_profiles"

    player_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("players.id"), primary_key=True
    )
    # Spread of the throws in mm (standard deviation)
    sigma: Mapped[int] = mapped_column(Integer, nullable=False)
    strong_sigma: Mapped[int] = mapped_column(Integer, nullable=False)
    # Fields with the smaller spread, e.g. ["20", "D16", "Bull"]
    strong_fields: Mapped[list[str]] = mapped_column(JSON, nullable=False)
```

Modify `backend/app/models/__init__.py`:

```diff
@@ -2,6 +2,7 @@ from app.models.bet import Bet
 from app.models.match import Match, Visit
 from app.models.player import Player
 from app.models.special_event import SpecialEvent
+from app.models.throw_profile import ThrowProfile
 from app.models.tournament import Tournament, TournamentPlayer
 
 __all__ = [
@@ -9,6 +10,7 @@ __all__ = [
     "Match",
     "Player",
     "SpecialEvent",
+    "ThrowProfile",
     "Tournament",
     "TournamentPlayer",
     "Visit",
```

Create `backend/app/repositories/throw_profile_repo.py`:

```python
"""Repository for throw profiles."""

from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.throw_profile import ThrowProfile


async def get_throw_profile(db: AsyncSession, player_id: int) -> ThrowProfile | None:
    return await db.get(ThrowProfile, player_id)


async def save_throw_profile(
    db: AsyncSession,
    player_id: int,
    sigma: int,
    strong_sigma: int,
    strong_fields: list[str],
) -> ThrowProfile:
    """Create the profile or replace the previous one of this player."""
    profile = await db.merge(
        ThrowProfile(
            player_id=player_id,
            sigma=sigma,
            strong_sigma=strong_sigma,
            strong_fields=strong_fields,
        )
    )
    await db.flush()
    return profile


async def delete_throw_profile(db: AsyncSession, player_id: int) -> None:
    profile = await get_throw_profile(db, player_id)
    if profile is not None:
        await db.delete(profile)
        await db.flush()
```

Create `backend/app/schemas/throw_profile.py`:

```python
from __future__ import annotations

from typing import Self

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.services.dartboard import FIELDS

MIN_SIGMA = 10
MAX_SIGMA = 60


class ThrowProfileData(BaseModel):
    """Spread of the throws in mm. Used for reading and for saving."""

    model_config = ConfigDict(from_attributes=True)

    sigma: int = Field(..., ge=MIN_SIGMA, le=MAX_SIGMA)
    strong_sigma: int = Field(..., ge=MIN_SIGMA, le=MAX_SIGMA)
    strong_fields: list[str]

    @field_validator("strong_fields")
    @classmethod
    def _check_fields(cls, fields: list[str]) -> list[str]:
        unknown = set(fields) - FIELDS
        if unknown:
            raise ValueError(f"unknown fields: {', '.join(sorted(unknown))}")
        if len(set(fields)) != len(fields):
            raise ValueError("fields must not repeat")
        return fields

    @model_validator(mode="after")
    def _check_spread(self) -> Self:
        if self.strong_sigma > self.sigma:
            raise ValueError("strong_sigma must not be larger than sigma")
        return self
```

- [ ] **Step 5: Add the endpoints and the live update**

Create `backend/app/routers/throw_profiles.py`:

```python
"""Own throw profile of a player (phones)."""

from __future__ import annotations

import logging

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.exceptions import AppError, forbidden
from app.models.player import Player
from app.repositories.match_repo import list_running_match_ids
from app.repositories.throw_profile_repo import (
    delete_throw_profile,
    get_throw_profile,
    save_throw_profile,
)
from app.routers.mobile import get_current_player
from app.schemas.throw_profile import ThrowProfileData
from app.services.checkout_plans import ThrowValues, prepare_profile
from app.websocket import manager

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/mobile/throw-profile", tags=["throw-profile"])


async def _get_participant(player: Player = Depends(get_current_player)) -> Player:
    if player.is_spectator:
        raise forbidden("Zuschauer haben kein Spielstärke-Profil.", "spectator")
    return player


async def _announce_change(db: AsyncSession, player_id: int) -> None:
    """Make the main screen reload the suggestions of a running match."""
    for match_id in await list_running_match_ids(db, player_id):
        await manager.broadcast_match(
            match_id, {"type": "checkout_update", "data": {"match_id": match_id}}
        )


@router.get("", response_model=ThrowProfileData | None)
async def read_own_profile(
    player: Player = Depends(_get_participant),
    db: AsyncSession = Depends(get_db),
):
    return await get_throw_profile(db, player.id)


@router.put("", status_code=204)
async def save_own_profile(
    body: ThrowProfileData,
    player: Player = Depends(_get_participant),
    db: AsyncSession = Depends(get_db),
) -> None:
    # Solved before saving: a profile that cannot be solved must not be stored.
    try:
        await prepare_profile(
            ThrowValues(body.sigma, body.strong_sigma, frozenset(body.strong_fields))
        )
    except Exception as exc:
        logger.exception("Throw profile of player %d cannot be solved", player.id)
        raise AppError(
            500, "Die Checkouts konnten nicht berechnet werden.", "calculation_failed"
        ) from exc
    await save_throw_profile(
        db, player.id, body.sigma, body.strong_sigma, body.strong_fields
    )
    await db.commit()
    await _announce_change(db, player.id)


@router.delete("", status_code=204)
async def delete_own_profile(
    player: Player = Depends(_get_participant),
    db: AsyncSession = Depends(get_db),
) -> None:
    await delete_throw_profile(db, player.id)
    await db.commit()
    await _announce_change(db, player.id)
```

Modify `backend/app/main.py`:

```diff
@@ -11,7 +11,15 @@ from fastapi.staticfiles import StaticFiles
 import app.models  # noqa: F401
 from app.database import init_db
 from app.exceptions import AppError
-from app.routers import betting, matches, mobile, players, tournaments, ws
+from app.routers import (
+    betting,
+    matches,
+    mobile,
+    players,
+    throw_profiles,
+    tournaments,
+    ws,
+)
 
 # Resolve user_input/pics relative to this file (backend/app/main.py → ../../user_input/pics)
 _PICS_DIR = Path(__file__).resolve().parent.parent.parent / "user_input" / "pics"
@@ -67,6 +75,7 @@ app.include_router(matches.router)
 app.include_router(ws.router)
 app.include_router(mobile.router)
 app.include_router(betting.router)
+app.include_router(throw_profiles.router)
 
 
 # ---------------------------------------------------------------------------
```

Modify `backend/app/repositories/match_repo.py`:

```diff
@@ -2,7 +2,7 @@
 
 from __future__ import annotations
 
-from sqlalchemy import select
+from sqlalchemy import or_, select
 from sqlalchemy.ext.asyncio import AsyncSession
 
 from app.models.match import Match, MatchStatus, RoundType
@@ -57,6 +57,22 @@ async def list_matches_by_tournament(
     return list(result.scalars().all())
 
 
+async def list_running_match_ids(db: AsyncSession, player_id: int) -> list[int]:
+    """Matches in progress in which this player takes part."""
+    result = await db.execute(
+        select(Match.id).where(
+            Match.status == MatchStatus.in_progress,
+            or_(
+                Match.player1_id == player_id,
+                Match.player2_id == player_id,
+                Match.player3_id == player_id,
+                Match.player4_id == player_id,
+            ),
+        )
+    )
+    return list(result.scalars().all())
+
+
 async def update_match_status(
     db: AsyncSession, match_id: int, status: MatchStatus
 ) -> Match:
```

Modify `backend/app/schemas/mobile.py`:

```diff
@@ -144,6 +144,7 @@ class MobileProfileResponse(BaseModel):
     tournament_id: int | None
     player_id: int
     name: str
+    is_spectator: bool
     photo_url: str | None
     # Vorrunde standings; rank is None for players who do not take part
     rank: int | None
```

Modify `backend/app/routers/mobile.py`:

```diff
@@ -418,6 +418,7 @@ async def mobile_me(
         tournament_id=None,
         player_id=current_player.id,
         name=current_player.name,
+        is_spectator=current_player.is_spectator,
         photo_url=f"/static/{photo_path}" if photo_path else None,
         rank=None,
         ko_standing=None,
```

- [ ] **Step 6: Put the personal suggestions into the match state**

Modify `backend/app/schemas/match.py`:

```diff
@@ -161,6 +161,9 @@ class MatchStateResponse(BaseModel):
     last_visit_total: int | None  # score of the most recent visit
     single_out_mode: bool
     checkout_suggestion: CheckoutSuggestionResponse | None
+    # Personal suggestions for the rest of the visit (darts left → remaining score →
+    # text); None if the current player has no throw profile
+    checkout_plan: dict[int, dict[int, str]] | None = None
 
 
 class FinishMatchRequest(BaseModel):
```

Modify `backend/app/routers/matches.py`:

```diff
@@ -2,6 +2,8 @@
 
 from __future__ import annotations
 
+import logging
+
 from fastapi import APIRouter, Depends
 from sqlalchemy.ext.asyncio import AsyncSession
 
@@ -21,6 +23,7 @@ from app.repositories.match_repo import (
     update_standings_after_vorrunde_match,
 )
 from app.repositories.special_event_repo import count_event_by_type_in_tournament
+from app.repositories.throw_profile_repo import get_throw_profile
 from app.repositories.tournament_repo import update_tournament_status
 from app.repositories.visit_repo import (
     get_last_visit_by_match,
@@ -40,6 +43,11 @@ from app.schemas.match import (
     VisitRequest,
     VisitResponse,
 )
+from app.services.checkout_plans import (
+    ThrowValues,
+    VisitSuggestions,
+    suggest_visit,
+)
 from app.services.events import detect_events
 from app.services.match import (
     Dart,
@@ -55,6 +63,8 @@ from app.services.match import (
 )
 from app.websocket import broadcast_betting_update, manager
 
+logger = logging.getLogger(__name__)
+
 router = APIRouter(prefix="/matches", tags=["matches"])
 
 # Vorrunde base score for reference
@@ -564,6 +574,24 @@ async def record_visit(
 # ---------------------------------------------------------------------------
 
 
+async def _personal_suggestions(
+    db: AsyncSession, player_id: int, remaining: int, single_out: bool
+) -> VisitSuggestions | None:
+    """Suggestions from the throw profile, or None for the standard tables."""
+    profile = await get_throw_profile(db, player_id)
+    if profile is None:
+        return None
+    values = ThrowValues(
+        profile.sigma, profile.strong_sigma, frozenset(profile.strong_fields)
+    )
+    try:
+        return await suggest_visit(values, remaining, single_out)
+    except Exception:
+        # The referee must be able to go on in any case.
+        logger.exception("No personal checkouts for player %d", player_id)
+        return None
+
+
 @router.get("/{match_id}/state", response_model=MatchStateResponse)
 async def get_match_state(
     match_id: int,
@@ -641,24 +669,38 @@ async def get_match_state(
 
     # Checkout suggestion for current player
     checkout = None
+    checkout_plan = None
     if current_player_id is not None and match.status == MatchStatus.in_progress:
         if current_player_id in team1_ids:
             remaining_for_current = remaining_p1
         else:
             remaining_for_current = remaining_p2
 
-        suggestion = get_checkout_suggestion(
-            remaining=remaining_for_current,
-            darts_remaining=3,
-            single_out=single_out_mode,
+        personal = await _personal_suggestions(
+            db, current_player_id, remaining_for_current, single_out_mode
         )
-        if suggestion is not None:
-            checkout = CheckoutSuggestionResponse(
-                darts=suggestion.darts,
-                is_finish=suggestion.is_finish,
-                leave=suggestion.leave,
-                text=suggestion.text,
+        if personal is not None:
+            checkout_plan = personal.later
+            if personal.first is not None:
+                checkout = CheckoutSuggestionResponse(
+                    darts=personal.first.darts,
+                    is_finish=personal.first.leave == 0,
+                    leave=personal.first.leave,
+                    text=personal.first.text,
+                )
+        else:
+            suggestion = get_checkout_suggestion(
+                remaining=remaining_for_current,
+                darts_remaining=3,
+                single_out=single_out_mode,
             )
+            if suggestion is not None:
+                checkout = CheckoutSuggestionResponse(
+                    darts=suggestion.darts,
+                    is_finish=suggestion.is_finish,
+                    leave=suggestion.leave,
+                    text=suggestion.text,
+                )
 
     return MatchStateResponse(
         match_id=match_id,
@@ -683,6 +725,7 @@ async def get_match_state(
         last_visit_total=last_visit_total,
         single_out_mode=single_out_mode,
         checkout_suggestion=checkout,
+        checkout_plan=checkout_plan,
     )
 
 
```

- [ ] **Step 7: Run the tests**

Run: `uv run python -m pytest tests/test_api_throw_profile.py tests/test_ws.py -q`
Expected: PASS, 31 tests.

- [ ] **Step 8: Full test run and commit**

Run the full backend test run from the working rules. Expected: every part reports `passed`, 547 tests in total; `ruff` still reports 31 findings, all E501.

```bash
git add backend/app backend/tests/test_api_throw_profile.py backend/tests/test_ws.py
git commit -m "feat: add throw profiles and personal checkout plans" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

- [ ] **Step 9: Hand over to the user**

Summarise the result in German and ask the user to test it. Provide the address of an isolated test server with suitable data: a match with 40 left for a player whose profile was saved through the API. The first suggestion on the main screen is already personal; after the first dart it is still the standard one until Task 38. **Do not merge before the user approves.** Afterwards follow the merge steps in the working rules.

---

## Task 37: Throw Profile on the Phone

**Branch:** `feature/throw-profile-page`

**Files:**
- Create: `frontend/src/utils/dartboard.ts`, `frontend/src/mobile/throwProfile/Dartboard.tsx`, `ThrowProfileEditor.tsx`, `ThrowProfileSection.tsx`, `ThrowProfileSection.css` (same folder)
- Modify: `frontend/src/api/types.ts`, `frontend/src/api/client.ts`, `frontend/src/mobile/screens/ProfilPage.tsx`, `frontend/src/mobile/screens/ProfilPage.css`
- Test: `frontend/src/__tests__/dartboard.test.ts`, `ThrowProfileSection.test.tsx`, `ProfilPage.test.tsx` (same folder)

- [ ] **Step 1: Write the failing geometry tests**

Create `frontend/src/__tests__/dartboard.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import {
  aimPoint,
  averageOnT20,
  fieldFromTap,
  hitsPerHundred,
  polar,
  scoreAt,
  SEGMENTS,
  simulateThrows,
} from '../utils/dartboard'

const segment = (number: number) => SEGMENTS.indexOf(number)

describe('dartboard', () => {
  it.each([
    [0, 20, 'Bull', 50],
    [10, 20, 'Bull', 25],
    [60, 20, '20', 20],
    [103, 19, 'T19', 57],
    [130, 6, '6', 6],
    [166, 16, 'D16', 32],
    [171, 16, null, 0],
  ])('scores a dart %d mm from the centre in segment %d', (radius, number, field, points) => {
    expect(scoreAt(polar(radius, segment(number)))).toEqual({ field, points })
  })

  it('separates neighbouring segments', () => {
    expect(scoreAt(polar(130, 0.49)).field).toBe('20')
    expect(scoreAt(polar(130, 0.51)).field).toBe('1')
    expect(scoreAt(polar(130, -0.51)).field).toBe('5')
  })

  it.each([
    [10, 'Bull'],
    [60, '7'],
    [90, 'T7'],
    [120, 'T7'],
    [135, '7'],
    [155, 'D7'],
    [195, 'D7'],
  ])('selects a field for a tap %d mm from the centre', (radius, field) => {
    expect(fieldFromTap(polar(radius, segment(7)))).toBe(field)
  })

  it.each(['Bull', '20', 'D16', 'T7'])('aims at the inside of %s', (field) => {
    expect(scoreAt(aimPoint(field)).field).toBe(field)
  })

  it('keeps the pattern of the throws when the spread changes', () => {
    const [near] = simulateThrows('Bull', 10, 1)
    const [far] = simulateThrows('Bull', 20, 1)
    expect(far.x).toBeCloseTo(2 * near.x)
    expect(far.y).toBeCloseTo(2 * near.y)
  })

  // Reference values of the backend (tests/test_dartboard.py uses the same formula)
  it('estimates hits and average', () => {
    expect(hitsPerHundred('Bull', 25)).toBeCloseTo(100 * (1 - Math.exp(-(15.9 ** 2) / 1250)), -0.5)
    expect(hitsPerHundred('D16', 12)).toBeGreaterThan(2 * hitsPerHundred('D16', 25))
    expect(averageOnT20(12)).toBeGreaterThan(averageOnT20(25))
    expect(averageOnT20(25)).toBeGreaterThan(42)
    expect(averageOnT20(25)).toBeLessThan(48)
  })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run (in `frontend/`): `npx vitest run src/__tests__/dartboard.test.ts`
Expected: FAIL, `../utils/dartboard` cannot be resolved.

- [ ] **Step 3: Implement the geometry**

Create `frontend/src/utils/dartboard.ts`:

```ts
/**
 * Dartboard geometry and simulated throws for the throw profile page.
 *
 * Positions are in mm, the centre is 0/0, y points down as in SVG. The checkouts
 * themselves are calculated by the backend (app/services/dartboard.py).
 */

export interface Point {
  x: number
  y: number
}

// Numbers clockwise, starting at the top
export const SEGMENTS = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5]

export const RADIUS = {
  bullseye: 6.35,
  bull: 15.9,
  tripleInner: 99,
  tripleOuter: 107,
  doubleInner: 162,
  doubleOuter: 170,
}

/** Radii of the aiming points; a single is aimed at its large outer area. */
const AIM_RADIUS = { single: 134.5, double: 166, triple: 103 }

/** Position on the circle; `segment` counts clockwise and may be fractional. */
export function polar(radius: number, segment: number): Point {
  const angle = (segment * Math.PI) / 10
  return { x: radius * Math.sin(angle), y: -radius * Math.cos(angle) }
}

function numberAt({ x, y }: Point): number {
  const degrees = (Math.atan2(x, -y) * 180) / Math.PI
  return SEGMENTS[Math.floor(((degrees + 369) % 360) / 18)]
}

/** Index of the segment of a field such as "20", "D16" or "T19". */
export function segmentOf(field: string): number {
  return SEGMENTS.indexOf(Number(field.replace(/\D/g, '')))
}

/** Field and points of a dart. "Bull" stands for bull and bullseye. */
export function scoreAt(point: Point): { field: string | null; points: number } {
  const radius = Math.hypot(point.x, point.y)
  if (radius <= RADIUS.bullseye) return { field: 'Bull', points: 50 }
  if (radius <= RADIUS.bull) return { field: 'Bull', points: 25 }
  if (radius > RADIUS.doubleOuter) return { field: null, points: 0 }
  const number = numberAt(point)
  if (radius >= RADIUS.tripleInner && radius <= RADIUS.tripleOuter) {
    return { field: `T${number}`, points: 3 * number }
  }
  if (radius >= RADIUS.doubleInner) return { field: `D${number}`, points: 2 * number }
  return { field: `${number}`, points: number }
}

/** Field for a tap. The rings are too narrow for a finger, so their zones are wider. */
export function fieldFromTap(point: Point): string {
  const radius = Math.hypot(point.x, point.y)
  const number = numberAt(point)
  if (radius < 30) return 'Bull'
  if (radius < 85) return `${number}`
  if (radius < 121) return `T${number}`
  if (radius < 150) return `${number}`
  return `D${number}`
}

export function aimPoint(field: string): Point {
  if (field === 'Bull') return { x: 0, y: 0 }
  if (field.startsWith('T')) return polar(AIM_RADIUS.triple, segmentOf(field))
  if (field.startsWith('D')) return polar(AIM_RADIUS.double, segmentOf(field))
  return polar(AIM_RADIUS.single, segmentOf(field))
}

/**
 * Normally distributed sample with sigma = 1. The fixed seed keeps the pattern, so
 * that moving the slider only changes the spread.
 */
function createSample(size: number): Point[] {
  let seed = 7
  const random = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  return Array.from({ length: size }, () => {
    const radius = Math.sqrt(-2 * Math.log(random()))
    const angle = 2 * Math.PI * random()
    return { x: radius * Math.cos(angle), y: radius * Math.sin(angle) }
  })
}

const SAMPLE = createSample(4000)

export function simulateThrows(field: string, sigma: number, count = SAMPLE.length): Point[] {
  const aim = aimPoint(field)
  return SAMPLE.slice(0, count).map(({ x, y }) => ({ x: aim.x + sigma * x, y: aim.y + sigma * y }))
}

/** How many of 100 throws at a field hit it. */
export function hitsPerHundred(field: string, sigma: number): number {
  const throws = simulateThrows(field, sigma)
  return (100 * throws.filter((point) => scoreAt(point).field === field).length) / throws.length
}

/** Expected 3-dart average when always aiming at the treble 20. */
export function averageOnT20(sigma: number): number {
  const throws = simulateThrows('T20', sigma)
  return (3 * throws.reduce((sum, point) => sum + scoreAt(point).points, 0)) / throws.length
}
```

- [ ] **Step 4: Run the tests and commit**

Run: `npx vitest run src/__tests__/dartboard.test.ts`
Expected: PASS.

```bash
git add frontend/src/utils/dartboard.ts frontend/src/__tests__/dartboard.test.ts
git commit -m "feat: add dartboard geometry for the throw profile page" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

- [ ] **Step 5: Write the failing page tests**

Create `frontend/src/__tests__/ThrowProfileSection.test.tsx`:

```tsx
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { deleteThrowProfile, getThrowProfile, saveThrowProfile } from '../api/client'
import type { ThrowProfile } from '../api/types'
import ThrowProfileSection from '../mobile/throwProfile/ThrowProfileSection'
import { polar, SEGMENTS } from '../utils/dartboard'

vi.mock('../api/client', () => ({
  getThrowProfile: vi.fn(),
  saveThrowProfile: vi.fn(),
  deleteThrowProfile: vi.fn(),
}))

const PROFILE: ThrowProfile = { sigma: 25, strong_sigma: 12, strong_fields: ['D16', '20'] }

const renderSection = async () => {
  render(<ThrowProfileSection />)
  await screen.findByRole('slider')
}

const openTab = (name: string) => userEvent.click(screen.getByRole('tab', { name }))
const moveSlider = (value: number) =>
  fireEvent.change(screen.getByRole('slider'), { target: { value } })

/** Taps the board; it is drawn with 1 px per mm and the centre at 200/200. */
const tap = (radius: number, number: number) => {
  const board = screen.getByRole('img')
  board.getBoundingClientRect = () => new DOMRect(0, 0, 400, 400)
  const { x, y } = polar(radius, SEGMENTS.indexOf(number))
  fireEvent.click(board, { clientX: 200 + x, clientY: 200 + y })
}

const strongFields = () =>
  screen.queryAllByRole('listitem').map((item) => item.textContent?.replace(' ✕', ''))

describe('ThrowProfileSection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getThrowProfile).mockResolvedValue(PROFILE)
    vi.mocked(saveThrowProfile).mockResolvedValue(undefined)
    vi.mocked(deleteThrowProfile).mockResolvedValue(undefined)
  })

  it('starts with default values if there is no profile', async () => {
    vi.mocked(getThrowProfile).mockResolvedValue(null)
    await renderSection()
    expect(screen.getByRole('slider')).toHaveValue('30')
    expect(screen.queryByText('Zurück zu Standard-Vorschlägen')).not.toBeInTheDocument()
    await openTab('Starke Felder')
    expect(screen.getByRole('slider')).toHaveValue('20')
    expect(screen.getByText('Noch kein starkes Feld gewählt.')).toBeInTheDocument()
  })

  it('explains the spread for the tapped target', async () => {
    await renderSection()
    expect(screen.getByText(/von 100 Würfen treffen T20/)).toBeInTheDocument()
    expect(screen.getByText(/Average auf T20: etwa 4\d/)).toBeInTheDocument()
    tap(135, 19)
    expect(screen.getByText(/von 100 Würfen treffen die einfache 19/)).toBeInTheDocument()
    tap(5, 20)
    expect(screen.getByText(/von 100 Würfen treffen Bull/)).toBeInTheDocument()
  })

  it('marks and removes strong fields', async () => {
    await renderSection()
    await openTab('Starke Felder')
    expect(strongFields()).toEqual(['D16', '20'])
    expect(screen.getByText(/treffen D16/)).toBeInTheDocument()

    tap(103, 19)
    expect(strongFields()).toEqual(['D16', '20', 'T19'])
    // The first tap on a marked field shows it, the second one removes it.
    tap(166, 16)
    expect(strongFields()).toEqual(['D16', '20', 'T19'])
    tap(166, 16)
    expect(strongFields()).toEqual(['20', 'T19'])
    await userEvent.click(screen.getByRole('button', { name: '20 entfernen' }))
    expect(strongFields()).toEqual(['T19'])
  })

  it('does not mark fields in the tab for normal fields', async () => {
    await renderSection()
    tap(103, 19)
    await openTab('Starke Felder')
    expect(strongFields()).toEqual(['D16', '20'])
  })

  it('never makes strong fields less accurate than normal ones', async () => {
    await renderSection()
    moveSlider(11)
    await openTab('Starke Felder')
    expect(screen.getByRole('slider')).toHaveValue('11')
    moveSlider(40)
    expect(screen.getByRole('slider')).toHaveValue('11')
  })

  it('saves the profile', async () => {
    await renderSection()
    moveSlider(35)
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(saveThrowProfile).toHaveBeenCalledWith({ ...PROFILE, sigma: 35 })
    expect(await screen.findByRole('status')).toHaveTextContent('Gespeichert')
    moveSlider(36)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('blocks the button while saving', async () => {
    vi.mocked(saveThrowProfile).mockReturnValue(new Promise(() => undefined))
    await renderSection()
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(screen.getByRole('button', { name: 'Wird berechnet…' })).toBeDisabled()
  })

  it('keeps the input if saving fails', async () => {
    vi.mocked(saveThrowProfile).mockRejectedValue(new Error('Kein Netz'))
    await renderSection()
    moveSlider(35)
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Kein Netz')
    expect(screen.getByRole('slider')).toHaveValue('35')
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeEnabled()
  })

  it('deletes the profile after a confirmation', async () => {
    await renderSection()
    await userEvent.click(screen.getByRole('button', { name: 'Zurück zu Standard-Vorschlägen' }))
    expect(deleteThrowProfile).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Ja, löschen' }))
    expect(deleteThrowProfile).toHaveBeenCalledOnce()
    expect(await screen.findByRole('status')).toHaveTextContent('Standard-Vorschläge')
    expect(screen.getByRole('slider')).toHaveValue('30')
    expect(
      screen.queryByRole('button', { name: 'Zurück zu Standard-Vorschlägen' }),
    ).not.toBeInTheDocument()
  })

  it('offers a second attempt if loading fails', async () => {
    vi.mocked(getThrowProfile).mockRejectedValueOnce(new Error('offline'))
    render(<ThrowProfileSection />)
    await userEvent.click(await screen.findByRole('button', { name: 'Erneut versuchen' }))
    expect(await screen.findByRole('slider')).toHaveValue('25')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
```

Modify `frontend/src/__tests__/ProfilPage.test.tsx`:

```diff
@@ -10,6 +10,9 @@ import ProfilPage from '../mobile/screens/ProfilPage'
 
 vi.mock('../api/client', () => ({ API_BASE: '/api', getMobileMe: vi.fn() }))
 vi.mock('../hooks/useWebSocket', () => ({ useWebSocket: vi.fn() }))
+vi.mock('../mobile/throwProfile/ThrowProfileSection', () => ({
+  default: () => <h2>Spielstärke-Profil</h2>,
+}))
 vi.mock('../data/playerProfiles.json', () => ({
   default: { Lars: { nickname: 'Nordhornet', funFact: 'schreibt Protokoll', bestPerformance: '?' } },
 }))
@@ -18,6 +21,7 @@ const makeProfile = (overrides: Partial<MobileProfileResponse> = {}): MobileProf
   tournament_id: 1,
   player_id: 4,
   name: 'Lars',
+  is_spectator: false,
   photo_url: '/static/Lars.png',
   rank: 3,
   ko_standing: null,
@@ -79,10 +83,17 @@ describe('ProfilPage', () => {
     expect(screen.queryByText('Platz 3')).not.toBeInTheDocument()
   })
 
-  it('announces the throw profile for a later version', async () => {
+  it('offers the throw profile to players, also without a tournament', async () => {
+    vi.mocked(getMobileMe).mockResolvedValue(makeProfile({ tournament_id: null, rank: null }))
     renderProfile()
     expect(await screen.findByRole('heading', { name: 'Spielstärke-Profil' })).toBeInTheDocument()
-    expect(screen.getByText('Coming soon (Cycle 6)')).toBeInTheDocument()
+  })
+
+  it('hides the throw profile from spectators', async () => {
+    vi.mocked(getMobileMe).mockResolvedValue(makeProfile({ is_spectator: true, rank: null }))
+    renderProfile()
+    expect(await screen.findByRole('heading', { name: 'Lars' })).toBeInTheDocument()
+    expect(screen.queryByRole('heading', { name: 'Spielstärke-Profil' })).not.toBeInTheDocument()
   })
 
   it('shows the player without a photo, profile entry or tournament', async () => {
```

- [ ] **Step 6: Run them to verify they fail**

Run: `npx vitest run src/__tests__/ThrowProfileSection.test.tsx src/__tests__/ProfilPage.test.tsx`
Expected: FAIL, `ThrowProfileSection` cannot be resolved.

- [ ] **Step 7: Add the API functions**

Modify `frontend/src/api/types.ts`:

```diff
@@ -338,10 +338,19 @@ export interface MobileStatsResponse {
   totals: Record<string, number>
 }
 
+/** Accuracy of a player: spread of the throws in mm. */
+export interface ThrowProfile {
+  sigma: number
+  strong_sigma: number
+  /** Fields with the smaller spread, e.g. "20", "D16", "T20" or "Bull" */
+  strong_fields: string[]
+}
+
 export interface MobileProfileResponse {
   tournament_id: number | null
   player_id: number
   name: string
+  is_spectator: boolean
   photo_url: string | null
   // Vorrunde standings; rank is null for players who do not take part
   rank: number | null
```

Modify `frontend/src/api/client.ts`:

```diff
@@ -20,6 +20,7 @@ import type {
   MobileBracketResponse,
   MobileStatsResponse,
   MobileProfileResponse,
+  ThrowProfile,
   BettingOverview,
   MobileBettingResponse,
   BetSide,
@@ -219,6 +220,16 @@ export const getMobileStats = (): Promise<MobileStatsResponse> =>
 export const getMobileMe = (): Promise<MobileProfileResponse> =>
   apiGetAuth<MobileProfileResponse>('/mobile/me')
 
+// null: the player has no profile and gets the standard checkouts.
+export const getThrowProfile = (): Promise<ThrowProfile | null> =>
+  apiGetAuth<ThrowProfile | null>('/mobile/throw-profile')
+
+export const saveThrowProfile = (profile: ThrowProfile): Promise<void> =>
+  apiSendAuth('PUT', '/mobile/throw-profile', profile)
+
+export const deleteThrowProfile = (): Promise<void> =>
+  apiSendAuth('DELETE', '/mobile/throw-profile')
+
 export const getBetting = (tournamentId: number): Promise<BettingOverview> =>
   apiGet<BettingOverview>(`/tournaments/${tournamentId}/betting`)
 
```

- [ ] **Step 8: Implement the section**

Create `frontend/src/mobile/throwProfile/Dartboard.tsx`:

```tsx
import type { MouseEvent } from 'react'
import {
  aimPoint,
  fieldFromTap,
  polar,
  RADIUS,
  SEGMENTS,
  segmentOf,
  type Point,
} from '../../utils/dartboard'

// Half the width of the drawing in mm, including the numbers around the board
const HALF_SIZE = 200
const NUMBER_RADIUS = 184

function ringPath(segment: number, inner: number, outer: number): string {
  const at = (radius: number, position: number) => {
    const { x, y } = polar(radius, position)
    return `${x.toFixed(2)} ${y.toFixed(2)}`
  }
  const [start, end] = [segment - 0.5, segment + 0.5]
  return [
    `M${at(inner, start)}`,
    `L${at(outer, start)}`,
    `A${outer} ${outer} 0 0 1 ${at(outer, end)}`,
    `L${at(inner, end)}`,
    `A${inner} ${inner} 0 0 0 ${at(inner, start)}Z`,
  ].join('')
}

function Segment({ index }: { index: number }) {
  const area = index % 2 === 0 ? 'board-dark' : 'board-light'
  const ring = index % 2 === 0 ? 'board-red' : 'board-green'
  const label = polar(NUMBER_RADIUS, index)
  return (
    <>
      <path className={area} d={ringPath(index, RADIUS.bull, RADIUS.doubleInner)} />
      <path className={ring} d={ringPath(index, RADIUS.tripleInner, RADIUS.tripleOuter)} />
      <path className={ring} d={ringPath(index, RADIUS.doubleInner, RADIUS.doubleOuter)} />
      <text className="board-number" x={label.x} y={label.y}>
        {SEGMENTS[index]}
      </text>
    </>
  )
}

/** Outline of a strong field, slightly larger than the field itself. */
function Mark({ field }: { field: string }) {
  if (field === 'Bull') return <circle className="board-mark" r={RADIUS.bull + 1} />
  const segment = segmentOf(field)
  if (field.startsWith('T')) return <path className="board-mark" d={ringPath(segment, 96, 110)} />
  if (field.startsWith('D')) return <path className="board-mark" d={ringPath(segment, 159, 173)} />
  return (
    <>
      <path className="board-mark" d={ringPath(segment, 18, 97)} />
      <path className="board-mark" d={ringPath(segment, 109, 160)} />
    </>
  )
}

interface DartboardProps {
  target: string
  throws: Point[]
  markedFields: string[]
  onSelect: (field: string) => void
}

/** Dartboard with simulated throws; a tap selects a field. */
export default function Dartboard({ target, throws, markedFields, onSelect }: DartboardProps) {
  const aim = aimPoint(target)

  const handleClick = (event: MouseEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const toMm = (offset: number, size: number) => (offset / size - 0.5) * 2 * HALF_SIZE
    onSelect(
      fieldFromTap({
        x: toMm(event.clientX - box.left, box.width),
        y: toMm(event.clientY - box.top, box.height),
      }),
    )
  }

  return (
    <svg
      className="board"
      viewBox={`${-HALF_SIZE} ${-HALF_SIZE} ${2 * HALF_SIZE} ${2 * HALF_SIZE}`}
      role="img"
      aria-label={`Dartboard mit simulierten Würfen auf ${target}`}
      onClick={handleClick}
    >
      <circle className="board-surround" r={HALF_SIZE - 2} />
      {SEGMENTS.map((number, index) => (
        <Segment key={number} index={index} />
      ))}
      <circle className="board-green" r={RADIUS.bull} />
      <circle className="board-red" r={RADIUS.bullseye} />
      {markedFields.map((field) => (
        <Mark key={field} field={field} />
      ))}
      {throws.map(({ x, y }, index) => (
        // The order of the throws never changes.
        <circle key={index} className="board-throw" cx={x} cy={y} r="3.4" />
      ))}
      <path className="board-aim" d={`M${aim.x - 11} ${aim.y}h22M${aim.x} ${aim.y - 11}v22`} />
    </svg>
  )
}
```

Create `frontend/src/mobile/throwProfile/ThrowProfileEditor.tsx`:

```tsx
import { useState } from 'react'
import { deleteThrowProfile, saveThrowProfile } from '../../api/client'
import type { ThrowProfile } from '../../api/types'
import { averageOnT20, hitsPerHundred, simulateThrows } from '../../utils/dartboard'
import Dartboard from './Dartboard'

type Tab = 'normal' | 'strong'

const TABS: { id: Tab; label: string; hint: string; slider: string }[] = [
  {
    id: 'normal',
    label: 'Normale Felder',
    hint: 'So streuen deine Würfe. Tippe auf das Board, um das Ziel zu wechseln.',
    slider: 'Normale Streuung',
  },
  {
    id: 'strong',
    label: 'Starke Felder',
    hint: 'Tippe auf die Felder, die dir besonders liegen: Single, Doppel, Triple oder Bull.',
    slider: 'Streuung auf starke Felder',
  },
]

const DEFAULT_PROFILE: ThrowProfile = { sigma: 30, strong_sigma: 20, strong_fields: [] }
const VISIBLE_THROWS = 100

const fieldName = (field: string) => (/^\d/.test(field) ? `die einfache ${field}` : field)

function hitText(field: string, sigma: number): string {
  const hits = Math.round(hitsPerHundred(field, sigma))
  return hits < 1
    ? `Weniger als 1 von 100 Würfen trifft ${fieldName(field)}`
    : `Etwa ${hits} von 100 Würfen treffen ${fieldName(field)}`
}

interface ThrowProfileEditorProps {
  /** null: the player still uses the standard suggestions. */
  saved: ThrowProfile | null
  onSaved: (profile: ThrowProfile | null) => void
}

export default function ThrowProfileEditor({ saved, onSaved }: ThrowProfileEditorProps) {
  const [draft, setDraft] = useState<ThrowProfile>(saved ?? DEFAULT_PROFILE)
  const [tab, setTab] = useState<Tab>('normal')
  const [target, setTarget] = useState('T20')
  const [confirmReset, setConfirmReset] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const isStrong = tab === 'strong'
  const sigma = isStrong ? draft.strong_sigma : draft.sigma
  const { hint, slider } = TABS.find(({ id }) => id === tab) ?? TABS[0]

  const change = (changes: Partial<ThrowProfile>) => {
    setDraft((current) => ({ ...current, ...changes }))
    setMessage(null)
  }

  const changeTab = (next: Tab) => {
    setTab(next)
    if (next === 'strong' && draft.strong_fields.length > 0) setTarget(draft.strong_fields[0])
  }

  // Strong fields are never less accurate than normal ones.
  const changeSigma = (value: number) =>
    change(
      isStrong
        ? { strong_sigma: Math.min(value, draft.sigma) }
        : { sigma: value, strong_sigma: Math.min(value, draft.strong_sigma) },
    )

  const removeField = (field: string) =>
    change({ strong_fields: draft.strong_fields.filter((other) => other !== field) })

  const selectField = (field: string) => {
    if (isStrong && !draft.strong_fields.includes(field)) {
      change({ strong_fields: [...draft.strong_fields, field] })
    } else if (isStrong && field === target) {
      removeField(field)
    }
    setTarget(field)
  }

  const submit = async (action: () => Promise<void>, onSuccess: () => void) => {
    setBusy(true)
    setMessage(null)
    setError(null)
    try {
      await action()
      onSuccess()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Das hat nicht geklappt.')
    } finally {
      setBusy(false)
      setConfirmReset(false)
    }
  }

  const save = () =>
    submit(
      () => saveThrowProfile(draft),
      () => {
        onSaved(draft)
        setMessage('Gespeichert. Deine Checkouts gelten ab sofort.')
      },
    )

  const reset = () =>
    submit(deleteThrowProfile, () => {
      onSaved(null)
      setDraft(DEFAULT_PROFILE)
      setMessage('Du bekommst wieder die Standard-Vorschläge.')
    })

  return (
    <div className="throw-profile">
      <div className="throw-tabs" role="tablist" aria-label="Spielstärke">
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => changeTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="mobile-hint">{hint}</p>
      <Dartboard
        target={target}
        throws={simulateThrows(target, sigma, VISIBLE_THROWS)}
        markedFields={isStrong ? draft.strong_fields : []}
        onSelect={selectField}
      />
      <div className="throw-result">
        <strong>{hitText(target, sigma)}</strong>
        {!isStrong && <span>{`Average auf T20: etwa ${Math.round(averageOnT20(sigma))}`}</span>}
      </div>
      <label className="throw-slider">
        <span className="throw-slider-label">
          <span>{slider}</span>
          <span>{`${sigma} mm`}</span>
        </span>
        <input
          type="range"
          min={10}
          max={60}
          value={sigma}
          aria-label={slider}
          aria-valuetext={`${sigma} Millimeter`}
          onChange={(event) => changeSigma(Number(event.target.value))}
        />
        <span className="throw-slider-ends" aria-hidden="true">
          <span>genau</span>
          <span>ungenau</span>
        </span>
      </label>
      {isStrong && draft.strong_fields.length === 0 && (
        <p className="mobile-hint">Noch kein starkes Feld gewählt.</p>
      )}
      {isStrong && draft.strong_fields.length > 0 && (
        <ul className="throw-fields" aria-label="Deine starken Felder">
          {draft.strong_fields.map((field) => (
            <li key={field}>
              <button
                type="button"
                aria-label={`${field} entfernen`}
                onClick={() => removeField(field)}
              >
                {field} ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      {error !== null && (
        <p className="throw-error" role="alert">
          {error}
        </p>
      )}
      {message !== null && (
        <p className="throw-message" role="status">
          {message}
        </p>
      )}
      <button type="button" className="throw-save" disabled={busy} onClick={() => void save()}>
        {busy ? 'Wird berechnet…' : 'Speichern'}
      </button>
      {saved !== null && !confirmReset && (
        <button type="button" className="throw-reset" onClick={() => setConfirmReset(true)}>
          Zurück zu Standard-Vorschlägen
        </button>
      )}
      {saved !== null && confirmReset && (
        <div className="throw-confirm">
          <p>Dein Profil wird gelöscht. Sicher?</p>
          <button type="button" disabled={busy} onClick={() => void reset()}>
            Ja, löschen
          </button>
          <button type="button" onClick={() => setConfirmReset(false)}>
            Abbrechen
          </button>
        </div>
      )}
    </div>
  )
}
```

Create `frontend/src/mobile/throwProfile/ThrowProfileSection.tsx`:

```tsx
import { useEffect, useState } from 'react'
import { getThrowProfile } from '../../api/client'
import type { ThrowProfile } from '../../api/types'
import ThrowProfileEditor from './ThrowProfileEditor'
import './ThrowProfileSection.css'

/** Loads the own throw profile and shows the editor on the profile page. */
export default function ThrowProfileSection() {
  // undefined: not loaded yet, null: no profile
  const [profile, setProfile] = useState<ThrowProfile | null | undefined>(undefined)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    getThrowProfile()
      .then((loaded) => {
        if (cancelled) return
        setProfile(loaded)
        setFailed(false)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [attempt])

  return (
    <section>
      <h2 className="mobile-heading">Spielstärke-Profil</h2>
      {failed && (
        <div className="mobile-error" role="alert">
          <p>Spielstärke-Profil konnte nicht geladen werden.</p>
          <button type="button" onClick={() => setAttempt((count) => count + 1)}>
            Erneut versuchen
          </button>
        </div>
      )}
      {profile === undefined && !failed && <p className="mobile-hint">Lädt…</p>}
      {profile !== undefined && <ThrowProfileEditor saved={profile} onSaved={setProfile} />}
    </section>
  )
}
```

Create `frontend/src/mobile/throwProfile/ThrowProfileSection.css`:

```css
/* Throw profile — spread sliders and dartboard on the mobile profile page */

.throw-profile {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.throw-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
  padding: 4px;
  background: #1a1a2e;
  border-radius: 12px;
}

.throw-tabs button {
  padding: 12px 4px;
  background: none;
  border: none;
  border-radius: 9px;
  color: #9ca3af;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}

.throw-tabs button[aria-selected='true'] {
  background: #1e3a5f;
  color: #f3f4f6;
}

/* ----- Dartboard ----- */

.board {
  display: block;
  width: 100%;
  cursor: pointer;
  touch-action: manipulation;
}

.board-surround {
  fill: #050508;
}

.board-dark {
  fill: #17171c;
}

.board-light {
  fill: #d9cfb4;
}

.board-red {
  fill: #b3262e;
}

.board-green {
  fill: #1f7a45;
}

.board-number {
  fill: #f3f4f6;
  font-size: 17px;
  font-weight: 700;
  text-anchor: middle;
  dominant-baseline: central;
}

.board-mark {
  fill: none;
  stroke: #4fc3f7;
  stroke-width: 4;
}

.board-throw {
  fill: #ffd54f;
  stroke: #0f0f1a;
}

.board-aim {
  fill: none;
  stroke: #fff;
  stroke-width: 2.5;
}

/* ----- Result and slider ----- */

.throw-result {
  display: flex;
  flex-direction: column;
  padding: 12px 16px;
  background: #1e3a5f;
  border-radius: 12px;
  color: #d1d5db;
}

.throw-result strong {
  color: #f3f4f6;
  font-size: 1.2rem;
  line-height: 1.35;
}

.throw-slider {
  display: flex;
  flex-direction: column;
}

.throw-slider-label,
.throw-slider-ends {
  display: flex;
  justify-content: space-between;
}

.throw-slider-label {
  color: #f3f4f6;
  font-weight: 700;
}

.throw-slider-ends {
  font-size: 0.9rem;
}

.throw-slider input {
  width: 100%;
  height: 44px;
  margin: 0;
  accent-color: #4fc3f7;
}

/* ----- Strong fields ----- */

.throw-fields {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.throw-fields button {
  min-height: 44px;
  padding: 0 14px;
  background: #12283f;
  border: 1px solid #4fc3f7;
  border-radius: 22px;
  color: #f3f4f6;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}

/* ----- Saving ----- */

.throw-save {
  padding: 14px;
  background: #4fc3f7;
  border: none;
  border-radius: 8px;
  color: #0f0f1a;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}

.throw-save:disabled {
  opacity: 0.6;
  cursor: wait;
}

.throw-reset,
.throw-confirm button {
  padding: 13px 16px;
  background: none;
  border: 1px solid #4a4a6a;
  border-radius: 8px;
  color: #f3f4f6;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}

.throw-confirm {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.throw-confirm p {
  grid-column: 1 / -1;
  margin: 0;
  color: #f3f4f6;
}

.throw-message {
  margin: 0;
  color: #81c784;
}

.throw-error {
  margin: 0;
  color: #fecaca;
}

.throw-profile button:focus-visible,
.throw-slider input:focus-visible {
  outline: 2px solid #4fc3f7;
  outline-offset: 2px;
}
```

- [ ] **Step 9: Replace the placeholder on the profile page**

Modify `frontend/src/mobile/screens/ProfilPage.tsx`:

```diff
@@ -3,6 +3,7 @@ import { API_BASE, getMobileMe } from '../../api/client'
 import type { MobileProfileResponse } from '../../api/types'
 import profiles from '../../data/playerProfiles.json'
 import { clearToken } from '../mobileAuth'
+import ThrowProfileSection from '../throwProfile/ThrowProfileSection'
 import TournamentData from '../TournamentData'
 import './ProfilPage.css'
 
@@ -64,10 +65,7 @@ function Profile({ me }: { me: MobileProfileResponse }) {
         </div>
       </section>
       {me.tournament_id !== null && <TournamentStats me={me} />}
-      <section className="profil-coming-soon">
-        <h2 className="mobile-heading">Spielstärke-Profil</h2>
-        <p>Coming soon (Cycle 6)</p>
-      </section>
+      {!me.is_spectator && <ThrowProfileSection />}
     </>
   )
 }
```

Modify `frontend/src/mobile/screens/ProfilPage.css`:

```diff
@@ -52,23 +52,6 @@
   line-height: 1.3;
 }
 
-.profil-coming-soon {
-  padding: 14px 16px;
-  background: #2a2a2a;
-  border: 1px dashed #555;
-  border-radius: 12px;
-  color: #a3a3a3;
-}
-
-.profil-coming-soon .mobile-heading {
-  margin-bottom: 4px;
-  color: inherit;
-}
-
-.profil-coming-soon p {
-  margin: 0;
-}
-
 .profil-logout {
   padding: 13px 16px;
   background: none;
```

- [ ] **Step 10: Full check**

Run the full frontend check from the working rules. Expected: 247 tests passed, 0 ESLint errors (1 known warning), no TypeScript errors.

- [ ] **Step 11: Look at the page in a browser**

Open `/mobile/profil` on the isolated test server at 390 px width. Compare it with the approved design: both tabs, points follow the slider smoothly, singles, doubles, triples and the bull can be tapped, nothing is wider than the screen.

- [ ] **Step 12: Commit**

```bash
git add frontend/src
git commit -m "feat: add the throw profile to the mobile profile page" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

- [ ] **Step 13: Hand over to the user**

Summarise the result in German and ask the user to test it. Provide the address of an isolated test server with suitable data: the login of a player with a profile and of one without. **Do not merge before the user approves.** Afterwards follow the merge steps in the working rules.

---

## Task 38: Personal Checkouts on the Main Screen

**Branch:** `feature/personal-checkouts`

**Files:**
- Modify: `frontend/src/api/types.ts`, `frontend/src/screens/ScoreEntryScreen.tsx`
- Test: `frontend/src/__tests__/ScoreEntryScreen.test.tsx`, `frontend/src/__tests__/SpielePage.test.tsx`

- [ ] **Step 1: Write the failing tests**

Modify `frontend/src/__tests__/ScoreEntryScreen.test.tsx`:

```diff
@@ -89,6 +89,7 @@ function makeMatchState(overrides: Partial<MatchStateResponse> = {}): MatchState
     last_visit_total: null,
     single_out_mode: false,
     checkout_suggestion: null,
+    checkout_plan: null,
     ...overrides,
   }
 }
@@ -517,6 +518,70 @@ describe('ScoreEntryScreen', () => {
     expect(screen.queryByText('T20 T20 S3')).not.toBeInTheDocument()
   })
 
+  // ---- personal checkout plan -------------------------------------------------------
+
+  const personalState = (overrides: Partial<MatchStateResponse> = {}) =>
+    makeMatchState({
+      remaining_p1: 40,
+      checkout_suggestion: { darts: ['8', 'D16'], is_finish: true, leave: 0, text: '8 D16' },
+      checkout_plan: { 2: { 32: 'D16', 20: 'D10' }, 1: { 16: '8 → Rest 8' } },
+      ...overrides,
+    })
+
+  it('follows the personal plan after every dart', async () => {
+    vi.mocked(getMatchState).mockResolvedValue(personalState())
+    const user = userEvent.setup()
+    renderScoreEntry()
+    await waitForLoaded()
+    expect(screen.getByText('8 D16')).toBeInTheDocument()
+
+    await user.click(screen.getByRole('button', { name: '8' }))
+    expect(screen.getByText('D16', { selector: '.score-checkout' })).toBeInTheDocument()
+    await user.click(screen.getByRole('button', { name: '16' }))
+    expect(screen.getByText('8 → Rest 8')).toBeInTheDocument()
+  })
+
+  it('shows nothing instead of a standard checkout if the plan has no entry', async () => {
+    vi.mocked(getMatchState).mockResolvedValue(personalState({ checkout_plan: { 2: {}, 1: {} } }))
+    const user = userEvent.setup()
+    const { container } = renderScoreEntry()
+    await waitForLoaded()
+    await user.click(screen.getByRole('button', { name: '8' }))
+    container.querySelectorAll('.score-checkout').forEach((line) => {
+      expect(line).not.toBeVisible()
+    })
+  })
+
+  it('reloads the suggestions on checkout_update and keeps the entered darts', async () => {
+    vi.mocked(getMatchState).mockResolvedValue(
+      personalState({ checkout_plan: null, checkout_suggestion: null }),
+    )
+    const user = userEvent.setup()
+    const { rerender } = renderScoreEntry()
+    await waitForLoaded()
+    await user.click(screen.getByRole('button', { name: '20' }))
+    expect(screen.getByText('D10', { selector: '.score-checkout' })).toBeInTheDocument()
+
+    vi.mocked(getMatchState).mockResolvedValue(
+      personalState({ checkout_plan: { 2: { 20: '4 D8' }, 1: {} } }),
+    )
+    vi.mocked(useWebSocket).mockReturnValue({
+      lastEvent: { type: 'checkout_update', data: { match_id: 1 } },
+      isConnected: true,
+    })
+    rerender(
+      <MemoryRouter initialEntries={['/score/1']}>
+        <TournamentProvider>
+          <Routes>
+            <Route path="/score/:matchId" element={<ScoreEntryScreen />} />
+          </Routes>
+        </TournamentProvider>
+      </MemoryRouter>,
+    )
+    expect(await screen.findByText('4 D8')).toBeInTheDocument()
+    expect(screen.getByRole('button', { name: 'Dart 1: 20' })).toBeInTheDocument()
+  })
+
   // ---- match finished overlay -----------------------------------------------------
 
   it('shows match finished overlay when recordVisit returns match_finished=true', async () => {
```

The match state of the other test file needs the new field, too.

Modify `frontend/src/__tests__/SpielePage.test.tsx`:

```diff
@@ -60,6 +60,7 @@ const makeState = (overrides: Partial<MatchStateResponse> = {}): MatchStateRespo
   last_visit_total: 60,
   single_out_mode: false,
   checkout_suggestion: null,
+  checkout_plan: null,
   ...overrides,
 })
 
```

- [ ] **Step 2: Run them to verify they fail**

Run (in `frontend/`): `npx vitest run src/__tests__/ScoreEntryScreen.test.tsx`
Expected: the three new tests FAIL, all others pass.

- [ ] **Step 3: Use the personal plan**

Modify `frontend/src/api/types.ts`:

```diff
@@ -215,6 +215,9 @@ export interface MatchStateResponse {
   last_visit_total: number | null
   single_out_mode: boolean
   checkout_suggestion: CheckoutSuggestion | null
+  // Personal suggestions for the rest of the visit: darts left → remaining score →
+  // text. null: the current player has no throw profile
+  checkout_plan: Record<number, Record<number, string>> | null
 }
 
 // ---------------------------------------------------------------------------
```

Modify `frontend/src/screens/ScoreEntryScreen.tsx`:

```diff
@@ -5,7 +5,7 @@ import type { MatchRead, MatchStateResponse, Player, RoundType, SpecialEventItem
 import { SpecialEventPopup } from '../components/SpecialEventPopup'
 import { useAudio } from '../hooks/useAudio'
 import { useWebSocket } from '../hooks/useWebSocket'
-import { getDoubleOutCheckout, getSingleOutCheckout, type CheckoutSuggestion } from '../utils/checkout'
+import { getDoubleOutCheckout, getSingleOutCheckout } from '../utils/checkout'
 import './ScoreEntryScreen.css'
 
 // ---------------------------------------------------------------------------
@@ -383,6 +383,11 @@ export default function ScoreEntryScreen() {
       refreshMatchState()
       refreshHistory()
     }
+
+    // A player changed the throw profile; darts already entered are kept.
+    if (lastEvent.type === 'checkout_update') {
+      refreshMatchState()
+    }
   }, [lastEvent, refreshMatchState, refreshHistory])
 
   // Reset pending darts when the active player changes
@@ -457,20 +462,24 @@ export default function ScoreEntryScreen() {
     activePlayerId != null
 
   // Dynamic checkout suggestion: recalculated as darts are entered mid-visit
-  function activeDynamicCheckout(): CheckoutSuggestion | null {
+  function activeCheckoutText(): string | null {
     if (!matchState || activePlayerId == null || matchFinished) return null
     if (pendingDartCount === 0) {
       // No darts entered yet — use the server suggestion as-is
-      return matchState.checkout_suggestion
+      return matchState.checkout_suggestion?.text ?? null
     }
     const team1Active = team1Ids.includes(activePlayerId)
     const activeRemaining = team1Active ? matchState.remaining_p1 : matchState.remaining_p2
     const effectiveRemaining = activeRemaining - pendingDartTotal
     const dartsLeft = 3 - pendingDartCount
-    if (matchState.single_out_mode) {
-      return getSingleOutCheckout(effectiveRemaining, dartsLeft)
+    if (matchState.checkout_plan != null) {
+      // Never mixed with the standard tables; no entry e.g. after a bust
+      return matchState.checkout_plan[dartsLeft]?.[effectiveRemaining] ?? null
     }
-    return getDoubleOutCheckout(effectiveRemaining, dartsLeft)
+    const standard = matchState.single_out_mode
+      ? getSingleOutCheckout(effectiveRemaining, dartsLeft)
+      : getDoubleOutCheckout(effectiveRemaining, dartsLeft)
+    return standard?.text ?? null
   }
 
   // Per-player average lookup
@@ -674,9 +683,9 @@ export default function ScoreEntryScreen() {
           {!matchFinished && (
             <div
               className="score-checkout"
-              style={{ visibility: isTeam1Active && activeDynamicCheckout() != null ? 'visible' : 'hidden' }}
+              style={{ visibility: isTeam1Active && activeCheckoutText() != null ? 'visible' : 'hidden' }}
             >
-              {isTeam1Active ? activeDynamicCheckout()?.text ?? '\u00A0' : '\u00A0'}
+              {isTeam1Active ? activeCheckoutText() ?? '\u00A0' : '\u00A0'}
             </div>
           )}
         </div>
@@ -722,9 +731,9 @@ export default function ScoreEntryScreen() {
           {!matchFinished && (
             <div
               className="score-checkout"
-              style={{ visibility: !isTeam1Active && activePlayerId != null && activeDynamicCheckout() != null ? 'visible' : 'hidden' }}
+              style={{ visibility: !isTeam1Active && activePlayerId != null && activeCheckoutText() != null ? 'visible' : 'hidden' }}
             >
-              {!isTeam1Active && activePlayerId != null ? activeDynamicCheckout()?.text ?? '\u00A0' : '\u00A0'}
+              {!isTeam1Active && activePlayerId != null ? activeCheckoutText() ?? '\u00A0' : '\u00A0'}
             </div>
           )}
         </div>
```

- [ ] **Step 4: Full check**

Run the full frontend check from the working rules. Expected: 250 tests passed, 0 ESLint errors (1 known warning), no TypeScript errors.

- [ ] **Step 5: Look at the main screen in a browser**

On the isolated test server, check with a saved profile:

- A long plan such as `T19 T19 T14 → Rest 44` (200 left, 25 mm) stays on one line and does not move the layout, in singles and in doubles.
- The suggestion changes after every entered dart, also after a miss, and after DEL.
- Saving another profile on the phone changes the suggestion at once, and entered darts stay.
- Without a profile everything looks as before.

- [ ] **Step 6: Commit**

```bash
git add frontend/src
git commit -m "feat: show personal checkouts on the main screen" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

- [ ] **Step 7: Hand over to the user**

Summarise the result in German and ask the user to test it. Provide the address of an isolated test server with suitable data: a running match between a player with a profile and one without. **Do not merge before the user approves.** Afterwards follow the merge steps in the working rules.

---

## End of Cycle 5

- [ ] Full test pass on `development`
- [ ] Complete tournament on isolated test servers, with several different profiles, in singles and in doubles
- [ ] Tick off Cycle 5 in `ROADMAP.md`, write `lessons_learned/cycle_5.md`
- [ ] After the user's approval: merge into `master`, tag `v5.0`, push `master`, `development` and the tag
