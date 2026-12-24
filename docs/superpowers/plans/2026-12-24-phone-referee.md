# Phone Referee Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A tournament player volunteers as referee and enters bull throw and darts on the phone, while the laptop follows as the display.

**Architecture:** The role is one nullable column, `matches.referee_id`. The existing match endpoints serve both devices: a request with a login token comes from a phone, one without comes from the laptop, and a guard compares it with the role. Phones reload the match state after every WebSocket event; the laptop handles each event individually for sounds and popups.

**Tech Stack:** FastAPI, SQLAlchemy (async, SQLite), pytest; React, TypeScript, Vite, Vitest + Testing Library. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-24-phone-referee-design.md`

## Global Constraints

- One branch per task, created from `development`. **Never merge without the user's explicit approval**; each task ends with a summary and how to test it. After approval: merge with `--no-ff`, rerun the tests, tick the task in `ROADMAP.md`, push `development`, delete the branch. Task branches are never pushed.
- Code, comments, commits and docs in English; UI and API error texts in German. Conventional Commits with the Claude co-author trailer.
- The laptop has no login and never sends a token.
- Guests cannot be referee. A guest is anybody who does not take part in the current tournament. Joachim is exempt.
- Nobody referees their own match, except Joachim. Joachim can take the role at any time; nobody can take it from him on a phone.
- One unfinished match per referee.
- The phone plays no sounds and shows no popups.
- Without a referee, the laptop behaves exactly as before.
- Before Task 39, run both full checks on `development` and note test counts, ESLint and ruff findings. New code adds no findings.
- Manual checks never use ports 8000 or 5173 (the user's servers and real database). Copy `backend/darts.db` into a temporary directory, start the backend from there on 8011 and Vite on 5181 with `VITE_API_URL=http://127.0.0.1:8011`. Confirm the port in the backend log before any write request.

**Full checks:** in `backend/`: `uv run python -m pytest tests/ -q` and `uv run ruff check . --statistics`; in `frontend/`: `npm run test:run`, `npm run lint`, `npx tsc -b`.

## Review Focus

1. The Wi-Fi drops the answer and the referee taps again: a visit counts once, an undo removes one visit (Task 39, `known_visits`).
2. A late dart message arrives after its visit was confirmed: the laptop shows no ghost darts (Task 39).
3. The phone reloads in the middle of a match: the referee is back in the entry without volunteering again (Task 40).
4. Several WebSocket messages arrive in one render: no popup or announcement is lost, none plays twice (Task 41, `onEvent`).
5. The role changes while darts are half entered: they disappear on both devices and are never sent (Tasks 40 and 41).

## File Map

| File | Task | Responsibility |
|---|---|---|
| `backend/app/models/match.py`, `backend/app/database.py` | 39 | Column `referee_id` and its migration |
| `backend/app/services/referee.py` (new) | 39 | Rules: who may take the role, who may enter |
| `backend/app/routers/referee.py` (new) | 39 | Take and hand back the role, broadcast pending darts |
| `backend/app/routers/matches.py`, `betting.py`, `mobile.py`, schemas | 39 | Guard, lock, new response fields and events |
| `frontend/src/utils/dartFields.ts` (new), `utils/checkout.ts` | 40 | Dart fields and checkout text shared by both devices |
| `frontend/src/mobile/screens/SpielePage.tsx` | 40 | Volunteer button |
| `frontend/src/mobile/referee/*` (new) | 40 | Referee page |
| `frontend/src/hooks/useWebSocket.ts` | 41 | Callback for every single event |
| `frontend/src/components/RefereeBar.tsx` (new), `hooks/useOpenRefereedMatch.ts` (new) | 41 | Referee display, opening the match |
| `frontend/src/screens/*` | 41 | Laptop follows the phone |

---

### Task 39: Referee role in the backend

**Branch:** `feature/referee-role`

**Files:**
- Create: `backend/app/services/referee.py`, `backend/app/routers/referee.py`, `backend/app/schemas/referee.py`, `backend/tests/test_api_referee.py`
- Modify: `backend/app/models/match.py`, `backend/app/database.py`, `backend/app/main.py`, `backend/app/repositories/match_repo.py`, `backend/app/routers/{matches,betting,mobile,ws}.py`, `backend/app/schemas/{match,mobile}.py`
- Test: `backend/tests/test_api_referee.py`, `backend/tests/test_betting_migration.py`

**Interfaces:**
- Consumes: `get_current_player`, `get_active_tournament` (`routers/mobile.py`), `side_of(match, player_id)` (`services/betting.py`), `manager`.
- Produces, HTTP (`Bearer` = phone token):

| Endpoint | Success | Errors (`code`) |
|---|---|---|
| `PUT /mobile/matches/{id}/referee` Bearer | 204, also if already held | 403 `guest`, 403 `own_match`, 409 `referee_taken`, 409 `other_match`, 409 `invalid_match_status` (finished), 404 (not in the active tournament) |
| `DELETE /mobile/matches/{id}/referee` Bearer | 204 | 409 `not_referee` |
| `DELETE /matches/{id}/referee` | 204, also without a referee | 404 |
| `POST /mobile/matches/{id}/darts` Bearer, `{"known_visits": int, "darts": [{"label": str, "value": int}]}` (0 to 3 darts, value 0–60, label at most 3 characters) | 204 | 409 `not_referee`, 409 `stale_visit` |
| existing `bull-throw`, `start`, `visits`, `visits/last` | unchanged | 409 `referee_active` (no token although there is a referee), 409 `not_referee` (token of somebody else, or no referee) |

- Produces, fields: `VisitRequest.known_visits: int | None = None`; query parameter `known_visits: int | None` on `DELETE …/visits/last`; `MatchRead.referee_id: int | None`; `MatchStateResponse` gets `referee_id: int | None`, `referee_name: str | None`, `total_visits: int` (whole match), `betting_closed: bool`; `MobileLiveMatch` and `MobileUpcomingMatch` get `referee_id`, `referee_name`, `can_referee: bool` (whether the requesting person could take the role right now).
- Produces, events:
  - match channel `referee_update`: `{match_id, referee_id, referee_name, released_by}`, `released_by` is `"phone"`, `"laptop"` or `null` (role taken)
  - tournament channel `referee_update`: `{tournament_id, match_id}`
  - match channel `darts_pending`: `{match_id, darts}`
  - tournament channel `match_opened`: `{tournament_id, match_id}`, only after a bull throw from a phone
  - `score_update` gets `source: "phone" | "laptop"`, and its `special_events` get `tournament_count`

- [ ] **Step 1: Write the failing tests** in `tests/test_api_referee.py`. Copy the `client` fixture of `test_api_betting.py`. Helpers: `_setup(client)` creates the nine players of `test_api_matches.PLAYER_NAMES` (contains Joachim), starts a `fixed` tournament and returns the tournament ID and all matches; `_auth(player_id)` returns the header; `_outsiders(match, players)` returns the players outside a match without Joachim; `_referee_match(client)` lets the first outsider take a match without Joachim and returns `(match, header)`.

```python
def test_first_volunteer_gets_the_role(client):
    # a, b: outsiders of match m
    assert client.put(f"/mobile/matches/{m}/referee", headers=_auth(a)).status_code == 204
    late = client.put(f"/mobile/matches/{m}/referee", headers=_auth(b))
    assert (late.status_code, late.json()["code"]) == (409, "referee_taken")
    assert client.get(f"/matches/{m}/state").json()["referee_id"] == a

def test_guest_is_rejected(client):              # registered on the phone: 403 "guest"
def test_player_outside_the_tournament_is_a_guest(client):  # POST /players afterwards: 403 "guest"
def test_joachim_may_referee_without_taking_part(client):   # tournament without him: 204
def test_registered_guest_named_joachim_has_no_special_role(client):  # DB without Joachim: 403 "guest"
def test_own_match_is_rejected(client):          # 403 "own_match"
def test_joachim_may_referee_his_own_match(client):         # 204
def test_joachim_takes_over(client):             # 204; the old referee's visit: 409 "not_referee"
def test_nobody_takes_over_from_joachim(client): # 409 "referee_taken"
def test_only_one_unfinished_match(client):      # 409 "other_match"
def test_joachims_previous_match_becomes_free(client):      # old match: referee_id is None
def test_new_role_ends_the_one_of_a_finished_match(client): # old match: referee_id is None
def test_hand_back(client):                      # 204, then another player can volunteer
def test_laptop_takes_over(client):              # DELETE without token: 204; laptop visit: 201

def test_laptop_is_locked_while_there_is_a_referee(client):
    # bull-throw, start, visits and visits/last without token: each 409 "referee_active"

def test_phone_without_role_is_rejected(client):
    # the same four requests with a token but no referee: each 409 "not_referee"

def test_repeated_visit_counts_once(client):
    body = {"player_id": p, "dart1": 20, "dart2": 20, "dart3": 20, "known_visits": 0}
    assert client.post(url, json=body, headers=ref).status_code == 201
    again = client.post(url, json=body, headers=ref)
    assert (again.status_code, again.json()["code"]) == (409, "stale_visit")
    assert client.get(f"/matches/{m}/state").json()["total_visits"] == 1

def test_repeated_undo_removes_one_visit(client):
    # two visits, twice DELETE …/visits/last?known_visits=2: 200, then 409; total_visits == 1

def test_late_darts_are_rejected(client):
    # one visit recorded, then darts with known_visits=0: 409 "stale_visit", no broadcast

def test_ko_bull_throw_waits_for_the_walk_on(client):
    # KO match, phone: 409 "walk_on_pending"; after POST /close-betting: 200

def test_can_referee_flag(client):
    # GET /mobile/matches: outsider True, participant False, guest False,
    # after somebody else took it: outsider False, Joachim True
```

  For events, patch `manager.broadcast_match` and `manager.broadcast_tournament` with recording coroutines:

```python
def test_events(client, monkeypatch):
    # claim: released_by None and the referee's name; phone release: "phone"; laptop: "laptop"
    # phone bull throw: match_opened; laptop bull throw: no match_opened
    # visit: source "phone" / "laptop"; every special event has tournament_count >= 1
    # darts: darts_pending with exactly the darts sent
    # close-betting: match_state on the match channel
```

  Extend `test_empty_legacy_tables_are_replaced`: `assert "referee_id" in await _columns(legacy_engine, "matches")`.

- [ ] **Step 2: Run them:** `uv run python -m pytest tests/test_api_referee.py tests/test_betting_migration.py -q`. Expected: FAIL (404 for the new endpoints, missing column).

- [ ] **Step 3: Add the column.** `Match.referee_id: Mapped[int | None]`, foreign key to `players.id`; migration in `init_db()` like `betting_closed`: `ALTER TABLE matches ADD COLUMN referee_id INTEGER REFERENCES players(id)`.

- [ ] **Step 4: Write `services/referee.py`:**

```python
HEAD_REFEREE_NAME = "Joachim"

# Held from the first read to the commit of every request that changes a match or
# its referee. Without it, two volunteers or two quick taps could both succeed.
# Always taken before betting_lock.
match_lock = asyncio.Lock()

async def hold_match_lock() -> AsyncIterator[None]: ...   # dependency with yield

def is_head_referee(player: Player) -> bool: ...          # name matches and not is_spectator

def claim_error(match: Match, player: Player, participant_ids: set[int],
                referee_name: str | None, other_match: Match | None) -> AppError | None: ...

def ensure_may_enter(match: Match, player: Player | None) -> None: ...   # raises AppError

def ensure_current(known_visits: int | None, total_visits: int) -> None: ...  # None: no check
```

  `claim_error` checks in this order: finished match, already the referee (`None`), Joachim (`None`), guest, own match, taken, other match. `can_referee` is `claim_error(...) is None and match.referee_id != player.id`. Texts:

| Code | Text |
|---|---|
| `guest` | Gäste können nicht Schiedsrichter sein. |
| `own_match` | Du kannst nicht dein eigenes Match leiten. |
| `referee_taken` | `{name} ist schon Schiedsrichter.` |
| `other_match` | Du leitest schon ein anderes Match. |
| `not_referee` | Du bist nicht Schiedsrichter dieses Matches. |
| `referee_active` | Die Eingabe läuft gerade über das Handy. |
| `stale_visit` | Der Spielstand hat sich geändert. Bitte prüfe ihn. |
| `walk_on_pending` | Startet zuerst die Einlaufmusik am Laptop. |

- [ ] **Step 5: Write `routers/referee.py`** and register it in `main.py`. In `match_repo.py`, add `list_matches_by_referee(db, tournament_id, player_id) -> list[Match]`. Taking a role clears `referee_id` on the person's finished matches and, for Joachim, on his unfinished one; each cleared match broadcasts `referee_update` with `released_by: "phone"`. Broadcast after the commit.

- [ ] **Step 6: Extend the existing endpoints.** In `routers/mobile.py`, add `get_optional_player(...) -> Player | None` using `HTTPBearer(auto_error=False)`: no header returns `None`, an invalid token is a 401. The four entry endpoints depend on it and on `hold_match_lock`, and call `ensure_may_enter` directly after loading the match. Move the visit query in `record_visit` up for `ensure_current`. `close_betting` additionally broadcasts `match_state` (`match_id`, `status`) on the match channel, because the phone waits for it. Add the new events to the docstring of `ws.py`.

- [ ] **Step 7: Run the tests of Step 2.** Expected: PASS. Then run the full backend check: all old tests pass unchanged.

- [ ] **Step 8: Commit** `feat: add the referee role for phones`, then stop for the user's approval.

---

### Task 40: Referee page on the phone

**Branch:** `feature/referee-phone`

**Files:**
- Create: `frontend/src/utils/dartFields.ts`, `frontend/src/mobile/referee/{RefereePage,BullThrowStep,DartEntry}.tsx`, `frontend/src/mobile/referee/RefereePage.css`, `frontend/src/mobile/referee/usePendingDarts.ts`
- Modify: `frontend/src/App.tsx`, `frontend/src/api/{client,types}.ts`, `frontend/src/utils/checkout.ts`, `frontend/src/screens/ScoreEntryScreen.tsx` (imports only), `frontend/src/mobile/screens/SpielePage.{tsx,css}`
- Test: `frontend/src/__tests__/{dartFields.test.ts,RefereePage.test.tsx,SpielePage.test.tsx}`

**Interfaces:**
- Consumes: everything Task 39 produces.
- Produces:

```ts
// utils/dartFields.ts — DartField, SINGLE_ROW, DOUBLE_ROW, TRIPLE_ROW moved from ScoreEntryScreen
export function toVisitRequest(
  darts: (DartField | null)[], playerId: number, knownVisits?: number): VisitRequest

// utils/checkout.ts — moved from activeCheckoutText() in ScoreEntryScreen
export function currentCheckoutText(
  state: MatchStateResponse, remaining: number, pending: { total: number; count: number },
): string | null

// api/types.ts
export interface PendingDart { label: string; value: number }

// api/client.ts — all send the token and return Promise<void>
claimReferee(matchId); releaseReferee(matchId)
sendPendingDarts(matchId, knownVisits, darts: PendingDart[])
refereeBullThrow(matchId, body: BullThrowRequest); refereeStartMatch(matchId)
refereeRecordVisit(matchId, body: VisitRequest); refereeUndoVisit(matchId, knownVisits)
```

- [ ] **Step 1: Extend the types and client functions.** Mirror the fields of Task 39 in `types.ts`, allow `POST` in `apiSendAuth`, and add the new fields to all test fixtures (`npx tsc -b` lists them).

- [ ] **Step 2: Move the shared code** into `dartFields.ts` and `checkout.ts` and use it in `ScoreEntryScreen`. Test in `dartFields.test.ts`:

```ts
it('treats missing darts as misses', () => {
  const t20 = TRIPLE_ROW.find((f) => f.label === 'T20')!
  expect(toVisitRequest([t20, null, null], 10, 4)).toEqual({
    player_id: 10, dart1: 60, dart2: 0, dart3: 0,
    bounce_flags: [false, false, false], robin_hood_flags: [false, false, false],
    dart_bands: ['triple', 'miss', 'miss'], known_visits: 4,
  })
})
it('marks bounce and Robin Hood', …)   // B0 → bounce_flags[0], R0 → robin_hood_flags[0]
```

  Run `npm run test:run`. Expected: PASS, including the unchanged ScoreEntryScreen tests. Commit `refactor: share dart fields and checkout text`.

- [ ] **Step 3: Write the failing tests for `SpielePage`** (add a `MemoryRouter`; log in with `setToken('t', 7, 'Lena')`):

```ts
it('offers the role when can_referee is set')      // button "Ich bin Schiedsrichter"
it('opens the entry after volunteering')           // claimReferee(6), then /mobile/schiedsrichter/6
it('shows who was faster')                         // claimReferee rejects: message as alert, list reloaded
it('names the referee')                            // "Schiedsrichter: Mike", no button
it('lets Joachim take over')                       // referee_id 2, can_referee true: button "Übernehmen"
it('links the own match to the entry')             // referee_id 7: link "Zur Eingabe"
```

- [ ] **Step 4: Implement** a `RefereeLine` in `SpielePage.tsx` for live and upcoming matches. Run `npx vitest run src/__tests__/SpielePage.test.tsx`. Expected: PASS. Commit `feat: volunteer as referee on the phone`.

- [ ] **Step 5: Write the failing tests for `RefereePage`** (mock client and `useWebSocket` as in `SpielePage.test.tsx`; the logged-in player is the referee):

```ts
// Bull throw
it('records the bull throw and starts the match')  // tap Lars, "Auswerten", "Weiter": refereeBullThrow(1, { winner_id: 10 }), refereeStartMatch(1)
it('asks for the best opponent in doubles')        // { best_player_id, best_opponent_id }; the partner cannot be selected
it('repeats a tie')                                // "Unentschieden": selection empty, hint "Bitte erneut werfen"
it('waits for the walk-on in KO matches')          // betting_closed false: hint "Startet zuerst die Einlaufmusik am Laptop.", no player buttons
it('continues after the bull throw on reload')     // status bull_throw: starting player and "Weiter"
// Entry
it('enters a visit')                               // Triple, 20, 5, 0, "Bestätigen": T20, 5, miss with known_visits
it('returns to Single after a double or triple')
it('sends every dart to the laptop')               // sendPendingDarts(1, 4, [{ label: 'T20', value: 60 }])
it('does not send an empty list after confirming') // it would close the leg overlay on the laptop
it('deletes the last dart')
it('updates the checkout after every dart')
it('keeps the darts and shows the error when offline')  // refereeRecordVisit rejects, same total_visits
it('drops the darts when the score changed')       // total_visits differs after reload
it('ignores a second tap while saving')            // one call
it('corrects the last visit')                      // refereeUndoVisit(1, total_visits); hidden at 0 visits
// End and role
it('starts the next leg')                          // "Leg 2 starten": sendPendingDarts(1, n, [])
it('finishes the match')                           // "Fertig": releaseReferee, back to /mobile/spiele
it('corrects the last visit after the match')
it('hands the role back after a confirmation')     // "Schiedsrichter abgeben", "Ja, abgeben"
it('names the new referee when the role is lost')  // referee_id 5: "Joachim hat übernommen.", no entry
it('explains a role ended by the laptop')          // referee_id null: "Du bist nicht mehr Schiedsrichter."
it('resumes the entry after a reload')             // first render with in_progress and own referee_id
```

- [ ] **Step 6: Implement the page** at `/mobile/schiedsrichter/:matchId` inside `MobileGuard`.
  - `RefereePage` loads `getMatch`, `getPlayers` and `getMatchState`, again after every event and every failed request. Only the newest answer counts (as in `TournamentData`). The status selects the step; `state.referee_id` is compared with `getStoredPlayerId()`.
  - `DartEntry` props: `{ match, state, playerMap, onConfirm(darts), onUndo, busy }`. Its React key is `state.total_visits`, which clears the darts exactly when the score changes.
  - `usePendingDarts(matchId: number, knownVisits: number): (darts: PendingDart[]) => void` has one request in flight at a time and afterwards sends only the newest list. Errors are ignored, because the display must not block the entry.
  - The leg end is shown if this page confirmed the visit and `current_leg` increased while the match goes on.
  - CSS: number grid with 5 columns, buttons at least 48 px high, `touch-action: manipulation`, everything visible without scrolling at 360 × 640 px.

- [ ] **Step 7: Run** `npx vitest run src/__tests__/RefereePage.test.tsx`, expected PASS, then the full frontend check.

- [ ] **Step 8: Check by hand** with a phone-sized window (360 × 640): one singles and one doubles match completely by phone, including reload and correction.

- [ ] **Step 9: Commit** `feat: add the referee page for phones`, then stop for the user's approval. Mention that the laptop follows only after Task 41.

---

### Task 41: Laptop follows the phone

**Branch:** `feature/referee-laptop`

**Files:**
- Create: `frontend/src/components/RefereeBar.{tsx,css}`, `frontend/src/hooks/useOpenRefereedMatch.ts`, `frontend/src/__tests__/{RefereeBar,useWebSocket,useOpenRefereedMatch}.test.tsx`
- Modify: `frontend/src/hooks/useWebSocket.ts`, `frontend/src/api/client.ts`, `frontend/src/screens/{BullThrowScreen,ScoreEntryScreen,StandingsScreen,NextMatchesScreen,BracketScreen,LightningScreen}.tsx`, `CLAUDE.md`, `ROADMAP.md`, `DEPLOYMENT.md`
- Test: `frontend/src/__tests__/{BullThrowScreen,ScoreEntryScreen,StandingsScreen}.test.tsx`

**Interfaces:**
- Consumes: events and fields of Task 39; `currentCheckoutText`, `PendingDart` of Task 40.
- Produces:

```ts
useWebSocket(channel, id, onEvent?: (event: WsEvent) => void)  // return value unchanged
endRefereeRole(matchId: number): Promise<void>                 // DELETE /matches/{id}/referee, no token
RefereeBar({ matchId, refereeName, onReleased }: { matchId: number; refereeName: string; onReleased: () => void })
useOpenRefereedMatch(): (event: WsEvent) => void               // match_opened → /bull-throw/{match_id}
```

- [ ] **Step 1: Write the failing test for `useWebSocket`** with a fake `WebSocket` class: two messages inside one `act()` call `onEvent` twice, in order. `lastEvent` alone keeps only the second.

- [ ] **Step 2: Implement `onEvent`**, called in `onmessage` through a ref so that a new callback does not reconnect. Run the test. Expected: PASS.

- [ ] **Step 3: Write the failing tests for opening a match:** `match_opened` on `StandingsScreen` leads to `/bull-throw/5`; other events do not navigate. In `BullThrowScreen.test.tsx`:

```ts
it('shows the result of the phone')            // match_state bull_throw, starting_player_id 20: "Mike wirft zuerst!"
it('moves on when the referee starts')         // match_state in_progress: Score Screen
it('shows an earlier bull throw on opening')   // getMatch status bull_throw, starting_player_id 10: "Lars wirft zuerst!"
it('skips a match that is already running')    // getMatch status in_progress: Score Screen
it('locks the selection while there is a referee')  // "Schiedsrichter: Lena", no "Auswerten", no "Weiter"
it('unlocks it after "Eingabe übernehmen"')
```

- [ ] **Step 4: Implement** `useOpenRefereedMatch` in the four overview screens, plus `RefereeBar` and the changes in `BullThrowScreen`. The screen reloads the match on `match_state` and `referee_update`; the server sends `match_state` on every (re)connect, so missed events are caught up. The referee's name comes from `playerMap`. Run the tests. Expected: PASS. Commit `feat: open refereed matches on the laptop`.

- [ ] **Step 5: Write the failing tests for `ScoreEntryScreen`.** Deliver events through the third argument of the mocked `useWebSocket`; move the existing `lastEvent` tests to the same helper `emit(event)`.

```ts
it('shows the darts of the phone')             // darts_pending T20 of 301: T20 and "(241)", checkout updated
it('announces a visit of the phone once')      // source "phone", total 60: playScore(60) once
it('announces bust and win of the phone')      // playBust; playWin on leg_finished
it('shows all popups of a phone visit')        // two special_events with tournament_count
it('does not repeat its own visit')            // recordVisit plus score_update source "laptop": playScore once
it('shows the leg end and closes it with the phone')  // leg_finished; then darts_pending []: closed, playGameOn
it('reopens the match after a correction')     // match finished, visit_undone: overlay gone
it('replaces the entry with the referee')      // referee_name "Lena": no "DEL", no undo button
it('returns to the entry after taking over')   // "Eingabe übernehmen": endRefereeRole(1), "DEL" visible
it('clears half-entered darts when the referee changes')  // remaining score without the pending part
it('returns to the overview after "Fertig"')   // finished, referee_update null, released_by "phone": Standings
it('stays on the result after taking over')    // the same with released_by "laptop"
```

- [ ] **Step 6: Implement.** Move the WebSocket handling from the `lastEvent` effect to `onEvent`.
  - Sound, popups and leg overlay run for `score_update` only with `source === 'phone'`; local entry keeps using the REST response.
  - Refresh state and history on `match_state`, `score_update`, `visit_undone`, `referee_update` and `checkout_update`; only the newest answer counts. `matchFinished` and `winnerId` follow the loaded status, so that a reopened match shows no overlay.
  - `darts_pending` fills the same pending total and count as local entry. Show the labels in the entry area below `RefereeBar`. Reset them on `score_update`, `visit_undone` and `referee_update`.
  - In the overlays, "Letzten Wurf korrigieren" and "Leg n starten" are hidden while there is a referee; "Nächstes Match" stays.

- [ ] **Step 7: Run** `npx vitest run src/__tests__/ScoreEntryScreen.test.tsx`, expected PASS, then both full checks. Commit `feat: follow the phone referee on the laptop`.

- [ ] **Step 8: Update the docs.**
  - `CLAUDE.md`, Match Mechanics: "A referee enters the match on the phone or on the main screen; players never enter their own match (exception: Joachim)". Add who may be referee.
  - `ROADMAP.md`: same decision in the row "Score entry"; the goal no longer assumes a touch PC.
  - `DEPLOYMENT.md`, Phone Access: set a long display timeout on the referee's phone; click once on the laptop page after a reload, otherwise the browser blocks the sound.
  - Commit `docs: describe the phone referee`.

- [ ] **Step 9: Check by hand** with two windows (laptop and phone): singles match started from the standings page, doubles match, KO match with walk-on, final with two legs, correction after the match, Joachim taking over, "Eingabe übernehmen" in the middle of a visit, laptop reload in the middle of a match. Each announcement and popup appears exactly once.

- [ ] **Step 10: Stop** for the user's approval and explain how to test with a real phone.
