# Design Spec — Rumble

Date: 2026-12-24

## Goal

The Rumble replaces the third-place match. Everybody except the two finalists plays one elimination game on one board, so that all players are back in the game before the final. The app keeps track of the hurdle, the modes, the safe status and the eliminations.

**Non-goals:** a choice between the Rumble and a third-place match, places 3 and 4, a ranking of the Rumble, a handicap, walk-on music.

**Must not happen:** changes in the behaviour of normal matches, or in the display of older tournaments.

---

## Approaches

| Approach | Trade-off |
|---|---|
| **A: a game of its own (chosen by the user)** | Own rules, storage and screens; bets and referee have to be connected. Normal matches stay almost untouched |
| B: a special case of the normal match | Bets and referee already work, but score, winner, odds and undo assume two sides everywhere and would need exceptions |

---

## Rules

### Order and modes

- Participants: all players of the tournament except the two finalists (7 to 11).
- The order is drawn at random when the Rumble is created and never changes. Eliminated players are skipped.
- A player is either in **setup mode** or in **finish mode**. Everybody starts in setup mode.

### Hurdle

- The hurdle is the highest number set by a player who is currently in finish mode, or 26 if there is none.
- In setup mode, a visit that scores more than the hurdle puts the player into finish mode. The score of this visit becomes the player's number and the new hurdle. Any other visit changes nothing. A visit in setup mode is never a bust.
- When the holder of the highest number leaves the finish mode, whether by a checkout or by failing, the hurdle falls to the next highest number, or to 26.
- Two players in finish mode never have the same number, because a new number is always higher than all current ones.

### Finish mode

- The player has three visits, beginning with their next turn, to take the own number to exactly 0. Double-out.
- A bust uses up the visit, and the remaining score returns to the value before it.
- After the third visit without a checkout, the player is back in setup mode and is not safe.

### Checkout and elimination

A player who checks out returns to setup mode and is **safe** until the start of their next visit. The checkout eliminates at least one other player. The player who has just checked out is never eliminated. The first group that is not empty applies:

1. All players in setup mode who are not safe: all of them at once.
2. Players in finish mode: only the one with the lowest number.
3. Safe players: only the one whose last checkout was the lowest. If equal, the one whose checkout is longer ago.

The last remaining player is the **Rumble winner** ("Rumble-Sieger").

There is no limit on the number of rounds. The game can end with the first checkout, in round 2 at the earliest.

### Example

| Visit | Result | Hurdle |
|---|---|---|
| Anna (setup) scores 40 | Finish mode with 40 | 40 |
| Ben (setup) scores 40 | Stays in setup mode, 41 was needed | 40 |
| Cem (setup) scores 60 | Finish mode with 60 | 60 |
| Dora (setup) scores 26 | Stays in setup mode | 60 |
| Anna checks out 40 | Safe; Ben and Dora are out, Cem stays | 60 |
| Cem checks out 60 | Only Anna is left, so she is out although she is safe. Cem wins | – |

---

## Decisions

"User" marks decisions of the user, "Call" marks proposals made in the conversation or while writing this document.

| Topic | Decision | Source |
|---|---|---|
| Third-place match | Abolished; the Rumble is always played | User |
| Title | "Rumble-Sieger", not third place | User |
| Bets | Everybody may bet on every participant, participants also on themselves | User |
| Architecture | A game of its own | User |
| Checkout | Double-out, no switch to single-out | Call |
| Safe | Until the start of the own next visit | Call |
| Equal checkouts of safe players | The older checkout loses | Call |
| Lightning matches of the last round | Dropped, because these players are in the Rumble | Call |
| Semi-final losers | "Im Halbfinale verloren" | Call |
| Order of play | The Rumble is listed before the final, but this is not enforced | Call |
| Statistics | The Rumble does not count towards averages, wins and losses, because the setup mode distorts them | Call |
| Special events | Popups and tournament counters as in KO matches, no bonus points | Call |
| Older tournaments | Keep and show their third-place match | Call |

---

## Tournament Flow

- After the semi-finals, the button "Finale & Rumble starten" creates the final and the Rumble.
- Lightning matches of earlier rounds that are still open do not block anything, as before.
- The tournament is finished when the final and the Rumble are finished. Undoing the last visit of either one reopens it.
- Tournaments whose third-place match already exists are played and shown as before, without a Rumble.
- The code currently recognises the final as the second match of the last KO round. With the final as the only match of that round, every such place has to be adapted, on the main screen and on the phone.

---

## Entry

- "Rumble starten" begins the game with the first player of the order. There is no bull throw and no walk-on.
- The Rumble is entered on the main screen or by a phone referee, with the same dart entry, announcements, popups and checkout suggestions (personal ones included) as a normal match. Suggestions are only shown in finish mode. In the third visit the standard checkouts apply to everybody, because personal suggestions may lay up for a visit that never comes.
- Events that depend on the remaining score (170 Rest, Kack-Rest, Bogey, Bust, finishes) only occur in finish mode.
- The referee rules stay: guests and participants cannot take the role, Joachim can at any time. The remaining volunteers are therefore the finalists. The limit of one unfinished game per referee includes the Rumble.
- "Letzten Wurf korrigieren" takes back one visit with everything it caused, including eliminations and the end of the game. It can be repeated. Betting stays closed even if all visits are taken back.
- As with normal matches, repeated or late requests from the phone are rejected.

---

## Main Screen

```
 RUMBLE                                Hürde 60
 -----------------------------------------------
 > Anna     FINISH   Rest 40   noch 3 Aufnahmen
   Ben      SETUP    braucht 61+
   Cem      FINISH   Rest 60   noch 3 Aufnahmen
   Dora     SETUP    SAFE
   -- raus: Emil, Finn
 -----------------------------------------------
 Anna wirft · D20             [ dart entry ]
```

- All players in the order of play, with photo; the current player is highlighted. Eliminated players move to the bottom, the latest first.
- An elimination is shown as a large overlay with the names and photos of everybody who is out. The end shows the winner in the same way.
- With a phone referee, the main screen follows the phone as in normal matches and can take over the entry.
- The Rumble appears in the list of next matches, and in the bracket at the place of the third-place match.

## Phone

- Referee page: start, dart entry with the current player, mode, hurdle and remaining score, correction, end.
- "Spiele" and the bracket page show the Rumble with the live status of all players.
- The profile page shows "Rumble-Sieger" in addition to the KO result.

---

## Bets

- One bet per person on the Rumble winner. It can be changed or withdrawn until "Rumble starten".
- While betting is open, only the total pot is visible. Afterwards the odds of every participant and all bets are public.
- System bet: 50 ¥$ per participant on themselves.
- The payout follows the existing pari-mutuel rule. If the winner has also bet on themselves, both stakes receive their share.
- Stakes and payouts are part of the balance, the bet history, the leaderboard and the certificates.
- The ban on betting on own matches stays for all other matches.

---

## Backend

- New tables for the Rumble, its participants with their order, its visits and its bets. Existing tables do not change.
- Only the order and the visits are stored. Modes, hurdle, safe status, eliminations and the winner are always calculated from them by a pure function without database access. Undo therefore only has to delete the last visit.
- Darts are stored with their band and flags, so that the special events can be determined.
- Changes to the Rumble use the same locks as matches and bets.

**Left to the builder:** table and endpoint names, WebSocket events, how much of the score entry screen is extracted for reuse, visual details.

---

## Tests

- Rules: every row of the example; hurdle after a failure and after a checkout of the highest and of a lower player; bust; third failed visit; each elimination group; safe expiry; equal checkouts; skipping of eliminated players; undo of a mass elimination and of the end.
- Flow: 9 to 13 players, end of the tournament in both orders, reopening, older tournament with a third-place match.
- Bets: own bet of the winner, nobody bet on the winner, sum of the payouts equals the pot, balance across matches and the Rumble.
- Referee: participant, guest, finalist, Joachim, repeated visit.
- Frontend: status list, elimination overlay, entry on both devices, bet card with up to 11 names.
- By hand: a complete Rumble with two browser windows (phone and main screen).

---

## Documentation

CLAUDE.md (tournament structure, betting) and ROADMAP.md: the Rumble replaces the third-place match.
