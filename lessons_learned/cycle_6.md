# Lessons Learned — Cycle 6: Polish, Testing & Hardening

## What Went Well

- The simulated tournaments, checked against independently calculated results, found three errors that all earlier tests had missed: bonus points counted twice, Swiss rounds that left two players without a match, and a wrong order for equal points
- A problem that would have stopped the tournament day was found in time: every open page kept a database connection, so 15 open pages blocked all requests
- The process is well established: one small branch per change, a test server with suitable data, and approval before every merge
- The project was on hold from June to December 2026 because other things were more important. Work continued with a newer model (Opus 5.6), and the difference was noticeable
- Several phones at the same time worked without problems
- Test status at cycle end: 834 backend + 588 frontend tests green (after Cycle 5: 548 + 250)

## What Was Difficult / Areas for Improvement

### Testing by hand came too late

Trying out the app was not taken seriously enough in the earlier cycles, so many problems only surfaced now and made this cycle long. Passing tests did not show them: after the task that closed the test gaps, 18 more branches followed, half of them fixes. Examples are "Game on" with a delay of more than ten seconds, phones that showed the wrong tournament, and heads cut off on the walk-on screen.

**From now on:** play a complete trial tournament with the main screen and a phone early in every cycle, not only at the end.

### The cycle grew far beyond its goal

"Polish & Testing" also became the phone referee, the Rumble and the player management.

**From now on:** large new features get a cycle of their own.

### Development next to the real database

The running development server reloads every change at once and also migrates the real database, even before the change is approved.

**From now on:** develop in a separate folder (git worktree), so that the running servers and the real database only see approved changes.

## Still Open

- CRLF warnings from Git on Windows: a `.gitattributes` file is still missing (noted since Cycle 2)
- There are no lessons learned for Cycle 3
