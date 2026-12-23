# Lessons Learned — Cycle 5: Personalised Checkout Profiles

## What Went Well

- A small throwaway calculation before the design showed early that pure Python was too slow (up to 36 s per mode) and that some suggestions made no sense. Both were solved before any project code existed
- The clickable mockup led to a better design: singles can be strong fields, too. This was only noticed when trying it out
- All code of the plan was run in a throwaway copy first, so the four tasks went through without surprises
- Two complete simulated tournaments (9 players in singles, 10 in doubles) with random throws and profile changes during matches: 60 matches, no wrong suggestion, no server error
- Test status at cycle end: 548 backend + 250 frontend tests green

## Does It Help?

Simulated legs from 170, double-out, average number of visits (6,000 legs each, ± 0.1):

| Player | Standard table | Personal plan |
|---|---|---|
| 15 mm | 4.70 | 4.61 |
| 25 mm | 9.01 | 8.71 |
| 25 mm, strong fields D16 and 20 (12 mm) | 8.29 | 6.78 |

The benefit is small without strong fields and large with them. Marking the own favourite fields is worth more than setting the slider exactly.

## What Was Difficult / Areas for Improvement

### Passing tests did not prove accuracy

The first set of sample points was too coarse around the bullseye. The hit rates were up to 19 % off for a very large spread, but the test allowed an error of 0.01, which is a lot for a rate of 0.03. Only the comparison with random throws at the end of the cycle showed it. The same check found a rounding error at the border between 5 and 20 that could have stopped the calculation.

**From now on:** use relative tolerances for small probabilities, and compare every calculation with an independent simulation before the first merge, not at the end of the cycle.

### Automated browser checks need a clear signal

Screenshots were taken before the page was ready, and it took several attempts to find out.

**From now on:** let the page report when it is done instead of waiting for a fixed time.

## Still Open

- Not tested yet: a real phone, especially how well the fields on the dartboard can be tapped
- Players with a large spread get unusual targets such as T7 or the bull. This is correct, but it should be explained to the family before the tournament
- CRLF warnings from Git on Windows: a `.gitattributes` file is still missing (noted since Cycle 2)
