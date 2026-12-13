# Fifth Avenue 49th to 51st, the real pair

One paired SUMO run, 2026-12-13. Simulated, not observed. Both layouts use the same 9,877 trips, seed 42 and the same
assumed signal plan. Trip hash 10e5368ecf35dd55b116dc168db45a1b0351f79798568eb1bed9eb130ca0ebdb.
Results cover travelers who asked to leave between 5 and 6 p.m. Trips stop at 6 p.m. and the run ends at 6:15 p.m.

| Result | Existing | Proposal | Change | Matched of requested |
| --- | --- | --- | --- | --- |
| Clear walking path, each side (design) | 15 ft | 21.8 ft | +6.8 ft | |
| Roadway to cross (design, partly derived) | 54 ft | 39.4 ft | -14.6 ft | |
| Wait to cross Fifth at 50th, north side, median (registered) | 24.0 s | 25.0 s | +1.0 s | 425 of 425 |
| Same, average | 28.2 s | 28.2 s | 0.0 s | 425 of 425 |
| Bike trip along Fifth, median (registered) | 137.5 s | 140.5 s | +3.0 s | 252 of 252 |
| Same, average | 135.6 s | 139.6 s | +4.0 s | 252 of 252 |
| Walking trip, average | 278.3 s | 280.4 s | +2.1 s | 5,099 of 5,099 |
| Bus trip, average | 78.4 s | 77.3 s | -1.1 s | 128 of 128 |
| Car trip, average | 64.5 s | 451.4 s | +387.0 s | 2,186 of 2,423 |

## Does the direction hold?

Change from existing to proposal in nine paired runs: six seeds, the avenue's share of the signal at 46 of 90 seconds,
no green wave, and a quarter fewer cars. A tenth run, with a 54-second share, is left out because walkers in the existing
street locked together.

| Result | Smallest to largest change | What may be said |
| --- | --- | --- |
| Crossing wait, median | -1.0 to +1.0 s | Little or no change |
| Bike trip, median | -1.2 to +6.2 s | No direction. The sign changes between runs |
| Walking trip, average | +1.6 to +2.1 s | Little or no change, under 1% |
| Bus trip, average | -3.2 to 0.0 s | No clear change |
| Car trip, average | +166 to +427 s | Much longer in every run |

## When traffic ahead is held back

Two more pairs, seed 42, with the avenue's green at 48th cut short in both layouts. This is the blockage case in CHECKS.md.

| Green kept at 48th | Bike trip, median | Bikes matched | Car trip, average | Cars never in, proposal |
| --- | --- | --- | --- | --- |
| Full (published pair) | 137.5 to 140.5 s | 252 of 252 | 64.5 to 451.4 s | 227 |
| First 30 s of the cycle | 194.2 to 173.5 s | 252 of 252 | 76.4 to 528.5 s | 610 |
| First 20 s of the cycle | 726.5 to 185.0 s | 141 of 252 | 114.1 to 268.3 s | 916 |

When cars queue, a bike in the existing street queues with them and a bike in the proposal does not. This is one seed per
case, and the last row drops many travelers who never finished, so it shows the mechanism and not a size.

## Read the car result with care

- The proposal has one general lane where the existing street has three. The run keeps every car trip. Nobody changes
  route, time or mode, which real drivers would.
- 227 of the 3,027 cars requested, warm-up included, never got in before 6:15 p.m., and 10 were still on the street.
  They are missing from the average, so it understates the delay.
- The line from the north reaches the edge of the modelled street, so its real length is unknown.
- With a quarter fewer cars every car got in, and the average change was +166 s.

## Trip accounting

| Mode | Requested | Existing: arrived | Proposal: arrived | Proposal: still on street | Proposal: never entered |
| --- | --- | --- | --- | --- | --- |
| Walk | 6,374 | 6,374 | 6,374 | 0 | 0 |
| Bike | 315 | 315 | 315 | 0 | 0 |
| Bus | 161 | 161 | 161 | 0 | 0 |
| Car | 3,027 | 3,027 | 2,790 | 10 | 227 |

At 6 p.m. 418 cars had not yet entered the proposal, and none were waiting to enter the existing street. All 65 scheduled
bus stops were served in both runs. No vehicle collisions, teleports or emergency stops. Side-street lines on 49th and
51st reach the edge in both. Running the export twice gives identical files.

## Changed after the first run

The first run showed walking 327 s faster in the proposal. It was false. Opposing walkers locked together at corners of
the existing street and stayed stuck, at about 8 people per minute per meter of sidewalk. Walkers in both layouts now
use lanes 0.5 m wide and leave a third of the width to people coming the other way. That setting was chosen because it
prevented the gridlock in 12 of 12 trial runs. It has since happened once more, in the tenth run above, so the exporter
refuses to publish a gridlocked run.

## Not covered

- Signal timing is assumed. Nothing here was checked against a measurement of the street.
