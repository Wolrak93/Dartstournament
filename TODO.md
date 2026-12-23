# TODO — Cycle 5: Personalised Checkout Profiles

Players describe their accuracy on the phone and get personal checkout suggestions
on the main screen.
All tasks implemented in separate feature branches from `development`.
A task is only done when: code works, tests pass, user has approved, branch merged.

Design spec: `docs/superpowers/specs/2026-12-23-cycle5-checkout-profiles-design.md`
Implementation plan: `docs/superpowers/plans/2026-12-23-cycle5-checkout-profiles.md`

---

## Task 35 — Checkout Solver

**Branch:** `feature/checkout-solver`

- [x] NumPy as a new backend dependency
- [x] Dartboard geometry and probability of every score per target
- [x] Solver for the fewest visits per leg, double-out and single-out
- [x] Tests: geometry, reference routes, comparison with a simple solver

---

## Task 36 — Throw Profile API

**Branch:** `feature/throw-profile-api`

- [x] New table `throw_profiles`
- [x] `GET` / `PUT` / `DELETE /mobile/throw-profile`, not for spectators
- [x] Match state: personal suggestion and plan for the rest of the visit
- [x] WebSocket event `checkout_update` for running matches
- [x] Standard suggestions without a profile or if the calculation fails
- [x] Tests: life cycle, error cases, doubles, Lightning Round, live update

---

## Task 37 — Throw Profile on the Phone

**Branch:** `feature/throw-profile-page`

- [x] Dartboard with 100 simulated throws and enlarged tap zones
- [x] Tabs for normal and strong fields, each with its own slider
- [x] Mark singles, doubles, triples and the bull as strong fields
- [x] Save, and go back to the standard suggestions
- [x] Tests: sliders, marking, saving, failure case, hidden for spectators

---

## Task 38 — Personal Checkouts on the Main Screen

**Branch:** `feature/personal-checkouts`

- [x] Personal plan after every entered dart
- [x] Live update keeps darts that are already entered
- [x] Tests: plan after each dart, missing entry, live update

---

## Fix — Accuracy of the Hit Rates

**Branch:** `feature/checkout-accuracy`

Found by the simulation at the end of the cycle.

- [x] Spread the sample points evenly, also around the bullseye
- [x] Points exactly on the border between 5 and 20 no longer stop the calculation
- [x] Tests: stricter tolerance, border case

---

## End of Cycle 5

- [x] Full test pass on `development`
- [x] Complete tournament with different profiles on isolated test servers
- [x] Tick off Cycle 5 in `ROADMAP.md`, write `lessons_learned/cycle_5.md`
- [x] Merge into `master`, tag `v5.0`, push

---

## Notes for All Feature Branches

- Branches created from `development`
- Backend: `uv run python -m pytest tests/ -q` must pass (run from `backend/`)
- Frontend: `npm run test:run` must pass; `npm run lint` no errors (run from `frontend/`)
- Present work to user for review before merging into `development`
- Push `development` to remote after each merge: `git push origin development`
