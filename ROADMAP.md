# Project Roadmap — Backsberger Open (Darts Tournament)

## Goal

A clean, reusable darts tournament application for the annual Backsberger Open.
The main screen runs in a browser on a Windows PC, with or without a touchscreen.
A referee enters the matches on the phone or on the main screen.
Players and guests access a responsive web interface on their phones.
Designed to work year after year with varying player counts (9–13).

---

## Development Cycles

### Cycle 1 — Foundation & Tournament Engine ✓ COMPLETE

Backend logic only — no UI. 307 tests passing. Merged to development.

- [x] Project scaffolding (backend + frontend directories, pyproject.toml, package.json)
- [x] Data models: Player, Tournament, Match, Score, SpecialEvent, BonusPoints
- [x] Vorrunde logic
  - Swiss system implementation (dynamic pairing after each round)
  - Fixed draw implementation (all pairings set at tournament start)
  - Singles mode (n = 9, 11, 13): 3–4 matches per player
  - Doubles mode (n = 10, 12): 6 matches per player, rotating partners
  - Points: Win/Loss + 3-Dart-Average × (1/100)
- [x] KO bracket logic
  - Qualification: top 6 by regular points + top 2 bonus points among remaining
  - Quarter-finals → Semi-finals → 3rd-place match → Final (2 legs)
  - Single-Out fallback after 25 visits
- [x] Lightning Round (Nebenrunde) logic
  - Parallel to KO rounds, one match per KO round where possible
  - 301, Single-Out
- [x] Match flow engine
  - Bull throw to determine starting player
  - Score validation (bust detection, valid doubles for Double-Out)
  - Checkout suggestion calculator
  - Single-Out fallback trigger
- [x] Handicap calculator
  - Threshold: ≥ 3 championship difference → +100 points; +40 per additional
  - Doubles: divide total handicap by 4 (4 pairwise comparisons)
- [x] Special events detection engine (all 18 events from CLAUDE.md)
- [x] Bonus points aggregation per player

### Cycle 2 — Main Screen UI (Touch)

Referee-operated touch interface.

- [x] React + Vite + TypeScript project setup (ESLint, Prettier)
- [x] WebSocket connection to backend (real-time state updates)
- [x] Bull throw screen (referee enters Bull distance for each player)
- [x] Score entry screen
  - Large touch numpad
  - Current score, remaining, visit counter
  - Checkout suggestion panel
  - Single-Out warning display
- [x] Special event popup (animated counter overlay on score entry)
- [x] Audio: score announcement via MP3 playback
- [x] Walk-on screen: player photo + walk-on music (KO/Lightning rounds only)
- [x] Tournament overview screens
  - Vorrunde: standings table (regular points + bonus points)
  - KO bracket view
  - Lightning Round bracket view
  - Next matches queue

### Cycle 3 — Mobile Web Interface

Phone-accessible view for players and spectators.

- [x] Responsive layout (mobile-first)
- [x] Live fixtures (upcoming matches)
- [x] Vorrunde standings table
- [x] KO bracket view
- [x] Lightning Round results
- [x] Statistics page (total + per player: all special event counts, averages)
- [x] Simple login (name selection + 4-digit PIN; no sensitive data)
- [x] Player profile page (photo, stats, current standing)

### Cycle 4 — Betting System (¥$)

- [x] ¥$ accounts (players + spectators, 1000 ¥$ starting budget)
- [x] Spectator self-registration (name + PIN on the login page)
- [x] Bet placement UI (mobile only; the main screen shows pots, odds and leaderboard)
  - One bet per match; changeable until betting closes
    (KO/Lightning: start of the walk-on music; Vorrunde: bull throw)
  - Cannot bet on own matches
  - Shows total pot size only (split hidden until close)
- [x] System auto-bet per match (free bet of the match players on themselves)
  - Vorrunde/Lightning: 10 ¥$ per player involved
  - KO: 50 ¥$ per player involved
  - Doubles: 10 ¥$ × 4 players = 40 ¥$ per match
- [x] Blind pari-mutuel payout calculation
- [x] Bet history per user
- [x] ¥$ leaderboard
- [x] Certificate generation for Top 3 ¥$ earners (PDF or printable HTML)

### Cycle 5 — Personalised Checkout Profiles

Each player describes the own accuracy on the phone. The main screen then suggests the checkout route that finishes the leg in the fewest visits on average for exactly this player. Profiles can be changed at any time, also during a match.

Player profile parameters:
- Normal standard deviation (general aiming accuracy)
- Standard deviation on strong fields (tighter spread when aiming at a preferred field)
- List of strong fields (the fields where the reduced deviation applies)

Tasks:
- [x] Checkout solver: hit probabilities per target and the best target for every score, for double-out and single-out
- [x] Throw profile API: store the profile, personal suggestions in the match state, live update
- [x] Profile UI: slider with simulated throws on a dartboard on the mobile profile page
- [x] Main screen: personal checkout plan, recalculated after every dart
- [x] Fallback: the standard tables if a player has no profile

### Cycle 6 — Polish, Testing & Hardening

- [x] Development setup: frontend tests on Node.js 25+, ignore `user_input/`, document the dev dependencies
- [x] Distinguish both players named Jens: rename "Jens" to "Jens W", add "Jens T"
- [x] Phone access: correct the firewall instructions, add hints for the tournament day
- [x] Phone referee: the role in the backend (first volunteer, Joachim can always take over, no guests)
- [x] Phone referee: bull throw and score entry on the phone
- [x] Phone referee: the laptop follows the phone (display, sounds, popups)
- [x] Rumble: rules (replaces the third-place match; hurdle, finish mode, eliminations)
- [x] Rumble: storage and API
- [x] Rumble: main screen, created together with the final
- [x] Rumble: phone (referee, live status, profile)
- [x] Rumble: bets (everybody may bet on every participant)
- [x] Full test suite (pytest for backend, Vitest for frontend): close the gaps found by a coverage run — checkout tables, wrong requests to the API, broadcasts with a lost phone, home and Lightning screen, bull throw in doubles, API client, reconnect
- [x] Main screen keeps the tournament after a reload; link to the home page in the navigation bar
- [x] End-to-end tournament simulation for each player count (9–13) and both modes: through the API from the draw to the last payout, checked against independently calculated results; fix what it finds
- [x] Swiss with 10 players: exactly 6 matches per player (7 full rounds and an 8th with one match for the four who miss one), never the same partner twice
- [x] Ask before the KO phase is started while Swiss rounds are missing
- [x] Edge cases through the API: all bets on one side (winning and losing), extreme handicaps in singles and doubles, bust in the last Double-Out visit (Vorrunde, KO, doubles, Rumble)
- [x] WebSocket reconnect handling (phone goes to sleep, refreshes page)
- [x] Kack-Rest only when the score changes to 2 or 3: again for 3→2, not for staying on 2 or 3, not for 3→1
- [x] Performance check (latency, touch responsiveness)
- [x] Admin PIN for the start page, "Neues Turnier" and the player management: set on the first visit, checked by the backend as well, unlocked for 24 hours
- [x] Dark start page and player management: create and edit players by hand (name, nickname, titles, fun fact, best performance, photo, music, PIN)
- [x] Tournament names: optional name in "Neues Turnier", rename at any time on the start page; without a name the date is shown
- [x] Start page: show the creation time of a tournament in local time instead of UTC
- [x] Bull throw: "Reset" for a wrong selection instead of "Unentschieden" (main screen and phone); a tie is thrown again before the entry
- [x] Phones show the tournament that was last opened on the main screen ("Fortsetzen", new or cloned) instead of the newest one, and switch without a reload
- [x] "Game on" sound without delay: create the audio elements only when they are played instead of all 183 when a match is opened
- [x] Standard checkout suggestions in the style of the personal ones: all darts of the visit and the rest ("T20 T20 T19 → Rest 40") instead of "No Finish (T20)", for Double-Out and Single-Out
- [x] Bull throw with a phone referee: different marks for the best player and the best opponent on the phone; the selection appears live on the main screen, which opens with the first tap; in doubles the result also names the second thrower
- [x] Phone referee: volunteering is only possible once the main screen has opened the bull throw of the match (in KO and Lightning after the walk-on) or the Rumble; also for Joachim
- [x] Phone: an expired login leads to the login page automatically instead of "Spiele konnten nicht geladen werden" (on every page and also for the referee)
- [x] Main screen in a match: use the whole screen (larger scores, live score, checkout and names, with a phone referee and with the entry on the main screen) and a popup when Single-Out begins (Lightning Round: right at the start)
- [x] Winner song: when a KO match (quarter-final, semi-final, final) or the Rumble is won, the main screen plays the music of the winner after the "gewonnen" sound, until the screen is left or the last visit is corrected; not after a single leg of the final, not in the Vorrunde or the Lightning Round
- [x] Rumble display and pot: system bet of 10 ¥$ instead of 50 ¥$ per participant; in setup mode the points still needed in this visit ("noch min 13"); in finish mode the own rest instead of the hurdle as the big number; "Rest 8 von 28" once a finish has begun; "SAFE (33)" with the last checkout; players who would be out are marked in red while the current player can still finish in this visit
- [x] KO bracket: once the final and the Rumble are finished, a podium to the right of the bracket with photo and name of the tournament winner, the runner-up and the Rumble winner (older tournaments: third place)
- [x] Optional Lightning Round: choose with or without it in "Neues Turnier" (existing tournaments keep it, copies take it over); without it, no Lightning matches are created and every hint at the Nebenrunde disappears (navigation bar, start button of the KO phase, bracket tabs, home tile and profile on the phone)
- [x] Walk-on: show the odds bar from the start, so that nothing moves when the music begins; until betting closes it says "Quote ???" and "Letzte Chance zu wetten!"; player photos are always shown completely
- [x] Lessons-learned session

### Cycle 7 (Optional) — Camera-Based Dart Detection

Three USB cameras on the light ring (at the 3, 9 and 4) recognise where the darts land. Each camera sees a dart as a line; the point where the lines meet on the board is the hit. The camera only suggests the darts: the referee corrects and confirms them, and enters bounces and Robin Hoods by hand. It also works in the quickmatch. Without cameras, everything works as before. Runs offline on the laptop.

A test with 27 phone photos of 9 darts found 8 of them; the ninth was hidden behind another dart for two of the three cameras.

- [x] Live test without the app (throwaway script): three cameras on the ring, 100 darts of different players. Result on 2026-12-31: 94 of the first 100 correct, the goal was 95. All wrong darts were marked as unsure, so Joachim decided to build it in anyway
- [x] Camera page behind the admin PIN: choose, align and calibrate the three cameras, switch them on and off; the detection runs as a separate program in the background, and swapped or moved cameras are noticed at every start
- [x] Entry: darts are assigned to the visits, and those of the next player wait until the visit is confirmed; the camera fills in the darts on the phone, the main screen (matches and Rumble) and in the quickmatch; unsure darts are yellow and offer the neighbouring fields; the referee corrects and confirms
- [ ] Trial tournament with the cameras

Design: `docs/superpowers/specs/2026-12-31-camera-entry-design.md`, plan: `docs/superpowers/plans/2026-12-31-camera-entry.md`

Independent of the cameras:

- [x] Calculated standard checkouts: players without a throw profile get suggestions for a spread of 35 mm without strong fields; the old tables stay for the last visit in the Rumble and as a fallback if the calculation fails
- [x] Second checkout suggestion for everybody ("Jetzt: T20 T20 BE"): the route with the best chance to finish in this visit, calculated from the accuracy of the player; shown below the first one on the main screen and the referee phone, only if a finish is possible and the route is a different one. In the last visit of the Rumble it is the only suggestion and replaces the table
- [x] Quickmatch from the start page: two players, guests or a computer opponent with adjustable accuracy; starting points, legs, sets and the finish can be chosen; nothing is saved (see docs/superpowers/specs/2026-12-28-quickmatch-design.md)
- [x] Versus screen of the quickmatch: between the setup and the match, also before a rematch; photos, names and a neon "VS" on a blue and a red half; about four seconds, a tap skips it, no sound
- [x] Quickmatch on the phone: everybody who is logged in, also the players and guests, can enter the darts of the running quickmatch, by hand or with the cameras; one phone at a time, and the main screen can take the entry back. The match still runs on the main screen, the backend only passes it on (see docs/superpowers/specs/2027-01-01-quickmatch-phone-design.md)

---

## Clarified Decisions

| Topic | Decision |
|---|---|
| Doubles mode | Only with 10 or 12 players |
| Vorrunde scoring | Win/Loss + 3-Dart-Average × (1/100) |
| Matches per player | 6 (doubles mode), 3–4 (singles mode) |
| Score entry | A referee on the phone (first volunteer; no guests, nobody in their own match), as soon as the main screen has opened the bull throw or the Rumble, or at the main screen. Joachim can always take over from then on |
| Betting odds | Blind pari-mutuel; total pot visible, split hidden until close |
| Betting currency | ¥$ (Backsberger Taler), 1000 ¥$ start |
| KO qualification | 6 via regular points, 2 via bonus points (no double-qualifying) |
| Rumble | Replaces the third-place match, always played; everybody except the finalists; the winner is the "Rumble-Sieger", not third |
| Handicap doubles | Sum of 4 pairwise comparisons, divided by 4 |
| Admin PIN | Protects the start page, "Neues Turnier" and the player management; the screens of a running tournament stay open |
| Tournament on the phones | The one last opened on the main screen, also if it is finished; if it is deleted, the one opened before |
| Championship titles | Never counted automatically; the titles for the handicap are maintained by hand |
| System auto-bet | 10 ¥$ (Vorrunde, Lightning), 50 ¥$ (KO) per player per match, 10 ¥$ per participant of the Rumble; not from player budget; the winning players receive its share of the pot |
| Bets on the Rumble | One bet per person on the winner, until "Rumble starten"; everybody may bet on every participant, also on themselves |
| Betting accounts | Fresh 1000 ¥$ per tournament; no loans when broke |
| Checkout profiles | Optimised for the fewest visits per leg; calculated in the backend, only the profile values are stored |

## Open Questions

None — all requirements clarified.
