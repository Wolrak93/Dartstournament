# Quickmatch on the Phone — Design

Approved by Joachim on 2027-01-01. Extends `2026-12-28-quickmatch-design.md`, which had left
the phones out on purpose.

## Intent

Nobody should have to walk to the laptop during a quickmatch: a phone can enter the darts,
by hand or with the cameras.

## Goals

- The page "Spiele" on the phone shows the running quickmatch with its score, also without an
  active tournament.
- **Everybody who is logged in on a phone may take over the entry**, also the players
  themselves and guests. One phone at a time; another phone can take over at any time.
- The phone has the usual entry: three darts, camera darts, checkout suggestions, "Letzten
  Wurf korrigieren", "Leg starten" and "Revanche". After a rematch, it keeps the entry.
- The main screen follows at once (darts, score, overlays) and makes the announcements. It
  says who enters, and takes the entry back with "Eingabe übernehmen". Its other buttons keep
  working.
- While the computer throws, the phone shows its darts and waits.
- The quickmatch runs on the main screen, which has to stay open. Otherwise the phone says so
  and goes on by itself when the main screen is back.

## Non-goals

- Setting up or starting a new quickmatch on the phone
- Playing without the main screen
- Anything saved in the database

## Anti-goals

- A problem with the phone or the backend that stops the quickmatch on the main screen
- A visit that is counted twice after a lost answer
- Changes for referees in tournaments

## Approaches

1. **The match stays in the browser of the main screen, the backend passes on (chosen).** The
   main screen publishes its state; the phone sends actions, which the main screen checks and
   carries out. The rules exist only once, and nothing changes without a phone.
2. The match moves into the backend: phones would work without the main screen, but the rules,
   corrections and the computer would have to be written again.

## Architecture

**Backend**, `services/quickmatch_live.py`: one quickmatch in memory: last state, who controls
it, darts not confirmed yet, connection of the main screen.

| Connection | Messages |
|---|---|
| `WS /ws/quickmatch/host`, main screen → backend | `state`; `answer` (`id`, `done`); `take_over` |
| backend → main screen | `control` (`controller`: name or null, `darts`); `action` (`id`, `match`, `total_visits`, `action`, `darts`) |
| `WS /ws/quickmatch/live`, backend → phone | `quickmatch_update`: load the state again |

| Endpoint (login of the phone) | Purpose |
|---|---|
| `GET /mobile/quickmatch` | `quickmatch`: state, `is_open`, `controller_id`, `controller_name`; null if there is none |
| `PUT /mobile/quickmatch/control`, `DELETE ...` | take over, hand back |
| `POST /mobile/quickmatch/darts` | darts that are not confirmed yet |
| `POST /mobile/quickmatch/actions` | `visit`, `undo`, `next_leg`, `rematch`; answered when the main screen has done it, at most 3 s |

- Every action names the match and its number of visits. If they are outdated, it is refused,
  so a repeated request never counts twice.
- The newest main screen counts. If it is gone for 3 s, `is_open` becomes false; a reload or
  the versus screen is shorter than that.
- A new match ends the control, except for a rematch (`rematch_of`).
- After a restart of the backend, the entry is back on the main screen.

**Frontend**
- `quickmatch/useQuickmatchHost.ts`: publishes the state of the main screen and receives
  control and actions; used by the match screen and the versus screen. If the backend cannot
  be reached, the main screen has the entry.
- `mobile/quickmatch/QuickmatchPage.tsx` (`/mobile/quickmatch`), built from `DartPad` and the
  parts of the referee pages; card on the page "Spiele".
- Cameras: whoever has the entry announces the visit, as in tournaments. The main screen
  waits with it until it knows who that is.

## Testing

- Backend: control, refusal, lost main screen, rematch, new match, outdated and repeated
  actions, malformed messages.
- Frontend: a match controlled by the phone on the main screen, taking over, correction, next
  leg, rematch, computer; the phone page in every state; the list of games; cameras.
- By hand: a quickmatch with a real phone and the cameras.
