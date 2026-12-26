# Design Spec — Phone Referee

Date: 2026-12-24

## Goal

The tournament laptop has no touchscreen, and entering darts with a mouse is slow. A player volunteers as referee on the phone and enters the match there. The laptop becomes the display: it follows the match, plays the sounds and shows the popups.

**Non-goals:** controlling the walk-on music from the phone, creating rounds from the phone, players scoring their own match (except Joachim, see below).

---

## Approaches

| Approach | Trade-off |
|---|---|
| A: only the running match on the phone | Smallest change, but the bull throw still needs the laptop |
| **B: bull throw and running match on the phone (chosen by the user)** | No walk to the laptop in the Vorrunde; the laptop has to follow the bull throw as well |

---

## Decisions

"User" marks decisions of the user, "Call" marks proposals made while writing this document.

| Topic | Decision | Source |
|---|---|---|
| Who gets the role | The first volunteer | User |
| Guests | Cannot be referee | User |
| Joachim | Can take the role from anybody at any time | User |
| Phone scope | Bull throw, darts, correction, next leg | User |
| Definition of a guest | Everybody who does not take part in the current tournament, as in the betting leaderboard. Joachim is exempt | Call |
| Own match | Not allowed. Joachim may, because "at any time" includes it | Call |
| Taking the role from Joachim | Not possible from a phone; he hands it back, or the laptop takes over | Call |
| Several matches | One unfinished match per referee. If Joachim takes another match, his previous one becomes free | Call |
| Bets | A referee may have a bet on the match | Call |
| Mouse entry on the laptop | Stays available as long as a match has no referee | Call |

---

## Phone

### Page "Spiele"

- Live and upcoming matches show the button "Ich bin Schiedsrichter" to everybody who may take the role.
- Once taken, everybody sees "Schiedsrichter: Lena". Joachim additionally sees "Übernehmen".
- The referee sees "Zur Eingabe", which opens `/mobile/schiedsrichter/:matchId`.
- If two people tap at the same time, the second one reads who was faster.

### Referee page

It shows the step that fits the match status:

1. **Bull throw:** select the closest player; in doubles, then the closest opponent. A tie is thrown again. The result names the starting player, "Weiter" starts the match.
   In KO and Lightning matches this step is locked until the walk-on has started on the laptop. Otherwise betting would close and the walk-on would be skipped.
2. **Entry:**

```
 Lena  181        Mike  240
 > Lena wirft · T20 T19 D12

 [ T20 ]   [ 5 ]   [  –  ]

 [Single] [Double] [Triple]
  1   2   3   4   5
  6   7   8   9  10
 11  12  13  14  15
 16  17  18  19  20
 [0] [Bull] [Bullseye]
 [Bounce] [Robin Hood]

 [Löschen]     [Bestätigen]
 ↩ Letzten Wurf korrigieren
```

   Double and Triple apply to one dart, then the selection returns to Single.
3. **End of a leg (final only):** score in legs and "Leg 2 starten".
4. **End of the match:** winner, "Letzten Wurf korrigieren" and "Fertig". "Fertig" ends the role and sends the laptop back to the overview.

"Schiedsrichter abgeben" is available in every step. The phone plays no sounds and shows no popups. The role survives standby and reloading. Whoever loses the role leaves the page with a notice naming the new referee.

---

## Laptop

- **Opening the match:** when a phone referee records the bull throw, an overview page (standings, next matches, bracket, Lightning) opens that match. A match that is already on the screen is never interrupted.
- **Bull throw screen:** shows the result from the phone and moves on to the score screen when the referee starts the match. It also does so if the bull throw was recorded during the walk-on.
- **Score screen:** shows every dart immediately, including remaining score and checkout suggestion. After the confirmation it plays the announcement and shows the popups, exactly as with local entry.
- **With a referee:** the entry area is replaced by "Schiedsrichter: Lena" and the button "Eingabe übernehmen". The button frees the role, and the mouse entry is back. The match is not lost if the phone runs out of battery.
- **Sound:** browsers only play sound after a click on the page. After reloading the laptop page, one click is needed.

---

## Backend

- New nullable column `matches.referee_id` (foreign key to `players`), added by the migration in `init_db()`.
- Joachim is recognised by a constant with his player name. Names are unique, and guests cannot register an existing one.
- `PUT /mobile/matches/{id}/referee`: take the role. Checked and stored under a lock, so there is exactly one first volunteer.
- `DELETE /mobile/matches/{id}/referee`: hand it back; only by the current referee.
- `DELETE /matches/{id}/referee`: "Eingabe übernehmen" on the laptop.
- `POST /mobile/matches/{id}/darts`: darts entered so far. Only broadcast, not stored.
- Bull throw, start, visit and undo stay the same endpoints for both devices. With a referee, they only accept the login token of this referee. Without one, they only accept requests without a token, i.e. from the laptop.
- The phone sends how many visits it knows. If the number does not match, the visit is rejected and the phone reloads. A repeated request on bad Wi-Fi therefore cannot count twice.
- The live and upcoming matches and the match state contain ID and name of the referee.
- New WebSocket events: `referee_update` (match and tournament channel), `darts_pending` (match channel), `match_opened` (tournament channel).

As before, the laptop has no login. The rules prevent mistakes, not deliberate manipulation on the home network.

---

## Error Handling

- No connection: the phone keeps the entered darts, shows an error and lets the referee confirm again.
- Lost role: the server rejects the entry, and the phone shows who has the role now.
- Reconnecting: phone and laptop load the current state again.

---

## Tests

- Backend: first volunteer, guest, own match, Joachim (takeover, own match, second match), handing back, laptop takeover, rejected entries without the role, repeated visit, migration of an existing database.
- Frontend: referee button per role, bull throw in singles and doubles, entry, correction, leg and match end, lost role; laptop with remote darts, sound and popups exactly once, locked entry, opening the match.
- By hand: a singles, a doubles and a KO match with two browser windows (phone and laptop).

---

## Documentation

ROADMAP.md, CLAUDE.md and DEPLOYMENT.md: score entry by a referee on the phone or the laptop; hint to set a long display timeout on the referee's phone.
