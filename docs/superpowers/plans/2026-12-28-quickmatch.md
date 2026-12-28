# Quickmatch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A quick game outside of tournaments, between two players, guests or against the computer, started from the start page.

**Architecture:** The match runs in the browser. It is stored as settings plus a list of visits in `localStorage`; a pure function replays them into the full state, so a correction only removes visits. The backend has two endpoints without stored state: checkout suggestions and one visit of the computer.

**Tech Stack:** FastAPI, numpy, pytest; React, TypeScript, Vitest + Testing Library. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-28-quickmatch-design.md`

## Global Constraints

- One branch `feature/quickmatch`, created from `development` in a worktree outside of OneDrive: `git worktree add -b feature/quickmatch C:/Users/jwingerning/worktrees/darts-quickmatch development`, then `uv sync --extra dev` in `backend/` and `npm ci` in `frontend/`. The branch is never pushed.
- **Never merge without the user's explicit approval.** After Task 4: stop, summarise, explain how to test.
- No change to the database, to `ScoreEntryScreen` or to the behaviour of tournament matches.
- UI in German; code, comments and commits in English. Conventional Commits with the Claude co-author trailer.
- New code adds no ruff, ESLint or TypeScript findings. Note the test and lint counts on `development` before Task 1.
- Manual checks never use ports 8000 or 5173. Backend on 8011, started from a temporary directory with a copy of `backend/darts.db`; Vite on 5181 with `VITE_API_URL=http://127.0.0.1:8011`. Confirm the port in the backend log first. The worktree has no `user_input/`: copy `sound/` and `pics/` into it (ignored by Git).

**Full checks**, at the same time because they do not depend on each other: in `backend/` `uv run python -m pytest tests/ -q` and `uv run ruff check .`; in `frontend/` `npm run test:run`, `npm run lint` and `npx tsc -b`.

## Review Focus

1. A correction while the computer is throwing: its visit must not arrive afterwards (Task 4).
2. The computer throws first and nobody has thrown yet: no correction is offered (Tasks 2, 4).
3. The deciding leg: the result shows it, legs are not reset to 0 : 0 when the match is over (Task 2).
4. The backend is down during the turn of a human: the entry still works, with suggestions from the fixed tables (Task 4).
5. Damaged data in `localStorage` must not break the start page (Task 2, 3).
6. The admin PIN expires during a match: nothing happens until the start page is opened (Task 3).

## File Map

| File | Task | Responsibility |
|---|---|---|
| `backend/app/services/computer_player.py` (new) | 1 | Average → spread, choice of targets, throws |
| `backend/app/services/dartboard.py` | 1 | `land`: value and band of one dart |
| `backend/app/routers/quickmatch.py`, `schemas/quickmatch.py` (new) | 1 | The two endpoints |
| `backend/app/routers/entry.py`, `services/checkout_plans.py`, `main.py` | 1 | Suggestions without a player; `sigma` may be a float; router |
| `frontend/src/quickmatch/engine.ts` (new) | 2 | Rules |
| `frontend/src/quickmatch/storage.ts` (new) | 2 | `localStorage` |
| `frontend/src/quickmatch/QuickmatchSetupScreen.tsx`, `Stepper.tsx`, `setup.css` (new) | 3 | Setup |
| `frontend/src/screens/HomeScreen.tsx`, `App.tsx` | 3, 4 | Buttons and routes |
| `frontend/src/quickmatch/QuickmatchScreen.tsx`, `ScorePanel.tsx`, `ResultOverlays.tsx`, `useAdvice.ts`, `useComputerTurn.ts` (new) | 4 | Match screen |
| `frontend/src/utils/checkout.ts`, `utils/dartFields.ts`, `api/client.ts`, `api/types.ts` | 4 | Table fallback before the first dart, label of a dart, requests |

---

### Task 1: Computer player and API

**Test files:** `backend/tests/test_computer_player.py`, `backend/tests/test_api_quickmatch.py`

**Interfaces produced**

```python
# app/services/dartboard.py
def land(x: float, y: float) -> tuple[int, DartBand]:
    """Value and band of one dart at a position in mm."""

# app/services/computer_player.py
@dataclass(frozen=True)
class ThrownDart:
    value: int
    band: DartBand

def spread_for_average(average: float) -> float: ...

def throw_visit(
    solution: Solution, spread: float, remaining: int, single_out: bool,
    rng: np.random.Generator,
) -> list[ThrownDart]: ...
```

| Endpoint | Request | Response |
|---|---|---|
| `POST /quickmatch/suggestions` | `player_id: int \| None`, `remaining` 1–1001, `single_out: bool` | `checkout_suggestion`, `checkout_plan`, `finish_plan` |
| `POST /quickmatch/computer-visit` | `average` 10–100, `remaining`, `single_out` | `darts: [{value, band}]`, one to three |

Both refuse `remaining = 1` with Double-Out (422), which cannot occur in a match.

**Core logic**

```python
# Simulated average for a spread in mm (501, Double-Out), see the spec
_AVERAGES = (7.1, 10.8, 14.0, 19.4, 22.5, 26.6, 31.7, 39.3, 51.3, 62.9, 72.0, 84.4, 107.7)
_SPREADS = (80, 60, 50, 40, 35, 30, 25, 20, 15, 12, 10, 8, 5)

def spread_for_average(average: float) -> float:
    return round(float(np.interp(average, _AVERAGES, _SPREADS)), 1)

def throw_visit(solution, spread, remaining, single_out, rng):
    plan = plan_visit(solution, remaining)
    lowest = 1 if single_out else 2
    darts: list[ThrownDart] = []
    for darts_left in range(DARTS_PER_VISIT, 0, -1):
        # Above the range of the plan, only points count
        label, _points = plan.get((remaining, darts_left), (None, 0))
        target = _TARGET_BY_LABEL[label] if label else _best_scoring(solution)
        dx, dy = rng.normal(0, spread, 2)
        value, band = land(target.x + dx, target.y + dy)
        darts.append(ThrownDart(value, band))
        remaining -= value
        # A finish or a bust ends the visit; the caller applies the rules.
        if remaining < lowest:
            break
    return darts
```

- `_TARGET_BY_LABEL`: every `target.field`, plus `B` and `BE` for the bull.
- `_best_scoring`: the target with the highest `solution.rules.hits @ np.arange(MAX_DART + 1)`.
- The endpoint gets the solution from `prepare_profile(ThrowValues(spread, spread, frozenset()))[not single_out]`, which is cached and runs in a worker thread.
- `suggest_checkout` and `_calculated_suggestions` accept `player_id: int | None`; `None` means standard values. The log message uses `%s`.

**Steps**

- [ ] Write the tests:
  - `land`: `(0,0)` → 50 bullseye, `(10,0)` → 25 bull, `(0,103)` → 60 triple, `(0,166)` → 40 double, `(0,130)` → 20 single, `(0,171)` → 0 miss.
  - `spread_for_average` returns 20 for 39.3 and 5–8 for 100, and falls with a rising average.
  - Spread 1 mm: 40 left in Double-Out → the visit scores 40 and ends on a double (several routes are equally good, so do not expect D20); 170 left → 60, 60, 50; 501 left → three times 60.
  - With a scripted generator that moves the dart from D1 to a chosen spot, 2 left in Double-Out: landing in the single 2 ends the visit after one dart, as does landing in T20.
  - 100 simulated legs with a fixed seed for the averages 20, 40 and 80: the result is within 15 % and every leg ends on a double.
  - API: valid answers; 422 for average 9 and 101, remaining 0 and 1002, and 1 left in Double-Out; a guest gets the same suggestions as a player without a profile, a player with a saved profile gets other ones; no row is added to any table.
- [ ] Run `uv run python -m pytest tests/test_computer_player.py tests/test_api_quickmatch.py -q`: fails because the modules are missing.
- [ ] Implement; the same command passes.
- [ ] Run the full backend checks. Commit `feat: add a computer player and checkout suggestions for quickmatches`.

### Task 2: Rules and storage in the frontend

**Test files:** `frontend/src/__tests__/quickmatchEngine.test.ts`, `quickmatchStorage.test.ts`

**Interfaces produced**

```ts
// quickmatch/engine.ts
export type SideIndex = 0 | 1
export type Finish = 'double' | 'single' | 'switch'
export type Side =
  | { kind: 'human'; playerId: number | null; name: string } // null: guest
  | { kind: 'computer'; average: number; name: string }

export interface QuickmatchSettings {
  sides: [Side, Side]
  startingPoints: number
  legsToWin: number
  setsToWin: number
  finish: Finish
  switchAfter: number // visits per player and leg, only for 'switch'
  firstThrow: SideIndex | 'random'
}

export interface ThrownDart { value: number; band: string }

export interface Quickmatch {
  settings: QuickmatchSettings
  firstSide: SideIndex
  visits: ThrownDart[][]
}

export interface VisitOutcome {
  side: SideIndex
  total: number // 0 for a bust
  isBust: boolean
  legWon: boolean
}

export interface QuickmatchState {
  current: SideIndex
  remaining: [number, number]
  legs: [number, number] // in the current set
  sets: [number, number]
  averages: [number, number]
  visitsInLeg: [number, number]
  legNumber: number // counted through the whole match
  singleOut: boolean // for the current side
  winner: SideIndex | null
  last: VisitOutcome | null
  visitSides: SideIndex[]
}

export function createMatch(settings: QuickmatchSettings, random?: () => number): Quickmatch
export function rematch(match: Quickmatch): Quickmatch // the other side throws first
export function replay(match: Quickmatch): QuickmatchState
export function addVisit(match: Quickmatch, darts: ThrownDart[]): Quickmatch
export function canUndo(match: Quickmatch): boolean
export function undo(match: Quickmatch): Quickmatch

// quickmatch/storage.ts
export function saveMatch(match: Quickmatch): void
export function loadMatch(): Quickmatch | null
```

**Core logic**

```ts
function scoreVisit(darts: ThrownDart[], remaining: number, singleOut: boolean) {
  const total = darts.reduce((sum, dart) => sum + dart.value, 0)
  const left = remaining - total
  let running = 0
  const last = darts.find((dart) => (running += dart.value) === remaining)
  const endsOnDouble = last?.band === 'double' || last?.band === 'bullseye'
  const isBust = left < 0 || (!singleOut && (left === 1 || (left === 0 && !endsOnDouble)))
  return { total: isBust ? 0 : total, isBust, legWon: !isBust && left === 0 }
}
```

- `replay` walks through the visits. After a won leg: legs + 1; with enough legs, sets + 1. If the match is won, it stops there and keeps legs and remaining points for the result. Otherwise legs return to 0 after a set, both sides get the starting points again and `visitsInLeg` returns to 0.
- First throw of a leg: `firstSide` for odd `legNumber`, the other side for even ones.
- Single-Out: always for `'single'`; for `'switch'` when `visitsInLeg[current] >= switchAfter`.
- `undo` cuts the list at the last visit of a human: `visitSides.map((s) => sides[s].kind === 'human').lastIndexOf(true)`. `canUndo` is false if there is none.
- Only one key, `quickmatch`: the setup reads the last settings from the last match, also if it is finished. `loadMatch` parses and replays inside `try`, and returns `null` for unreadable data or if `sides` does not have two entries.

**Steps**

- [ ] Write the engine tests: bust below 0, on 1 and on a single in Double-Out; the same visits in Single-Out; D18 and T12 are told apart; darts after the finish count 0; the switch after x visits, for each side separately, and back in the next leg; legs to sets to the match; result after the deciding leg; first throw alternates across sets; averages with a bust and over several legs; `undo` between two humans, against the computer, across a leg, across a set and after the match; `canUndo` is false while only the computer has thrown; `rematch` changes the first side; `createMatch` with both results of `random`.
- [ ] Write the storage tests: saving and loading; empty storage; `null`, `{}` and broken JSON.
- [ ] Run `npx vitest run quickmatch`: fails because the modules are missing.
- [ ] Implement; the same command passes.
- [ ] Commit `feat: add the rules of the quickmatch`.

### Task 3: Setup and start page

**Consumes:** `createMatch`, `loadMatch`, `saveMatch`, `replay`; `getPlayers` from `api/client`.
**Test files:** `frontend/src/__tests__/QuickmatchSetupScreen.test.tsx`, `HomeScreen.test.tsx`

**Behaviour**

- `/quickmatch` is a child of `AdminGuard`. The layout uses the classes of `SetupScreen` (`setup-screen`, `mode-toggle`, `start-btn`).
- Per side a labelled `<select>`: "Spieler wählen", "Gast", "Computer", then all players who are not spectators. An option that is taken by the other side is disabled (players and the computer, not "Gast").
- Only with a computer: slider 10–100 in steps of 5, label "Genauigkeit: Average ca. 40".
- Starting points: 301 / 501 / 701 / "Andere" with a number field (101–1001).
- `Stepper` (`label`, `value`, `min`, `max`, `onChange`) for legs, sets and the visits before the switch.
- Finish: "Double-Out", "Single-Out", "Wechsel zu Single-Out". First throw: name of side 1, name of side 2, "Zufall".
- Names in the match: player name, "Computer", "Gast" or, with two guests, "Gast 1" and "Gast 2".
- "Spiel starten" is disabled with a reason as long as a side is empty or the points are invalid. It saves the match and opens `/quickmatch/play`.
- With a running match (`winner === null`) a hint: "Es läuft noch ein Quickmatch. Ein neues Spiel ersetzt es."
- Fields start with the settings of the last match. A player who no longer exists leaves the side empty.
- If the players cannot be loaded, an error is shown; guests and the computer still work.
- Start page: button "Quickmatch" below "Neues Turnier erstellen", and "Quickmatch fortsetzen" only with a running match.

**Steps**

- [ ] Write the tests, one for each point above, including the limits of the number field (100, 101, 1001, 1002, 301.5) and the saved match after "Spiel starten". Start page: both buttons, no "fortsetzen" without a match, with a finished one and with damaged data.
- [ ] Run `npx vitest run QuickmatchSetup HomeScreen`: the new tests fail.
- [ ] Implement; the same command passes.
- [ ] Commit `feat: set up a quickmatch from the start page`.

### Task 4: Match screen

**Consumes:** everything from Tasks 1 to 3; `DartFieldSelector`, `SingleOutPopup`, `useAudio`, `currentCheckoutText`, `currentFinishText`, the classes of `ScoreEntryScreen.css`.
**Test file:** `frontend/src/__tests__/QuickmatchScreen.test.tsx`

**Interfaces produced**

```ts
// api/types.ts
export type QuickmatchAdvice = Pick<
  MatchStateResponse, 'checkout_suggestion' | 'checkout_plan' | 'finish_plan'
>
// api/client.ts
export const getQuickmatchAdvice = (playerId: number | null, remaining: number, singleOut: boolean): Promise<QuickmatchAdvice>
export const throwComputerVisit = (average: number, remaining: number, singleOut: boolean): Promise<ThrownDart[]>
// utils/dartFields.ts
export function dartLabel(value: number, band: string): string // "T20", "BE", "0"
// utils/checkout.ts: tableCheckoutText is exported
```

**Turn of the computer**

```ts
/** Lets the computer throw while `turn` is set. A new turn or null stops the old one. */
export function useComputerTurn(
  turn: { average: number; remaining: number; singleOut: boolean; visit: number } | null,
  onVisit: (darts: ThrownDart[]) => void,
): { darts: ThrownDart[]; error: string | null; retry: () => void }
```

- The effect depends on the values of `turn`, not on the object. Its cleanup sets `active = false`; after every `await` the code returns if it is no longer active. So a correction or leaving the page can never be followed by the old visit.
- One second (`DART_PAUSE_MS`) before every dart and before `onVisit`, which is a `useEffectEvent`.
- `turn` is `null` if a human throws, the match is over, the overlay after a leg is open or the Single-Out popup is shown.

**Screen**

- The route `/quickmatch/play` is outside of `AdminGuard`. Without a stored match it leads to `/quickmatch`.
- State: the match, the darts entered so far, `startedAt` (number of visits at which the overlay after a leg was closed) and `announced`. Everything else comes from `replay`.
- Overlay after a leg: `last.legWon && winner === null && startedAt !== visits.length`. It shows the score and who starts; "Leg starten" plays "Game on".
- Single-Out popup: shown while `singleOut` is true and `announced` differs from the current key; the key is the leg number, or a fixed one if the whole match is Single-Out. "Revanche" resets it.
- `DartFieldSelector` gets `key={visits.length}` and `clearOnConfirm={false}`. In the turn of the computer its darts take the place of the entry (`phone-entry`, `phone-darts`).
- `useAdvice` ignores answers for an older situation. If the request fails, the first suggestion comes from `tableCheckoutText(remaining, 3, singleOut)` and there is no second one.
- Every change is saved immediately. After each visit: `playWin()` for a leg, `playBust()` or `playScore(total)`. "Game on" once when a running match is opened, but not behind the overlay after a leg.
- Result: winner, sets (legs if one set wins the match; remaining points if one leg does) and both averages; "Revanche", "Neue Einstellungen", "Hauptmenü" and "Letzten Wurf korrigieren".

**Steps**

- [ ] Write the tests, with fake timers for the computer: a complete leg between two humans up to the result; sets and legs shown or hidden; bust; overlay after a leg and the next first throw; popup once per leg and once for a Single-Out match; darts of the computer appear one by one and are then scored; no entry meanwhile; a correction during its turn removes the visit of the human and no late visit arrives; no correction while only the computer has thrown; an error with "Erneut versuchen"; suggestions for a player, a guest and after a failed request; an old answer is ignored; reload in the middle of a match; "Revanche", "Neue Einstellungen", "Hauptmenü"; no stored match.
- [ ] Run `npx vitest run QuickmatchScreen`: fails because the screen is missing.
- [ ] Implement; the same command passes.
- [ ] Run all full checks and compare with the counts noted at the beginning.
- [ ] In a browser with the ports above: one match between a player and a guest (2 legs, 2 sets, switch after 2 visits) and one against the computer, with sounds, a correction during its turn and a reload. Check the layout at 1920 × 1080 and 1366 × 768, and that `darts.db` of the test copy has no new rows.
- [ ] Commit `feat: play a quickmatch on the main screen`.
- [ ] Add the quickmatch to the summary in `CLAUDE.md` (start page, rules, nothing is saved). Commit `docs: describe the quickmatch`.
- [ ] Stop: summary for the user, how to test, ask for approval to merge.

After approval: merge into `development` with `--no-ff`, repeat the full checks, tick the item in `ROADMAP.md`, push `development`, remove the worktree and the branch.
