# TODO — Cycle 3: Mobile Web Interface

Phone-accessible view for players and spectators (local + remote via Cloudflare Tunnel).
Backend tasks first (Tasks 21–23), then frontend foundation (Task 24), then screens (Tasks 25–31).
All tasks implemented in separate feature branches from `development`.
A task is only done when: code works, tests pass, user has approved, branch merged.

Design spec: `docs/superpowers/specs/2026-06-07-cycle3-mobile-web-interface-design.md`
Implementation plan: `docs/superpowers/plans/2026-06-07-cycle3-mobile-web-interface.md`

---

## Task 21 — Backend: Auth & Mobile Endpoints Foundation

**Branch:** `feature/mobile-backend-auth`

### Player Model
- [x] Add `pin: str | None` column to `backend/app/models/player.py`
- [x] Add migration in `backend/app/database.py` (`ALTER TABLE players ADD COLUMN pin`)

### JWT Utility
- [x] Add `PyJWT` to `backend/pyproject.toml` via `uv add PyJWT`
- [x] Create `backend/app/auth.py`:
      - `create_mobile_token(player_id, name) → str`
      - `verify_mobile_token(token) → dict | None`

### Mobile Schemas
- [x] Create `backend/app/schemas/mobile.py` with all mobile Pydantic models:
      `MobileLoginRequest/Response`, `MobileLiveMatch`, `MobileUpcomingMatch`,
      `MobileCompletedMatch`, `MobileMatchesResponse`, `MobileStandingEntry`,
      `MobileStandingsResponse`, `MobileBracketMatch/Round/Response`,
      `MobileNebenrundeMatch`, `MobilePlayerStats`, `MobileStatsResponse`,
      `MobileProfileResponse`

### Mobile Router
- [x] Create `backend/app/routers/mobile.py` with:
      - `_get_active_tournament(db)` helper
      - `_get_current_player(credentials, db)` auth dependency (HTTPBearer + JWT)
      - `POST /mobile/auth/login` → verifies player_id + PIN, returns JWT

### Registration & CORS
- [x] Register `mobile.router` in `backend/app/main.py`
- [x] Update CORS `allow_origins` from localhost-only to `["*"]` (required for Cloudflare Tunnel)

### Tests (`backend/tests/test_mobile.py`)
- [x] JWT: `create_mobile_token` + `verify_mobile_token` round-trip
- [x] JWT: invalid token returns `None`
- [x] Login: valid credentials return token
- [x] Login: wrong PIN returns 401

---

## Task 22 — Backend: Mobile Data Endpoints

**Branch:** `feature/mobile-backend-endpoints`

### Endpoints (all in `backend/app/routers/mobile.py`)
- [x] `GET /mobile/matches` → `MobileMatchesResponse` (live / upcoming / completed)
- [x] `GET /mobile/standings` → `MobileStandingsResponse` (ranked table, KO-qualification flag)
- [x] `GET /mobile/bracket` → `MobileBracketResponse` (KO rounds + Nebenrunde matches)
- [x] `GET /mobile/stats` → `MobileStatsResponse` (per-player stats + event totals)
- [x] `GET /mobile/me` → `MobileProfileResponse` (logged-in player, rank, stats)

### Tests (`backend/tests/test_mobile.py`)
- [x] Each endpoint: no active tournament → returns empty/null response with 200
- [x] `GET /mobile/me`: returns correct player name and player_id from token

---

## Task 23 — Backend: PIN Seed Script

**Branch:** `feature/mobile-pin-setup`

### Script
- [x] Create `backend/scripts/set_pins.py`:
      Reads a dict of `{player_name: "XXXX"}` and sets `player.pin` for each.
      Run via `uv run python scripts/set_pins.py` before tournament start.
- [x] Document usage in script's docstring and in `README.md` (or a new `DEPLOYMENT.md`)
- [x] Add `.superpowers/` to root `.gitignore`

---

## Task 24 — Frontend: Mobile Foundation (Auth Utils, Layout, Routing)

**Branch:** `feature/mobile-frontend-foundation`

### Auth Utilities (`frontend/src/mobile/mobileAuth.ts`)
- [x] `getToken()`, `setToken(token, playerId?)`, `clearToken()`, `isLoggedIn()`, `getStoredPlayerId()`

### API Client Additions
- [x] Add `apiGetAuth` private helper to `frontend/src/api/client.ts` (`apiPostAuth` dropped: unused)
- [x] Add mobile TypeScript types to `frontend/src/api/types.ts`
- [x] Add mobile API functions to `frontend/src/api/client.ts`:
      `mobileLogin`, `getMobileMatches`, `getMobileStandings`,
      `getMobileBracket`, `getMobileStats`, `getMobileMe`

### Layout & Guard
- [x] Create `frontend/src/mobile/MobileLayout.tsx` (header + `<Outlet />`)
- [x] Create `frontend/src/mobile/MobileGuard.tsx` (redirect to `/mobile/login` if not logged in)

### Routing (`frontend/src/App.tsx`)
- [x] Add `/mobile/*` route tree:
      `/mobile/login`, `/mobile` (home), `/mobile/spiele`, `/mobile/vorrunde`,
      `/mobile/bracket`, `/mobile/statistiken`, `/mobile/profil`
- [x] Create stub components for all 7 screens (unblock TypeScript compilation)

### Tests
- [x] `mobileAuth.ts`: token round-trip, `isLoggedIn`, `clearToken`
- [x] `MobileGuard`: redirects when no token; renders children when token present

---

## Task 25 — Frontend: LoginScreen

**Branch:** `feature/mobile-login`

### Screen (`/mobile/login`)
- [x] Name dropdown populated from `GET /players`
- [x] 4-digit PIN input (numeric, max 4 chars)
- [x] Submit → `mobileLogin(playerId, pin)` → store token → navigate to `/mobile`
- [x] Error message on wrong PIN

### Tests
- [x] Renders dropdown and submit button
- [x] Wrong PIN → error message shown

---

## Task 25a — Frontend: API Proxy for Phone Access

**Branch:** `feature/mobile-api-proxy`

Phones must reach the app through a single address (LAN or Cloudflare Tunnel).

- [x] Vite proxy: forward `/api/*` (HTTP + WebSocket) to the backend, stripping the prefix
      (prefix needed because `/mobile/bracket` is both a page and an API path)
- [x] `client.ts`: default to same-origin `/api`; `VITE_API_URL` still overrides
- [x] Allow the Cloudflare quick-tunnel hostname in the Vite dev server
- [x] Update `DEPLOYMENT.md` (LAN + tunnel instructions)
- [x] Tests: API and WebSocket base URLs

---

## Task 25b — Frontend: Fix TypeScript Errors

**Branch:** `feature/fix-typescript-errors`

- [x] `BracketScreen.tsx`: correct `Array.from` typing (8 errors)
- [x] Test fixtures: match the current `Tournament` / `StandingEntry` types (4 errors)
- [x] `vite.config.ts`: accept the Vitest `test` section (1 error)
- [x] `npm run build` succeeds

---

## Task 26 — Frontend: HomeScreen (6 Tiles)

**Branch:** `feature/mobile-home`

### Screen (`/mobile`)
- [x] 2×3 grid of tiles: Spiele, Vorrunde, KO-Bracket, Statistiken, Profil, Wetten
- [x] Spiele tile: fetches `/mobile/matches` on mount, shows live match count as subtext
- [x] Wetten tile: disabled (gray, dashed border, "Coming soon")
- [x] All active tiles navigate to their respective route on tap
- [x] Shared look: dark theme for all `/mobile` screens, single title on login, "Home" link on subpages

### Tests
- [x] All 6 tiles rendered
- [x] Wetten tile is not a navigation element

---

## Task 27 — Frontend: SpielePage

**Branch:** `feature/mobile-spiele`

### Screen (`/mobile/spiele`)
- [x] Fetch `/mobile/matches` on mount
- [x] If live match: subscribe `useWebSocket('match', liveMatchId)` for real-time score
- [x] Display: live match (player names + remaining via WebSocket), upcoming queue, completed results

### Backend (gaps found during implementation)
- [x] `GET /mobile/*`: use the newest unfinished tournament (old ones never reach `finished`)
- [x] `GET /mobile/matches`: include doubles partners
- [x] WebSocket `matches_update` on the tournament channel when a match starts or is reopened

### Tests
- [x] Shows live match player names
- [x] Shows upcoming and completed matches

---

## Task 28 — Frontend: VorrundeSeite & BracketPage

**Branch:** `feature/mobile-bracket-screens`

### VorrundeSeite (`/mobile/vorrunde`)
- [x] Standings table: Rank, Name, W/L, Avg, Punkte, Bonus
- [x] KO-qualifizierte Zeilen (top 6) grün hervorgehoben
- [x] Refresh on WebSocket `standings_update` event

### BracketPage (`/mobile/bracket`)
- [x] Two tabs: "KO" and "Nebenrunde"
- [x] KO tab: rounds (Viertelfinale → Halbfinale → Finale) with match results
- [x] Nebenrunde tab: list of lightning matches with results
- [x] Refresh on WebSocket `bracket_update` event

### Shared & backend (gaps found during implementation)
- [x] `TournamentData` component: loading, error, "no tournament" and live refresh for all data pages
- [x] `GET /mobile/standings`: same calculation as the main screen (ranking incl. average, Vorrunde matches only)
- [x] `GET /mobile/bracket`: final and third-place match no longer swapped; open slots for later rounds

### Tests
- [x] Vorrunde: renders player names; KO-qualified rows present
- [x] BracketPage: KO tab shows Viertelfinale; tab switch shows Nebenrunde

---

## Task 28a — KO & Lightning Round Progression

**Branch:** `feature/ko-progression`

Gap from Cycle 1/2: only the quarter-finals and the first Lightning Round are ever created.

- [x] Backend: `POST /tournaments/{id}/ko/next-round` creates semi-finals, then final + third-place match
      (only when all KO matches of the current round are finished)
- [x] Backend: every eliminated player gets a Lightning match in each KO round
      (avoid rematches; with an odd count, whoever played most sits out)
- [x] Backend: Swiss mode also creates the first Lightning Round at the KO start
- [x] Backend: block undo of a KO match once the next KO round exists
- [x] Main screen: button "Halbfinale starten" / "Finale & Spiel um Platz 3 starten" on the bracket screen
- [x] Tests: full KO run via API for 9-13 players; button visibility

---

## Task 28b — Final with Legs (Best of 3)

**Branch:** `feature/final-legs`

Decision: the final is won with 2 legs; at 1:1 a third leg (501) decides.

- [x] Backend: legs in match, visits, state and undo
- [x] Main screen: show leg score, start the next leg
- [x] Mobile: show the leg score in the live match and the bracket
- [x] Mark the tournament as finished after final and third-place match; phones keep showing it
- [x] Tests: 2:0, 2:1, undo across a leg boundary

---

## Task 29 — Frontend: StatisticsPage & ProfilPage

**Branch:** `feature/mobile-stats-profil`

### StatisticsPage (`/mobile/statistiken`)
- [x] Player dropdown: "Alle Spieler" default, individual players selectable
- [x] Top Averages: horizontal bar chart (relative to highest avg)
- [x] Besondere Ereignisse tiles: 180er, Bulls Eye, Tripel 20, Bounce (totals or per-player)
- [x] Refresh on WebSocket `standings_update` event

### ProfilPage (`/mobile/profil`)
- [x] Photo (served via `/static/`), name, nickname, fun fact (from `playerProfiles.json`)
- [x] Aktueller Stand card (rank + points; from the KO phase on: how far the player has come)
- [x] Spielstärke-Profil section: disabled, "Coming soon (Cycle 6)"
- [x] Stats grid: W/L, Avg, Bonus-Pkt
- [x] Logout button (`clearToken()` → `/mobile/login`)

### HomeScreen footer (`/mobile`)
- [x] Show "Eingeloggt als <Name>" (part of the approved mockup)

### Backend
- [x] `GET /mobile/me`: rank must match the standings table (currently ignores the average)
- [x] `GET /mobile/me`: count doubles wins of the partner (`winner_id` holds only one player)

### Tests
- [x] StatisticsPage: renders player names and event count tiles
- [x] ProfilPage: shows name and rank; "Coming soon" section present

---

## Notes for All Feature Branches

- Branches created from `development`
- Backend: `uv run python -m pytest tests/ -q` must pass (run from `backend/`)
- Frontend: `npm run test:run` must pass; `npm run lint` no errors (run from `frontend/`)
- Present work to user for review before merging into `development`
- Push `development` to remote after each merge: `git push origin development`
