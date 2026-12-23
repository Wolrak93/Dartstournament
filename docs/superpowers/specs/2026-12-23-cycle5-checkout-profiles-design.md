# Design Spec — Cycle 5: Personalised Checkout Profiles

Date: 2026-12-23

## Goal

Each player describes their own accuracy on the phone. The main screen then suggests the checkout route that suits this player best, instead of the same route for everybody.

---

## Decisions

| Topic | Decision |
|---|---|
| Entering the accuracy | Slider with a cloud of simulated throws on a dartboard |
| Strong fields | Individual fields: any single, double or triple, or the bull. They share one second, smaller spread |
| What is optimised | The fewest visits on average to finish the leg, not the highest chance to finish in this visit |
| Main screen | The whole plan for the visit, e.g. `T20 D20` or `T19 T19 16 → Rest 40`; recalculated after every dart |
| Where it is calculated | In the backend, with NumPy as a new dependency |
| What is stored | Only the profile values. The planned files `checkouts_<player>.json` are dropped because they could become outdated |
| Who edits | Every player their own profile, on the mobile profile page |
| Changes | Apply immediately, also during a running match |
| Doubles | The profile of the player who is throwing counts |
| No profile | The existing standard tables (double-out and single-out) |
| Spectators | Have no profile |

---

## Throw Model

A throw lands around the centre of the target field. The deviation is normally distributed with the same spread (σ, in mm) in every direction.

- **Board:** official dimensions, radii in mm: bullseye 6.35, bull 15.9, triple 99–107, double 162–170. Outside 170 counts as 0.
- **Targets:** the 20 singles (centre of the large outer area), 20 doubles, 20 triples and the bull. That makes 61 targets.
- **Bull and bullseye** share one target point. The plan calls it `BE` when exactly 50 is left, otherwise `B`.
- A strong single such as `20` does not make D20 or T20 strong. It applies when the player aims at the single.
- **Spread:** σ of strong fields for strong fields, normal σ for everything else.

For each target, the probability of every score is calculated from a fixed, evenly distributed set of 27,000 points. There is no random number involved, so the same profile always leads to the same suggestions.

---

## Optimisation

`E[s]` is the average number of visits a player still needs with `s` points left at the start of a visit.

- For every remaining score and number of darts left, the solver picks the target with the lowest expected number of visits. Misses are included with their probabilities.
- A bust ends the visit and returns the player to the score at the start of the visit.
- `E[s]` depends on itself (bust, or three misses), so it is iterated until it no longer changes. Scores are solved in ascending order from the lowest possible score to 230.
- Double-out and single-out are solved separately.
- **Excluded targets:** fields that would bust when hit, or leave 1 in double-out. Without this rule, very inaccurate players would be told to aim at fields they must not hit.

The plan for a visit follows the best targets as if every dart hits. If a dart lands elsewhere, the next suggestion starts from the actual score.

### Simplifications

- The opponent's score is ignored.
- The later switch to single-out (after 15 or 25 visits) is not anticipated. As soon as it happens, the single-out plan is used.
- In doubles, the calculation assumes that the same player continues in the next visit.

### Reference results (double-out, no strong fields)

| Left | σ = 12 mm | σ = 25 mm | σ = 40 mm |
|---|---|---|---|
| 50 | `18 D16` | `18 D16` | `BE` |
| 61 | `B D18` | `B D18` | `B D18` |
| 100 | `T20 D20` | `T20 D20` | `T7 T19 D11` |
| 170 | `T20 T20 BE` | `T19 T19 16 → Rest 40` | `T7 T7 T7 → Rest 107` |

With σ = 25 mm and D16 as a strong field (σ = 12 mm), 40 left becomes `8 D16` instead of `D20`.

T7 is a sensible target for a large spread: its neighbours are 19 and 16, while T20 lies between 1 and 5. Such unusual targets are intended.

---

## Data Model

New table `throw_profiles`:

| Column | Content |
|---|---|
| `player_id` | Primary key, references `players.id` |
| `sigma` | Normal spread in whole mm, 10–60 |
| `strong_sigma` | Spread on strong fields in whole mm, 10–60, at most `sigma` |
| `strong_fields` | JSON list, e.g. `["20", "D16", "T20", "Bull"]`; may be empty |

No row means no profile. `create_all()` creates the table, so existing databases need no migration step.

---

## Backend

### Units

| File | Responsibility |
|---|---|
| `services/dartboard.py` | Board geometry, targets, probabilities of every score per target |
| `services/checkout_solver.py` | `E[s]` and the plan for a visit; pure functions without database access |
| `services/checkout_plans.py` | Cache of solved profiles, plan as display text |
| `repositories/throw_profile_repo.py` | Read, save and delete profiles |

### Calculation and cache

- Solved profiles are kept in memory, keyed by the profile values. A changed profile has a different key, so an outdated result can never be used.
- Solving runs in a worker thread and does not block other requests.
- Saving a profile solves it right away. After a server restart, it is solved again when it is first needed.
- Target: at most 2 seconds per profile for both modes. The feasibility scripts needed between 0.6 and 3.2 seconds, depending on the variant and the spread.
- The plan for one visit takes a few milliseconds and is calculated on request.

### Endpoints

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/mobile/throw-profile` | Token | Own profile, or `null` |
| PUT | `/mobile/throw-profile` | Token | Create or change the own profile |
| DELETE | `/mobile/throw-profile` | Token | Back to the standard suggestions |

`GET /mobile/me` additionally returns `is_spectator`, so the page can hide the section for guests.

### Match state

`GET /matches/{id}/state` changes as follows if the current player has a profile:

- `checkout_suggestion` contains the personal plan for three darts.
- The new field `checkout_plan` contains the plans for the rest of the visit: darts left → remaining score → text, about 4 KB. Without a profile it is `null`.

Suggestions are shown for remaining scores up to 230, as before.

### Errors

| Case | Behaviour |
|---|---|
| Spectator reads or writes a profile | 403 |
| Value out of range, `strong_sigma` above `sigma`, unknown or duplicate field | 422 |
| The calculation fails while saving | 500; the old profile is kept |
| The calculation fails during a match | Logged; the standard suggestions are shown, the referee is never blocked |

### Live updates

New event `checkout_update` on the match channel of every running match the player takes part in, after saving or deleting a profile.

---

## Mobile

The section "Spielstärke-Profil" on `/mobile/profil` replaces the "Coming soon" placeholder. Spectators do not see it.

- **Two tabs**, "Normale Felder" and "Starke Felder", each with its own slider from 10 mm ("genau") to 60 mm ("ungenau").
- **Dartboard** with 100 simulated throws. The points move with the slider; the random pattern stays the same, so only the spread changes.
- **Tapping the board** changes the target. In the tab "Starke Felder" it also marks the field. Tapping a marked field that is the current target removes the mark. The marked fields are listed below the board as buttons that remove them.
- **Larger tap areas:** the double ring is only about 7 px wide on a phone. Tap zones by distance from the centre: up to 30 mm bull, up to 85 mm single, up to 121 mm triple, up to 150 mm single, beyond that double. Both single areas select the same field.
- **Plain-language result:** "Etwa 5 von 100 Würfen treffen T20", or "die einfache 20" for a single. The tab "Normale Felder" also shows the expected average when always aiming at T20, because most players know their average.
- The strong spread can never be larger than the normal one. If the normal slider moves below it, the strong one follows.
- A new profile starts with 30 mm and 20 mm and no strong fields. Nothing applies until "Speichern" is tapped.
- "Zurück zu Standard-Vorschlägen" deletes the profile after a confirmation. It is only visible if a profile exists.
- While saving, the button is disabled. If saving fails, the input stays and a message appears.

---

## Main Screen

The score entry screen keeps its layout.

- Before the first dart it shows `checkout_suggestion`, as before.
- After each entered dart it looks up the plan in `checkout_plan` by remaining score and darts left. If `checkout_plan` is `null`, it uses the standard tables, as before.
- If a personal plan exists but has no entry for the situation (e.g. after a bust), nothing is shown. The screen never mixes personal and standard suggestions within a visit.
- `checkout_update` reloads only the match state. Darts that are already entered but not confirmed are kept.

---

## Testing

- **Geometry:** field and score for points on every ring and at segment borders; the probabilities per target add up to 1; the bull hit rate matches the exact formula `1 − exp(−r² / 2σ²)`.
- **Solver:** the reference results above; comparison with a simple, slow reference solver for low scores; no plan busts or leaves 1 in double-out; the average number of visits grows with σ for the reference spreads.
- **API:** life cycle of a profile, every error case, changed profile in a running match, doubles with two different profiles, single-out switch, Lightning Round, failing calculation, player without a profile (unchanged behaviour).
- **Frontend:** sliders and their coupling, marking and removing fields, tap areas, saving and failed saving, hidden for spectators, plan after each dart, fallback to the standard tables, live update keeps entered darts.

---

## Feature Branches

| Task | Branch | Content |
|---|---|---|
| 35 | `feature/checkout-solver` | NumPy, geometry, solver, plans |
| 36 | `feature/throw-profile-api` | Table, endpoints, match state, live update |
| 37 | `feature/throw-profile-page` | Profile section on the phone |
| 38 | `feature/personal-checkouts` | Personal plans on the score entry screen |

---

## Out of Scope

- Estimating the accuracy from recorded matches or a throwing test
- Editing profiles on the main screen or for other players
- Taking the opponent or the doubles partner into account
- Different spreads for horizontal and vertical deviation
