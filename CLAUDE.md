# CLAUDE.md — Local Project Config: DartsTournament (Backsberger Open)

## PROJECT CONTEXT

PROJECT_TYPE:      private
GITHUB_ACCOUNT:    Wolrak93 (SSH alias: github-privat)
REMOTE:            git@github-privat:Wolrak93/Dartstournament.git
LANGUAGE:          Python (backend), TypeScript (frontend)
FRAMEWORK:         FastAPI + WebSockets (backend), React + Vite (frontend)
PACKAGE_MANAGER:   uv (Python), npm (frontend)
TEST_FRAMEWORK:    pytest (backend), Vitest (frontend)
STYLE_GUIDE:       PEP8 (backend), Airbnb (frontend)
LINTER/FORMATTER:  ruff (backend), ESLint + Prettier (frontend)
DATABASE:          SQLite (via SQLAlchemy)

## PROJECT SUMMARY

Family darts tournament app ("Backsberger Open") for 9–13 players.
Main screen runs in a browser on a Windows PC (a touchscreen is optional).
Players/guests access a mobile web interface on their phones.
The start page, "Neues Turnier", "Spieler verwalten", "Kameras" and the setup of a quickmatch
need the admin PIN; the screens of a running tournament or quickmatch do not. All player data is edited by hand in "Spieler verwalten";
titles are never counted automatically.

## WORKING RULES

- Play a complete trial tournament (main screen and phone) early in every cycle
- Large new features get a cycle of their own
- Develop in a separate git worktree: the running dev servers reload every change and
  migrate the real database (backend/darts.db)

## TOURNAMENT STRUCTURE

### Vorrunde (Preliminary Round)
- Two modes: Swiss system OR fixed draw (offer both, choose per player count)
- Doubles mode only when player count is exactly 10 or 12; singles otherwise
- Doubles: rotating partners (new partner each match)
- Target matches per player: 6 in doubles mode, 3–4 in singles mode
- Swiss with 10 players: 8 rounds; two sit out in rounds 1–7, the four who are one
  match short play the only match of round 8
- 301 points, Double-Out; Single-Out after 15 visits
- Bonus points from special events count only in Vorrunde
- Scoring: Win/Loss points + 3-Dart-Average × (1/100)
  (example: Average of 100 = 1 extra point, equivalent to one win)

### KO-Turnier
- Quarter-finals, Semi-finals, Rumble, Final
- 501 points, Double-Out; Single-Out after 25 visits
- Final: 2 legs
- Walk-on music + player photo for each match
- The music of the winner is played after the match (not after a single leg)
- Qualifikation: 6 spots via regular points, 2 spots via bonus points
  (top 6 by regular points qualify first, then 2 best bonus-point scores
  among remaining players; no player can qualify via both channels)

### Nebenrunde (Lightning Round)
- Optional: chosen in "Neues Turnier" (default: with). Without it, eliminated players
  have no matches until the Rumble, and no screen mentions the Nebenrunde
- Anyone eliminated after Vorrunde or in KO goes here
- Each KO round should produce a parallel Lightning Round match if possible,
  except the final: these players are in the Rumble
- 301 points, Single-Out

### Rumble
- Replaces the third-place match; always played, listed before the final
- Everybody except the two finalists plays on one board, in a random order
- Setup mode: score more than the hurdle (highest number in finish mode, else 26)
  to enter finish mode with this score as the own number
- Finish mode: three visits to take the own number to 0, Double-Out; otherwise
  back to setup mode
- A checkout makes the player safe until their next visit and eliminates the first
  group that is not empty: all unsafe players in setup mode; the lowest number in
  finish mode; the safe player with the lowest last checkout
- The last player is the "Rumble-Sieger"; there is no third place; the music of the
  winner is played
- No handicap, bull throw or walk-on; does not count towards averages, wins or losses
- Older tournaments keep their third-place match

## QUICKMATCH

- Quick game outside of tournaments, started from the start page and entered on the main screen
  or on a phone
- Two sides: players, guests or one computer opponent with adjustable accuracy (3-dart
  average of about 10 to 100)
- Starting points 101 to 1001, no handicap; legs and sets are "first to"
- Double-Out, Single-Out or Single-Out after x visits per player and leg
- The first throw is chosen or drawn and alternates with every leg, also across sets
- A versus screen (photos, names, neon "VS"; about 4 seconds, a tap skips it) before the
  match and before a rematch
- No walk-on, winner song, special events or bets
- Runs in the browser (localStorage); the backend only calculates checkout suggestions and
  the throws of the computer, and passes on the darts of the cameras and the phones. Nothing is
  saved in the database
- Phone: the page "Spiele" shows the quickmatch, also without a tournament. Everybody who is
  logged in, also the players and guests, can take over the entry; one phone at a time. It can
  enter, correct, start the next leg and the rematch, and keeps the entry for the rematch. A new
  match starts on the main screen
- The main screen stays in charge: it checks and carries out the actions of the phone, makes the
  announcements and can take the entry back at any time. It has to stay open; without the
  backend, it has the entry itself

## MATCH MECHANICS

- Bull throw to determine who goes first
- A referee enters the match on the phone or, without a phone referee, on the main screen
- Phone referee: the first tournament player who volunteers gets the role; guests and
  the players of the match cannot take it. Joachim can take over any match at any time,
  even his own
- Volunteering (also for Joachim) is only possible once the main screen has opened the
  bull throw of the match (KO/Lightning: after the walk-on) or the Rumble
- The main screen follows the phone (display, sounds, popups) and can take over the entry
- A popup on the main screen announces Single-Out when it begins (Lightning Round: right at
  the start of the match; in the final once per leg)
- Checkout suggestions displayed at all times, calculated from the throw profile of the
  player (without one: 35 mm spread, no strong fields)
  - First: fewest visits per leg on average
  - Second ("Jetzt: ..."): best chance to finish in this visit; only if a finish is
    possible and the route differs. It is the only one in the last visit of the Rumble
- Scores announced via audio (MP3 files in user_input/sound/)
- Walk-on music + player photo only in KO/Lightning rounds

## CAMERA

- Three USB cameras on the light ring fill in the darts of matches, Rumble and quickmatch
  (not the bull throw). Switched off (default), the entry works by hand only
- Setup and switch: page "Kameras" (`/cameras`)
- The backend starts a separate program (`app/camera/worker.py`) that reads the cameras
- Every visit is confirmed by hand. An unsure dart is yellow with "?": a tap on it offers the
  detected field and up to three neighbours; the button says "Bestätigen (n unsicher)". With a
  phone referee, the main screen does not mark it
- A slot changed by hand is never overwritten, a deleted camera dart stays deleted, and a
  further dart waits for a free slot
- Visits: the darts between two empty boards belong to one visit. Darts of the next player wait
  until the current visit is confirmed; "Letzten Wurf korrigieren" brings them back (same
  leg). A new game or leg starts empty. The backend keeps the visits in memory only
- One board: the entry opened last gets the darts. Another device with an open entry shows
  "Kamera wird an einem anderen Gerät benutzt" and takes them over with "Hier benutzen"
- The entry shows the camera state, with "Board ist leer" if the board is not known to be empty
  or the detection got stuck. In the state "ready", or with camera darts in the slots, the
  button asks "Board wirklich leer?" first
- After a camera fault, or after a dart fell out of the board, the rest of the visit is entered
  by hand
- The entry pings the backend every 5 s to notice a dead connection. On reconnecting, it gets
  the darts of the outage, unless a dart typed meanwhile is still in a slot. Several visits
  confirmed during one outage get no camera darts (the quickmatch may skip numbers, because
  of the computer)
- Bounce, Robin Hood and unrecognised darts are entered by hand
- Not planned: automatic confirmation, detecting a throw out of turn
- Tests and app need no camera. `app.main` must not import `cv2` or anything that does
  (`app/camera/`)
- Check after changes of the detection: `uv run python scripts/replay_camera.py <folder>` in
  `backend/`. The recorded darts are in `prototypes/camera_live_test/data` in the worktree of
  `feature/camera-live-test`; they are not in git, never delete them

## HANDICAP SYSTEM

For each match: compare championship counts of both players (or teams).
- Difference < 3:  no handicap
- Difference = 3:  stronger player starts at 101 (100 extra points to play down for 301) or 601 for 501
- Each additional championship beyond 3: +40 more starting points
- In doubles (2v2): 4 pairwise comparisons; sum all differences, divide total handicap by 4

## SPECIAL EVENTS (besondere Ereignisse)

Special events trigger popups with counter animation.
Bonus points only apply in Vorrunde.

| Event          | Trigger                                                              | Value  |
|----------------|----------------------------------------------------------------------|--------|
| 26 geworfen    | Score exactly 26 in one visit                                        | +26    |
| 180 geworfen   | Score 180 in one visit (maximum)                                     | +1800  |
| 170 Rest       | Leave exactly 170 remaining (Big Fish setup)                         | +170   |
| Kack-Rest      | Leave 2 or 3 remaining; again for 3→2, not if the score stays        | +32    |
| Bogey          | Leave a bogey number [159,162,163,165,166,168,169]                   | -25    |
| Tripel         | Hit any triple field (can trigger multiple times per visit)          | +3     |
| Tripel 20      | Hit triple 20 (Tripel also triggers; multiple per visit)             | +17    |
| Bull           | Hit single bull (multiple per visit)                                 | +25    |
| Bulls Eye      | Hit bullseye (multiple per visit)                                    | +50    |
| Bounce         | A dart falls out of the board (multiple per visit)                   | -10    |
| Robin Hood     | A dart sticks in another dart (multiple per visit)                   | +65    |
| BE Finish      | Finish with bullseye (Bulls Eye also triggers)                       | +50    |
| odd Finish     | Finish on an odd double (e.g. D19; Mad House also triggers)          | +34    |
| Double Double  | Hit at least two double fields in one visit                          | +80    |
| Mad House      | Finish on Double 1 (odd Finish also triggers)                        | +17    |
| Shanghai       | Single + Double + Triple of the same number in one visit             | +120   |
| Bust           | Overthrow — score goes over remaining points                         | -1     |
| Doppel-Treffer | Hit any double field (not necessarily for checkout; multiple/visit)  | +8     |
| Gleiche Zahl   | All 3 darts land in fields of the same number (any band)             | +12    |

## BETTING SYSTEM (¥$ — Backsberger Taler)

- Starting budget: 1000 ¥$ per person (players + spectators)
- Currency: ¥$ (internal family joke name)
- Model: Blind pari-mutuel
  - Visible while open: total pot size only (no split shown)
  - Final odds revealed only after betting window closes
  - Pot distributed proportionally to winners
  - No house edge (100% redistributed)
- Rules:
  - Cannot bet on own matches (neither side); exception: everybody may bet on every
    participant of the Rumble, also on themselves
  - One bet per match; can change amount or pick until window closes
  - No live betting; window closes at the start of the walk-on music (KO/Lightning)
    or with the bull throw (Vorrunde); for the Rumble with "Rumble starten"
  - Bets are placed on phones only; after closing, odds and all bets are public
  - Accounts start fresh with every tournament; no loans when broke
- System auto-bets (from system budget, not player budget):
  - Vorrunde / Lightning Round: 10 ¥$ per player per match
  - KO-Runde: 50 ¥$ per player per match
  - Rumble: 10 ¥$ per participant on themselves; a winner who has also bet on
    themselves receives both shares
  - In doubles (2v2): 10 ¥$ per player = 40 ¥$ total per match
  - Counts as a free bet of the match players on themselves; the winning players
    receive its share of the pot
  - Purpose: prevents division by zero; winners always get something;
    grows the money supply over the tournament
- End of tournament: Top 3 ¥$ earners receive a "Darts Expert" certificate

## ASSETS (user_input/)

- sound/           — MP3 files for score announcements (0–180+)
- pics/            — Player photos (Philipp, Mike, Henrik, Lars, Joachim,
                     Jonas, Janni, Jens (= Jens W), Elina, Lena + blank
                     + ¥$ (= Jens T))
- music/           — Walk-on music per player
- GUI/             — Reference mockups (design may deviate)
- besonderes.txt   — Original special events list
