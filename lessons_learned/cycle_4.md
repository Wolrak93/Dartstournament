# Lessons Learned — Cycle 4: Betting System (¥$)

## What Went Well

- Mockups before coding settled the design early: bet entry inside the match card, odds bar at the bottom of the main screen
- Account balances are derived from bets and results instead of being stored, so undoing a winning visit or changing the winner corrects every account without extra code
- All live checks ran on separate ports with a copy of the database, never on the servers in use
- Two complete simulated tournaments (9 players in singles, 10 in doubles) with an independent recalculation of every account gave real confidence: 53 matches, 358 bets, no difference
- Test status at cycle end: 485 backend + 215 frontend tests green

## What Was Difficult / Areas for Improvement

### Provide a test address with every task

Finished work lives on a feature branch until it is approved, but the running servers show `development`. When the mobile betting page was ready for review, the user therefore still saw the old, inactive tile.

**From now on:** hand over every task together with the address of an isolated test server that already contains suitable data.

### Test scenarios must follow the real tournament rules

A test script played all KO matches before the Lightning matches. In a real tournament the Lightning matches come first in every round and the final is the last match. The wrong order led to a question about a problem that does not occur in practice.

**From now on:** scripts play the "Nächste Matches" list from top to bottom, like the referee does.

### Files open in the editor can bring back old content

`ROADMAP.md` was edited while a task was being ticked off, which silently removed the new check mark.

**From now on:** look at the diff before committing planning files.

## Still Open

- CRLF warnings from Git on Windows, already noted in Cycle 2: a `.gitattributes` file is still missing
- Not tested yet: a real phone, the sound of the walk-on music, certificates on paper
