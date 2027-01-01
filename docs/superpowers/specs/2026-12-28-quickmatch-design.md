# Quickmatch — Design

> Changed on 2027-01-01: a phone can enter the darts, see
> `2027-01-01-quickmatch-phone-design.md`.

## Intent

A quick game between two players outside of a tournament, also against the computer. It
starts from the start page, is entered on the main screen and leaves no traces.

## Goals

**Setup** (`/quickmatch`, button "Quickmatch" on the start page)

| Setting | Values | Default |
|---|---|---|
| Each side | a player, "Gast", or the computer (at most one side) | empty |
| Accuracy of the computer | slider for the 3-dart average, about 10 to 100 | 40 |
| Starting points | 301, 501, 701 or any number from 101 to 1001, the same for both | 501 |
| Legs to win a set | 1 to 9 | 1 |
| Sets to win the match | 1 to 9 | 1 |
| Finish | Double-Out, Single-Out, or Single-Out after x visits (1 to 99) | Double-Out; x = 15 |
| First throw | side 1, side 2 or random | random |

- The same player cannot be on both sides. Two guests are called "Gast 1" and "Gast 2".

**Rules**
- Legs and sets are "first to": 3 legs and 2 sets means that three legs win a set and two
  sets win the match. Legs count from 0 again in every set.
- The first throw alternates with every leg, also across sets.
- "Single-Out after x visits": every player has x Double-Out visits per leg; from visit
  x + 1 on, this player plays Single-Out. The next leg starts with Double-Out again.
- Bust, finish and average are the same as in a tournament match: a bust scores 0, darts
  that were not entered are misses, the average is points per visit over the whole match.

**Versus screen** (`/quickmatch/versus`), added after the first version
- Shown after "Spiel starten" and "Revanche", not when a match is continued.
- A slanted white line divides a blue and a red half with a neon "VS" in the middle. Each
  side shows the photo, name and nickname; a silhouette for guests and players without a
  photo, a robot and the average for the computer.
- Goes on by itself after four seconds, a tap skips it. No sound; "Game on" and the computer
  wait for the match screen.

**Match screen** (`/quickmatch/play`)
- Shows remaining points, sets, legs, averages and both checkout suggestions. Sets are
  hidden if one set wins the match, legs if one leg wins a set.
- Suggestions use the throw profile of the player; guests and players without a profile
  get the standard values. If they cannot be loaded, the fixed tables are used.
- Sounds: "Game on", scores, bust and "gewonnen". The Single-Out popup appears once per
  leg, when Single-Out begins for the first player; if the whole match is Single-Out,
  only once at the start.
- After a leg, an overlay shows the score; the next leg starts with a button.
- After the match: winner, result and averages, with "Revanche" (same settings, the other
  side throws first), "Neue Einstellungen" (setup, filled in) and "Hauptmenü".

**Computer**
- Throws by itself: its darts appear one after the other, about one second apart, followed
  by the announcement. Nothing can be entered meanwhile.
- Aims like the checkout suggestions for its own accuracy. Above the range of the
  suggestions (230 points) it aims at the field with the highest expected score.
- If its visit cannot be loaded, the screen shows an error and "Erneut versuchen".

**Correction**
- "Letzten Wurf korrigieren" removes the last visit. Against the computer it goes back to
  before the last visit of the human and also stops a visit the computer is throwing. It
  works after a leg and after the match, but is hidden as long as no human has thrown.

**Interruption**
- A running match survives a reload and leaving the page. The start page then also shows
  "Quickmatch fortsetzen". Starting another quickmatch replaces it; the setup says so.
- A visit of the computer that was interrupted is thrown again.

## Non-goals

Doubles, handicap, bull throw, walk-on, winner song, special events, bets, referee on the
phone, display on the phones, computer against computer, a drawn dartboard.

## Anti-goals

- Nothing is saved in the database. A quickmatch never appears in tournaments, statistics,
  bets or on the phones.
- Tournament matches do not change.

## Approaches

1. **The match runs in the browser, the backend only calculates (chosen by Joachim).** No
   change to the database. The short rules for bust and finish exist a second time in the
   frontend.
2. The match runs in the backend: rules in one place, but storage for a match that is not
   kept.
3. A hidden tournament: little new code, but every list, statistic and broadcast would have
   to leave it out.

## Architecture

**Backend**, router `/quickmatch`, both endpoints without stored state:

| Endpoint | Request | Response |
|---|---|---|
| `POST /quickmatch/suggestions` | `player_id` (null for a guest), `remaining`, `single_out` | `checkout_suggestion`, `checkout_plan` and `finish_plan`, as in `MatchStateResponse` |
| `POST /quickmatch/computer-visit` | `average`, `remaining`, `single_out` | up to three darts with `value` and `band`; ends early after a finish or a bust |

- `services/computer_player.py` turns the average into a spread in mm, chooses the targets
  with the checkout solver and throws with `score_points`. The random generator is passed
  in, so tests are repeatable.
- The suggestions reuse the logic in `routers/entry.py`, which learns to do without a
  player.

**Frontend**
- `quickmatch/engine.ts`: pure functions without React. A match is its settings, the side
  that throws first and the list of visits; remaining points, legs, sets, averages, the
  current player and the winner are always calculated from them. A correction only removes
  visits.
- `quickmatch/storage.ts`: the running match and the last settings in `localStorage`.
  Unreadable data is treated as "no match".
- `QuickmatchSetupScreen` and `QuickmatchScreen`, built from the existing
  `DartFieldSelector`, `SingleOutPopup`, `useAudio` and checkout helpers.
- `ScoreEntryScreen` is not extended: it depends on match ids, WebSocket events, referees
  and special events.

**Access:** the start page and the setup need the admin PIN. The match screen does not, so
that an expired PIN never interrupts a match.

## Accuracy of the computer

Simulated with 1500 legs per row (501, Double-Out, perfect choice of targets):

| Spread | Average | Visits per leg (median) |
|---|---|---|
| 80 mm | 7 | 56 |
| 60 mm | 11 | 36 |
| 50 mm | 14 | 29 |
| 40 mm | 19 | 22 |
| 35 mm (standard without a profile) | 23 | 19 |
| 30 mm | 27 | 17 |
| 25 mm | 32 | 14 |
| 20 mm | 39 | 12 |
| 15 mm | 51 | 9 |
| 12 mm | 63 | 8 |
| 10 mm | 72 | 7 |
| 8 mm | 84 | 6 |
| 5 mm | 108 | 5 |

The slider value is translated with this table; values in between are interpolated. The
average is only a guide: it differs with other starting points and with Single-Out. The
setup therefore says "ca.".

## Testing

- Backend: both endpoints including invalid values; the computer stops after a finish and a
  bust, never finishes on a single in Double-Out, and reaches the chosen average within a
  tolerance in simulated legs with a fixed random seed.
- Frontend engine: bust and finish in both modes, the switch to Single-Out, legs, sets,
  alternating first throw, averages, corrections across legs and sets.
- Frontend screens: setup rules, a complete match, the turn of the computer, correction
  during its turn, reload, failed requests.
- By hand: a complete match against a guest and one against the computer.

## Left to the builder

Layout within the dark design of the main screen, the look of the slider, the exact pause
between the darts of the computer.
