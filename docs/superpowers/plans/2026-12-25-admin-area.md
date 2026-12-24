# Admin Area Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Protect the start page with an admin PIN, make it dark, and manage players there.

**Architecture:** A FastAPI dependency `require_admin` guards the write endpoints; a route
guard in React shows the PIN page. Player texts move from a frontend JSON file to the
`players` table. Uploads are raw request bodies, stored under new names in `user_input/`.

**Tech Stack:** FastAPI, SQLAlchemy, PyJWT, React, Vitest, pytest. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-25-admin-area-design.md`

## Global Constraints

- PIN `^[0-9]{4,8}$`; unlocked for 24 hours; 5 wrong entries lock for 60 seconds.
- Background `#0f0f1a`, independent of `prefers-color-scheme`.
- Photo 10 MB (JPEG, PNG, WebP), music 30 MB (MP3, M4A, WAV).
- UI and its error messages in German; code, comments and commits in English.
- Never write to `backend/darts.db` or to existing files in `user_input/` while testing.

## Review Focus

- The unlock expires while the form is open: PIN page instead of a silent failure (Task 2).
- An upload fails after the new player was stored: a second "Speichern" must not create a
  duplicate (Task 4).
- An iPhone photo in HEIC format: a readable refusal, not a broken image (Task 3).
- Editing a player without touching the PIN keeps the PIN (Task 3, 4).
- A restart after editing must not bring back the old texts (Task 3).

## Task 1: Admin PIN in the backend — branch `feature/admin-pin`

**Files:** create `app/models/admin_access.py`, `app/services/admin_pin.py`,
`app/routers/admin.py`, `scripts/reset_admin_pin.py`, `tests/test_admin.py`; modify
`app/models/__init__.py`, `app/main.py`, `app/routers/tournaments.py`,
`app/routers/players.py`, `tests/conftest.py`.

**Produces:** `require_admin` (dependency in `app/routers/admin.py`; 401 with code
`admin_required`); `GET /admin/status` → `{configured, unlocked}`; `POST /admin/setup {pin}`,
`POST /admin/login {pin}`, `PUT /admin/pin {current_pin, new_pin}` → `{token}`.

- [ ] Tests: setup only once (409); login; wrong PIN 401; 429 after 5 wrong entries, free
  again after 60 s; new PIN invalidates old tokens; expired and forged tokens refused;
  every guarded endpoint answers 401 without a token; `GET /players` stays open.
- [ ] See them fail, implement, see them pass, commit.

## Task 2: PIN page and guard in the frontend — branch `feature/admin-pin`

**Files:** create `src/admin/adminAuth.ts`, `src/admin/AdminGuard.tsx`,
`src/admin/AdminPinPage.tsx`, `src/admin/ChangePinDialog.tsx`, `src/admin/admin.css`,
tests; modify `src/api/client.ts`, `src/App.tsx`, `src/screens/HomeScreen.tsx`.

**Consumes:** the endpoints of Task 1.
**Produces:** `getAdminToken()`, `setAdminToken(token)`, `clearAdminToken()`,
`onAdminLock(listener)`; the wrapper class `admin-page` with the dark background.

- [ ] Tests: first visit sets the PIN (repeated entry must match); unlock; wrong PIN;
  "Sperren"; a 401 of a guarded request brings back the PIN page; change of the PIN;
  guarded requests carry the admin token, all others do not.
- [ ] See them fail, implement, see them pass, commit.

## Task 3: Player data and uploads in the backend — branch `feature/player-management`

**Files:** move `frontend/src/data/playerProfiles.json` to
`backend/app/data/player_profiles.json`; create `app/services/media.py`,
`tests/test_player_admin.py`; modify `app/models/player.py`, `app/database.py`, `seed.py`,
`app/schemas/player.py`, `app/repositories/player_repo.py`, `app/routers/players.py`,
`app/routers/mobile.py`, `app/schemas/mobile.py`, `app/main.py`.

**Produces:** `PlayerRead` plus `nickname`, `fun_fact`, `best_performance` (string or null)
and `has_pin`; `POST /players`, `PATCH /players/{id}` (only the sent fields);
`PUT /players/{id}/photo` and `/music` (raw body) → `PlayerRead`; `nickname` and `fun_fact`
in `GET /mobile/me`.

- [ ] Tests: partial update; unique names, also against spectators and other case; PIN never
  in a response; uploads by content, refused types and sizes; old file kept; migration fills
  the texts once.
- [ ] See them fail, implement, see them pass, commit.

## Task 4: Player page and dark design — branch `feature/player-management`

**Files:** create `src/screens/PlayersScreen.tsx`, `src/components/PlayerForm.tsx`, their CSS
and tests; modify `src/screens/HomeScreen.*`, `src/screens/SetupScreen.css`,
`src/screens/WalkOnScreen.tsx`, `src/mobile/screens/ProfilPage.tsx`, `src/api/*`, `src/App.tsx`.

**Consumes:** the endpoints of Task 3 and the guard of Task 2.

- [ ] Tests: list without spectators; edit; new player with photo; failed upload does not
  create a second player; empty PIN is not sent; walk-on and phone profile show the texts.
- [ ] See them fail, implement, see them pass, check in a browser, commit.
