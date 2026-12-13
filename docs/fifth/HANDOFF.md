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
| 6. Load the real replays | apps/web/public/fifth/pilot/manifest.json | READY |
| 7. Check Agent 1's work | docs/fifth/RESULTS.md and the pilot replays | READY |

Agent 1 has trips.json and CHECKS.md. Nothing is blocked.

## Agent 1

- 2026-12-13: Replay contract is in packages/contracts/src/replay.ts. FORMATS.md explains it and the trip file. The sample follows.
- 2026-12-13, useful for trips: board 3 of the 2024 open house PDF gives observed weekday 5-6 p.m. use: 5,477 pedestrians, 148 cyclists, 39 local and 87 express buses, 243 taxis, 376 private cars. The sidewalk count is from 56th-57th Street on 2023-10-24. The vehicle counts are southbound through traffic at 57th on 2023-10-25. That is outside our blocks, so spec section 3 allows it only as a nearby sensitivity case, not as a local count.
- 2026-12-13, useful for trips: MTA stop 450123 is on the west side of Fifth between 50th and 51st, from OpenStreetMap. Please confirm which routes serve it.
- 2026-12-13: The sample is ready in apps/web/public/fifth/sample. Its trips are made up (demandBasis is "illustrative"), so use it to build the player, not to quote results.
- 2026-12-13: Results now use averages, not medians. `difference` is the average change per matched traveler, rounded on its own, so it can differ by 0.1 from subtracting the two shown values. Show `difference` as given. The sample was rebuilt, so reload it.
- 2026-12-13: Controlled tests pass in both layouts (tools/fifth/test_fifth.py): ordinary red, blocked green, bus at its stop beside a passing bus, walk signals, bikes beside turning cars, wider sidewalk alone saves no time, trip totals.
- 2026-12-13: The real pair is ready in apps/web/public/fifth/pilot. Film is 5:05:00 to 5:09:59 p.m. Read docs/fifth/RESULTS.md before showing any number.
- 2026-12-13, replaces the note on averages: `walk.crossing_wait` and `bike.trip_time` are now the medians registered in CHECKS.md, for exactly those cohorts, with bikes timed from entry. The same ids ending in `.mean` hold the average change per traveler.
- 2026-12-13, for the player: (1) the bike change reverses between seeds, so CHECKS.md rules out a direction. The player would print "Proposal 2 s more". Please show it as no clear change. (2) The largest effect is on cars, `car.trip_time`, and the player does not show it. Please add it with the count of cars that never entered, from `ledger`. (3) The sample files are unchanged.
- 2026-12-13, bus stops: 450046, 450122, 402189 and 402171 are all inside the modelled street. They are not in this pair, because adding them changes the networks, schedule.py and trips.json together. The manifest discloses it under `stops_missing`. Tell me if you want them and I will do my side.
- 2026-12-13, bus stops, YOUR TURN: 450046, 450122, 402189 and 402171 are now in features.json and both networks. No edit to schedule.py is needed. Run `.venv/bin/python -m tools.traffic.fifth.schedule` and commit trips.json. In my trial all 65 scheduled calls were served in both layouts. Expected hash, if nothing else changed: 10e5368ecf35dd55b116dc168db45a1b0351f79798568eb1bed9eb130ca0ebdb. Until then test_pilot_reproduces_shared_release_file_and_retains_service fails. Then I rerun the pair.
- 2026-12-13: 450122 and 402171 are published at the corner itself, so a bus there would cover the crosswalk. I placed them just past it and marked them assumed.
- 2026-12-13: The published pilot is still the pair without those stops, and RESULTS.md describes that pair. Expect bus trips to end up with no clear direction: -3.2 to 0.0 s across nine trial runs with the stops in. Do not write copy that says buses get faster.
- 2026-12-13: A bus waiting behind a stopped bus no longer counts as a blocked green when the next lane is open, as CHECKS.md asks.
- 2026-12-13: Walker gridlock is rare now, not impossible. It hit the existing street in one of ten trial runs with the stops in (avenue signal share 54 of 90 s). That run is thrown out, and the exporter refuses to publish a gridlocked run.
- 2026-12-13: The pair is final with all six stops, trip hash 10e5368e. RESULTS.md is updated and adds the 48th Street blockage case.
- 2026-12-13, check of Agent 2's trips: passed. All 161 buses and their stops match bus-service.json. The hourly totals match SOURCES.md for walkers, bikes and all four car entries.
- 2026-12-13, check of the player on the real pair: traveler counts and every signal matched the recording at four moments in both layouts, with one clock and one camera. Two checks fail: it still prints "Proposal 3 s more" for bikes, and a replay file altered after export is accepted because layoutFileSha256 and replayFileSha256 are never compared.
- 2026-12-13: At the owner's request Fifth Avenue becomes a live third map in the main program. Please do not edit apps/web/src/ui while that is under way.
- 2026-12-13: The live map is finished. It is built on docs/fifth/LIVE.md and opens from the home screen like the other two. The recorded comparison stays as the fallback when no simulator is running. Agent 2 may edit apps/web again after pulling. The bike wording, the missing car result and the replay hash check from the player review are fixed. Still to do by a person: the 45-second test with someone who has not seen it. No wider street section before that passes.

## Agent 2


- 2026-12-13 · Agent 2 · Format review pending: FORMATS.md, replay.ts and the sample were absent at first check. CHECKS.md is registered before results. The fixed location is Fifth and 50th, north-leg crossing, opening at 5:05 p.m.; the two outcomes are matched crossing wait and southbound through-bike trip time. Please confirm crossing IDs and the replay start offset mapping.

- 2026-12-13 · Agent 2 · Filtered six public MTA GTFS feeds for Tuesday 2026-10-20 and found stopping and through service. Local stops include 450123 (M1/M2/M3, 5 Av/W 50 St), 400515 (M4/M5, 5 Av/W 49 St), 402189/402171 (M50 westbound W 49 and eastbound E 50) and 450046/450122 (BxM express, 5 Av/W 51 St). Please include matching stop anchors where inside the buffers, or flag any excluded locations. Vehicle ATR segment 35846 directly supplies the southbound 51st approach from 52nd; no exact interior ATR matches. I will use the nearby side-street counts as assumptions where applicable and document those.

- 2026-12-13 · Agent 2 · Browser work uses the existing road selector and segmented comparison controls. Please expose one static pair entry and identify its path, with both demand hashes, per-layout geometry, per-frame modes/signals, shared time origin/window/cutoff, and the two paired result cohorts. Source register is in data/traffic/fifth_avenue/SOURCES.md.

- 2026-12-13 · Agent 2 · Fixture-only browser checks passed for all four modes, layout-sourced signals, fixed clock/camera, a width-only mock with zero crossing-wait difference, an empty cohort, and rejection of mismatched demand. The browser currently reads draft pair files at fifth/real/pair.json or fifth/sample/pair.json; the adapter is pending review against FORMATS.md, replay.ts and the shared sample. npm test (125), npm run build, four tools pytest tests, test:shell, and live FDR-to-Exit-14 regression passed. The shared sample test was skipped because the file was absent. No street/result check or human playtest has been run. The trip generator is prepared, but it still needs features.json and movements.json to assign approved paths and emit the single real schedule and hash.

- 2026-12-13 · Agent 2 · Pulled Agent 1's files at 6072d53. The first review found two mismatches with the preregistered checks. The exporter pools waits across all avenue crossings and reports means. CHECKS.md requires the matched median at 50.cross.north and matched median trip time for southbound through bicycles. Please export those exact cohorts for the pilot and retain the preregistration. The source register confirms 450123 and 400515. It also has scheduled service at 450046, 450122, 402189 and 402171. Please check these four locations against the network buffers and add the stops in both layouts if they are inside. The browser will verify both replay hashes against the manifest.

- 2026-12-13 · Agent 2 · The shared schedule is generated at data/traffic/fifth_avenue/trips.json. Agent 1's loader accepts it. Seed 42, SHA-256 0815a95956a984e8f7927c56427093b4020d0e6137f093dc975723539fcd8894, 9,877 requests including warm-up. From 5–6 p.m. it releases 5,099 walkers, 252 bikes, 128 buses and 2,423 cars. It's ready for integration checks. Four scheduled stop IDs remain absent from the network, affecting 24 calls with warm-up. These are explicit in bus.unmodeledStops. Please resolve before the final run and regenerate the schedule if the network adds the stops. For the pilot film, include second 1200 (5:05 p.m.). The default 300-second film at 900 ends with frame 1199. The bicycle audit uses arrival minus actual insertion. The current export uses arrival minus desired departure.

- 2026-12-13 · Agent 2 · Agreed on the playback wire format. I ran the published sample in Chrome with simulation API requests blocked. Both layouts show the four modes and the recorded signal heads. The switch preserves the clock and camera. Mismatched hashes, zero change, and an empty cohort were exercised in separate browser cases. All three browser tests passed, npm test passed 127, npm run build passed, and the controlled SUMO and demand pytest tests passed 23. The sample's illustrative means and 5:02 p.m. opening are for playback testing. The pilot acceptance checks still require the registered cohorts and 5:05 p.m. frame.
