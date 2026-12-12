# Agent B — Simulation, Time and Incidents

**Read `00_MASTER_SPEC.md` first. Own:** `services/sim/app/**` except `contracts.py`, `services/sim/tests/**`, `services/sim/Dockerfile`. **Recommended:** most capable reasoning/coding model (Opus 5.5 medium/high or strong Codex with high effort).

## Mission
Build authoritative microscopic traffic behavior in headless SUMO, exposed as reproducible simulation sessions. Cars must move because physics and route decisions change, not because animation timers translate sprites.

## Tasks
1. Boot scene from `data/roads/turnpike14.net.xml`, validate required SUMO version and network existence; provide a minimal fallback test network only for unit tests.
2. Support per-type parameters: passenger, bus, HGV/truck. Use documented SUMO car-following and lane-changing models; enforce lane restrictions. Choose safe limits/acceleration/braking heterogeneity using seeded class distributions.
3. Create simulated date/time at start `2026-12-12T00:00:00-05:00` or configurable local timezone `America/New_York`; avoid DST offset assumptions for all dates. Time step 1 simulated sec initial; default **60x** target, 2x **120x**, pause, and a slow mode if performance fails. Streams interpolable snapshots 5–15 Hz.
4. Consume a precomputed immutable vehicle-release/OD plan from C, preserve queue at inlets when lane capacity prevents insertion; don't drop blocked demand invisibly.
5. Implement `LANE_CLOSURE` and `CLEAR` (select lane, partial segment where supported) plus `TRUCK_ROLLOVER` as stationary obstruction. Vehicles adapt/merge safely, incident has simulated duration and can be cleared. Implement `HARD_BRAKE` on selected vehicle as a short constrained deceleration; never force physically impossible collisions for spectacle.
6. `FALLEN_TREE`, `AIRCRAFT_OBSTRUCTION` map to scripted lane/segment closures with separate frontend VFX. The latter always marked fictional; no graphic scene or claimed real incident.
7. `Parallel Universes`: fork scenario from deterministic initial conditions/sim checkpoint if practical; otherwise restart two independent SUMO processes from same OD schedule/seed, run synchronized; ensure event difference is the only planned input change. Expose performance cost clearly.
8. Compute lane speed/density/occupancy, queue, completed travel times, exits, entries and unmet source demand. Metrics must name measurement window, denominator and sample count, avoiding transient throughput exaggeration.
9. REST/WS implementation per contracts; size-cap snapshots, compress or downsample when necessary, support clean session termination and process cleanup.
10. Bench with 300, 600 and 1000 active vehicles; report actual simulated-seconds per wall-second on target hardware. Tune batch stepping/libsumo if TraCI calls bottleneck.

## Tests
- Trucks never appear in restricted cars-only carriageways.
- Fixed seed leads to identical baseline outputs (tolerance explicitly documented).
- All queued traffic is either inserted eventually or counted as unmet demand.
- Lane closure slows/restricts traffic in realistic test; clear restores throughput eventually.
- 60x target performance measured, not asserted without benchmark.
- Snapshots timestamp-monotonic, yaw/lane references valid.

**No edits** to root configs, UI, data assets, or shared contracts without coordinator approval.
