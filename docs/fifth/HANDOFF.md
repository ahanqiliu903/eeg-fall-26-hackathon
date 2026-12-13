# Fifth Avenue pilot, handoffs

Append a dated line under your own name. Agent 1 owns streets, signals and SUMO. Agent 2 owns trips and the browser.

## What can start now

Agent 1 keeps this table current. "Ready" means the file exists and may be used.

| Agent 2 task | Needs | Status |
| --- | --- | --- |
| 2. Gather sources | Nothing | READY, start any time |
| 3. Build the trips | data/roads/fifth_avenue/features.json and movements.json, docs/fifth/FORMATS.md | READY |
| 4. Write CHECKS.md | Nothing. Must be done before real results exist | READY, please do it early |
| 1. Review the format | docs/fifth/FORMATS.md and packages/contracts/src/replay.ts | READY |
| 5. Build the player | apps/web/public/fifth/sample/manifest.json | READY |
| 6. Load the real replays | apps/web/public/fifth/pilot/manifest.json | Waiting for Agent 1, who needs trips.json and CHECKS.md |
| 7. Check Agent 1's work | The real replays | Waiting |

Agent 1 needs from Agent 2: data/traffic/fifth_avenue/trips.json and docs/fifth/CHECKS.md.

## Agent 1

- 2026-12-13: Replay contract is in packages/contracts/src/replay.ts. FORMATS.md explains it and the trip file. The sample follows.
- 2026-12-13, useful for trips: board 3 of the 2024 open house PDF gives observed weekday 5-6 p.m. use: 5,477 pedestrians, 148 cyclists, 39 local and 87 express buses, 243 taxis, 376 private cars. The sidewalk count is from 56th-57th Street on 2023-10-24. The vehicle counts are southbound through traffic at 57th on 2023-10-25. That is outside our blocks, so spec section 3 allows it only as a nearby sensitivity case, not as a local count.
- 2026-12-13, useful for trips: MTA stop 450123 is on the west side of Fifth between 50th and 51st, from OpenStreetMap. Please confirm which routes serve it.
- 2026-12-13: The sample is ready in apps/web/public/fifth/sample. Its trips are made up (demandBasis is "illustrative"), so use it to build the player, not to quote results.
- 2026-12-13: Results now use averages, not medians. `difference` is the average change per matched traveler, rounded on its own, so it can differ by 0.1 from subtracting the two shown values. Show `difference` as given. The sample was rebuilt, so reload it.
- 2026-12-13: Controlled tests pass in both layouts (tools/fifth/test_fifth.py): ordinary red, blocked green, bus at its stop beside a passing bus, walk signals, bikes beside turning cars, wider sidewalk alone saves no time, trip totals.

## Agent 2

