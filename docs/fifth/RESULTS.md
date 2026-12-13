# Fifth Avenue 49th to 51st, first real pair

One paired SUMO run, 2026-12-13. Simulated, not observed. Both layouts use the same 9,877 trips, seed 42 and the same
assumed signal plan. Trip hash 0815a95956a984e8f7927c56427093b4020d0e6137f093dc975723539fcd8894.
Results cover travelers who asked to leave between 5 and 6 p.m. Trips stop at 6 p.m. and the run ends at 6:15 p.m.

| Result | Existing | Proposal | Change | Matched of requested |
| --- | --- | --- | --- | --- |
| Clear walking path, each side (design) | 15 ft | 21.8 ft | +6.8 ft | |
| Roadway to cross (design, partly derived) | 54 ft | 39.4 ft | -14.6 ft | |
| Wait to cross Fifth at 50th, north side, median (registered) | 24.0 s | 25.0 s | +1.0 s | 425 of 425 |
| Same, average | 29.2 s | 28.6 s | -0.5 s | 425 of 425 |
| Bike trip along Fifth, median (registered) | 138.5 s | 140.5 s | +2.0 s | 252 of 252 |
| Same, average | 136.6 s | 140.0 s | +3.3 s | 252 of 252 |
| Walking trip, average | 277.6 s | 279.2 s | +1.6 s | 5,099 of 5,099 |
| Bus trip, average | 71.5 s | 69.2 s | -2.3 s | 128 of 128 |
| Car trip, average | 65.2 s | 451.1 s | +386.0 s | 2,188 of 2,423 |

## Does the direction hold?

Change from existing to proposal in ten paired runs: six seeds, the avenue's share of the signal at 46 and 54 of 90
seconds, no green wave, and a quarter fewer cars.

| Result | Smallest to largest change | What may be said |
| --- | --- | --- |
| Crossing wait, median | -1.0 to +1.0 s | Little or no change |
| Bike trip, median | -1.0 to +6.0 s | No direction. The sign changes between runs |
| Walking trip, average | +1.6 to +1.9 s | Little or no change, under 1% |
| Bus trip, average | -4.3 to -1.2 s | Slightly shorter in every run |
| Car trip, average | +99 to +429 s | Much longer in every run |

## Read the car result with care

- The proposal has one general lane where the existing street has three. The run keeps every car trip. Nobody changes
  route, time or mode, which real drivers would.
- 225 of the 3,027 cars requested, warm-up included, never got in before 6:15 p.m., and 10 were still on the street.
  They are missing from the average, so it understates the delay.
- The line from the north reaches the edge of the modelled street, so its real length is unknown.
- With a quarter fewer cars every car got in, and the average change was +99 s.

## Trip accounting

| Mode | Requested | Existing: arrived | Proposal: arrived | Proposal: still on street | Proposal: never entered |
| --- | --- | --- | --- | --- | --- |
| Walk | 6,374 | 6,374 | 6,374 | 0 | 0 |
| Bike | 315 | 315 | 315 | 0 | 0 |
| Bus | 161 | 161 | 161 | 0 | 0 |
| Car | 3,027 | 3,027 | 2,792 | 10 | 225 |

At 6 p.m. 420 cars had not yet entered the proposal, and none were waiting to enter the existing street. No vehicle
collisions, teleports or emergency stops in either run. Side-street lines on 49th and 51st reach the edge in both.

## Changed after the first run

The first run showed walking 327 s faster in the proposal. It was false. Opposing walkers locked together at corners of
the existing street and stayed stuck, at about 8 people per minute per meter of sidewalk. Walkers in both layouts now
use lanes 0.5 m wide and leave a third of the width to people coming the other way. That setting was chosen because it
prevented the gridlock in 12 of 12 trial runs, and the settings tried without 0.5 m lanes did not. A test guards against it.

## Not covered

- 24 scheduled bus calls at stops 402171, 402189, 450046 and 450122 are not modelled. Those buses pass without stopping.
- Signal timing is assumed. Nothing here was checked against a measurement of the street.
