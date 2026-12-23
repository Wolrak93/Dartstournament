# Design Spec — Cycle 4: Betting System (¥$)

Date: 2026-12-23

## Goal

Players and spectators bet Backsberger Taler (¥$) on matches from their phones. The main screen shows pots, odds and the ¥$ leaderboard. After the final, the top 3 receive a printable "Darts Expert" certificate.

---

## Decisions

| Topic | Decision |
|---|---|
| Accounts | Every tournament starts fresh: 1000 ¥$ per person |
| System stake | Counts as a free bet of the match players on themselves; their share of the pot goes to their own account |
| System stake amount | Vorrunde and Lightning Round: 10 ¥$ per player. KO: 50 ¥$ per player. Doubles: 10 ¥$ per player, 40 ¥$ per match |
| Minimum stake | None, but whole ¥$ only (so at least 1 ¥$) |
| Spectator access | Self-registration on the login page (name + PIN) |
| Betting closes | KO and Lightning: when the walk-on music of the first player starts. Vorrunde (no walk-on): when the bull throw is evaluated |
| Where to bet | On phones only; the main screen displays |
| Broke | No loans and no top-ups |
| After closing | Odds and all bets with names are visible to everyone |
| Bet entry on the phone | Directly in the match card |
| Odds on the main screen | Bar at the bottom of the walk-on and bull throw screens |

---

## Betting Rules

- One bet per person and match, on one side (a player, or a team in doubles).
- The stake is a whole number of ¥$, at most the available balance. It is blocked immediately.
- While betting is open, a bet can be changed or withdrawn. When a bet is changed, its old stake counts as available.
- Nobody can bet on a match they play in, on either side.
- Betting is open for every scheduled match: status `pending` and betting not closed. With a fixed draw, this is the whole Vorrunde from the start.
- Before closing, only the pot size (including the system stake) and the number of bets are visible. Everyone also sees their own bet.
- Closing is final. An undo that reopens a finished match does not reopen betting.

### Payout

```
pot        = all bets + system stakes of all match players
odds(side) = pot / (bets on side + system stakes of side)
payout     = stake × odds(winning side)
```

The system stake of each winning player is paid out by the same formula, to that player's own account. The winning side always holds a system stake, so there is no division by zero and the pot is always fully paid out.

Example (Vorrunde, singles): Anna bets 100 ¥$ on Lars, Ben bets 50 ¥$ on Mike. The pot is 170 ¥$ and Lars wins. Anna receives 154.55 ¥$, Lars receives 15.45 ¥$.

Payouts are calculated in whole cents. Cents left over from rounding go to the largest remainders (ties: lower player id), so the payouts always add up to the pot.

### Balance

```
available = 1000 − all stakes + all payouts
total     = available + stakes of undecided matches
```

Balances are never stored. They are derived from bets and match results on every request, so a corrected result corrects every balance automatically. If somebody has already bet winnings that a correction takes away, the available balance can become negative. Existing bets stay valid; new bets need a sufficient balance.

### Leaderboard

- Lists all players of the tournament, plus everybody else with at least one bet in it.
- Sorted by `total`. Open stakes count, so the leaderboard does not reveal the size of a bet before closing.
- Equal totals share a rank.

---

## Data Model

| Change | Purpose |
|---|---|
| `players.is_spectator` (bool, default false) | Self-registered guests; hidden in the player selection of the setup screen |
| `matches.betting_closed` (bool, default false) | The match stays `pending` during the walk-on, so the status alone is not enough |
| `bets` recreated: `id`, `match_id`, `player_id`, `side` (1 or 2), `amount` (int); unique (`match_id`, `player_id`) | `side` covers singles and doubles; the payout is derived |
| `betting_accounts` removed | Replaced by the derived balance |

Side 1 is `player1_id` + `player3_id`, side 2 is `player2_id` + `player4_id`.

The migration in `init_db()` drops the two old betting tables only if they are empty. No code has ever written to them. If they contain rows, startup stops with a clear error.

- **Deleting** a tournament also deletes its bets.
- **Cloning** a tournament copies `betting_closed`, but no bets.

---

## Backend

### `services/betting.py`

Pure functions without database access: system stakes, pot, odds, payouts, balances, leaderboard. All money rules live here.

### `repositories/bet_repo.py`

Read, save and delete bets.

### Endpoints

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/mobile/auth/register` | – | Name + PIN → creates a spectator and returns a token |
| GET | `/mobile/betting` | Token | Own balance, matches with pot, own bets and winnings, leaderboard |
| PUT | `/mobile/bets/{match_id}` | Token | Place or change a bet (`side`, `amount`) |
| DELETE | `/mobile/bets/{match_id}` | Token | Withdraw a bet |
| GET | `/tournaments/{id}/betting` | – | Main screen: pots, odds of closed matches, leaderboard |
| POST | `/matches/{id}/close-betting` | – | Called when the walk-on music starts; repeated calls are harmless |

- `POST /matches/{id}/bull-throw` also closes betting. This covers the Vorrunde and a skipped walk-on.
- For open matches, no response contains the split of the pot or the bets of other people.
- Placing, withdrawing and closing run one after another behind a lock. This prevents overspending through double taps and bets that arrive after closing.

### Errors

| Case | Status |
|---|---|
| Betting closed | 409 |
| Own match | 403 |
| Not enough balance | 400 |
| Match not in the active tournament | 404 |
| Name already taken (ignoring case and outer spaces) | 409 |
| PIN is not 4 digits, stake is not a whole number of at least 1 | 422 |

### Live Updates

New event `betting_update` on the tournament channel when a bet is placed, changed or withdrawn and when betting closes. It carries only the tournament id. Existing events already cover match results.

---

## Mobile

### Login (`/mobile/login`)

New button "Als Zuschauer mitmachen" opens a form with name and PIN. After registration, the guest is logged in directly.

### Home (`/mobile`)

The "Wetten" tile becomes active and links to `/mobile/wetten`.

### Wetten (`/mobile/wetten`)

The available balance is always visible at the top. Three tabs:

1. **Wetten** — running matches first, with odds and all bets (system stakes marked with 🎁), then open matches with their pot. Tapping a name expands the card: stake field, buttons +10 / +50 / +100 / All-in, confirm button. An existing bet shows "Ändern", which also offers withdrawing. Own matches are shown but locked.
2. **Meine** — open bets, settled bets with profit or loss, and winnings from own matches.
3. **Rangliste** — ¥$ leaderboard, own row highlighted, spectators marked as "Gast".

- Live updates must not discard a half-entered bet.
- If betting closes while a card is expanded, the card collapses and a short message explains why.

---

## Main Screen

- **Next matches:** each open match shows pot size and number of bets.
- **Walk-on screen:** "▶ Musik starten" for the first player closes betting. From then on, a bar at the bottom shows odds and pot.
- **Bull throw screen:** the same bar, as soon as betting is closed. In the Vorrunde it appears with the bull throw result.
- **New tab "¥$":** leaderboard. After the tournament is finished, it shows the button "Zertifikate drucken".

If a betting request fails, the match flow continues: the bar is hidden and the referee is never blocked. The bull throw closes betting in any case.

### Certificates (`/certificates`)

Print view, A4 landscape, one page per person with rank 1 to 3 (more than three pages if ranks are shared). Printing and saving as PDF use the browser's print dialog; no new dependency. Content: tournament name, rank, name, final total, date and signature line.

---

## Testing

- **Service:** the examples above, doubles, KO stakes, nobody bets on the winner, only one bettor, rounding adds up to the pot.
- **API:** bet life cycle, every error case, no split visible before closing, closing via walk-on and bull throw, undo and changed winner, deleting and cloning a tournament.
- **Migration:** old empty tables are replaced; tables with rows stop the startup.
- **Frontend:** registration, placing/changing/withdrawing, locked own match, live update keeps the input, odds bar, certificate view.

---

## Feature Branches

| Task | Branch | Content |
|---|---|---|
| 30 | `feature/spectator-registration` | `is_spectator`, registration endpoint and form, setup screen filter |
| 31 | `feature/betting-backend` | Data model, service, endpoints, live updates |
| 32 | `feature/mobile-betting` | Wetten page with three tabs, home tile |
| 33 | `feature/main-screen-betting` | Pots, closing at walk-on, odds bar, ¥$ tab |
| 34 | `feature/betting-certificates` | Print view |

---

## Out of Scope

- Placing bets on the main screen
- Live betting during a match
- Loans or top-ups
- Turning a registered spectator into a tournament player through the UI
- Protection against somebody registering a second account
