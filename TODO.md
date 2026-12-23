# TODO — Cycle 4: Betting System (¥$)

Players and spectators bet Backsberger Taler on matches from their phones.
The main screen shows pots, odds, the leaderboard and printable certificates.
All tasks implemented in separate feature branches from `development`.
A task is only done when: code works, tests pass, user has approved, branch merged.

Design spec: `docs/superpowers/specs/2026-12-23-cycle4-betting-system-design.md`
Implementation plan: `docs/superpowers/plans/2026-12-23-cycle4-betting-system.md`

---

## Task 30 — Spectator Registration

**Branch:** `feature/spectator-registration`

- [ ] Backend: `players.is_spectator` with migration
- [ ] Backend: `POST /mobile/auth/register` (name + PIN, taken names are rejected)
- [ ] Mobile: "Als Zuschauer mitmachen" on the login page
- [ ] Main screen: spectators do not appear in the player selection
- [ ] Document the registration in `DEPLOYMENT.md`
- [ ] Tests: registration, taken name, invalid input, setup screen filter

---

## Task 31 — Betting Backend

**Branch:** `feature/betting-backend`

### Data model
- [ ] New `bets` table (person, side, whole ¥$); `betting_accounts` removed
- [ ] `matches.betting_closed`
- [ ] Migration replaces the old betting tables only if they are empty

### Money rules (`services/betting.py`)
- [ ] System stakes, pot, odds, payouts (sum is always exactly the pot)
- [ ] Balances and leaderboard derived from bets and results, nothing stored

### Endpoints
- [ ] `GET /mobile/betting`, `PUT` / `DELETE /mobile/bets/{match_id}`
- [ ] `GET /tournaments/{id}/betting`, `POST /matches/{id}/close-betting`
- [ ] Bull throw closes betting
- [ ] Split of the pot stays hidden until closing
- [ ] WebSocket event `betting_update`
- [ ] Deleting a tournament deletes its bets; cloning copies none

### Tests
- [ ] Payout examples, doubles, KO, rounding, undo, all error cases, migration

---

## Task 32 — Mobile Betting Page

**Branch:** `feature/mobile-betting`

- [ ] `/mobile/wetten` with balance and three tabs; home tile active
- [ ] Wetten: bet entry in the match card; running matches with odds and all bets
- [ ] Meine: open and settled bets, winnings from own matches
- [ ] Rangliste: ¥$ leaderboard, guests marked
- [ ] Live updates keep a half-entered bet; hint if betting closes meanwhile
- [ ] Tests: place, change, withdraw, limits, own match, live updates, tabs

---

## Task 33 — Main Screen: Pots, Odds Bar and ¥$ Tab

**Branch:** `feature/main-screen-betting`

- [ ] Next matches: pot size and number of bets
- [ ] Walk-on: music of player 1 closes betting; odds bar at the bottom
- [ ] Bull throw: odds bar with the result (Vorrunde)
- [ ] New tab "¥$" with the leaderboard
- [ ] Betting errors never block the referee
- [ ] Tests: pots, closing, odds bar, failure case

---

## Task 34 — Certificates

**Branch:** `feature/betting-certificates`

- [ ] Print view (A4 landscape) for ranks 1–3, also when ranks are shared
- [ ] Button "Zertifikate drucken" after the tournament
- [ ] Tests: top 3, shared rank, running tournament

---

## End of Cycle 4

- [ ] Full test pass on `development`
- [ ] Complete tournament with bets on isolated test servers
- [ ] Tick off Cycle 4 in `ROADMAP.md`, write `lessons_learned/cycle_4.md`
- [ ] Merge into `master`, tag `v4.0`, push

---

## Notes for All Feature Branches

- Branches created from `development`
- Backend: `uv run python -m pytest tests/ -q` must pass (run from `backend/`)
- Frontend: `npm run test:run` must pass; `npm run lint` no errors (run from `frontend/`)
- Present work to user for review before merging into `development`
- Push `development` to remote after each merge: `git push origin development`
