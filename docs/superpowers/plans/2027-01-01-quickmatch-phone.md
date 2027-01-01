# Quickmatch on the Phone — Implementation Plan

**Goal:** A phone can enter the darts of the quickmatch that runs on the main screen.

**Architecture:** see the spec. Executed inline on `feature/quickmatch-phone` in the worktree
`../Dartstournament-quickmatch`; one fresh reviewer at the end.

**Spec:** `docs/superpowers/specs/2027-01-01-quickmatch-phone-design.md`

## Global Constraints

- Without a phone, the quickmatch looks and behaves as today. Tournaments do not change.
- UI in German; code, comments and commits in English. No new ruff, ESLint or tsc findings
  (31 old ruff errors). Baseline: backend 1117, frontend 950 tests.
- Manual checks only on ports 8011/5181 with an own database; no camera is opened.
- Few test processes at low priority: the computer froze once under the tests.

## Review Focus

1. The answer of an action gets lost, or somebody taps twice: one visit, no wrong error.
2. The main screen is reloaded or shows the versus screen: the phone keeps the entry and the
   cameras.
3. The backend is down or restarts: the main screen can go on.
4. Two phones, or phone and main screen, act at the same moment.
5. Darts that were typed but not confirmed when the entry changes hands.

## Task 1: Backend

**Files:** `services/quickmatch_live.py`, `schemas/quickmatch_live.py`,
`routers/quickmatch_live.py` (new), `routers/ws.py`, `main.py`; `tests/test_quickmatch_live.py`

State from the main screen, returned to the phones with `is_open`, `controller_id` and
`controller_name`:

```
match, rematch_of, status: versus|playing|leg_done|finished, total_visits, leg,
sides: [{kind, name, player_id}] x2, current, remaining, legs, sets, legs_to_win,
sets_to_win, single_out, can_undo, winner, computer_darts: [label]
```

- [ ] Tests for the service through REST and both WebSockets, then the code
- [ ] Commit `feat: pass the quickmatch on to the phones`

## Task 2: Main screen

**Files:** `quickmatch/useQuickmatchHost.ts` (new), `engine.ts` (`rematchOf`),
`QuickmatchScreen.tsx`, `VersusScreen.tsx`, `components/RefereeBar.tsx` (label)

- [ ] Tests: published state, actions, order "state before answer", control and takeover,
  camera entry only after the control is known, backend down
- [ ] Commit `feat: let a phone control the quickmatch on the main screen`

## Task 3: Phone

**Files:** `mobile/quickmatch/QuickmatchPage.tsx`, `useLiveQuickmatch.ts`,
`QuickmatchCard.tsx` (new), `SpielePage.tsx`, `RefereeParts.tsx` (label), `App.tsx`,
`api/client.ts`, `api/types.ts`, `hooks/useWebSocket.ts`

- [ ] Tests for every status, actions, takeover, lost answer, cameras, the list of games
- [ ] Commit `feat: enter a quickmatch on the phone`

## Task 4: Documentation and check

- [ ] `CLAUDE.md` (QUICKMATCH, CAMERA), note in the old quickmatch spec
- [ ] Full checks; browser check with main screen and phone, also against the computer
- [ ] Review by a fresh agent, corrections, full checks
- [ ] **Stop**: summary and how to test; no merge without approval
