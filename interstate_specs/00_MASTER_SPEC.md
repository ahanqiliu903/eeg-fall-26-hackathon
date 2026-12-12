# INTERSTATE — Master Project Specification

**Status:** Hackathon build plan, December 2026. **Owner:** Orchestrator. **Product:** a top-down, zoomable, 3D microscopic highway traffic sandbox on an actual North Jersey road network. **Visual reference:** user-supplied Cities: Skylines images; not an instruction to reproduce proprietary assets.

## One-sentence pitch
Pick a real interchange, watch simulated weekday traffic stream through it, trigger ridiculous incidents or close lanes, then see and measure the cascading consequences in a synchronized alternative universe.

## Targets and success
- **Grand Prize:** credible simulation + identifiable physical traffic phenomena + live control, not just traffic-themed animation.
- **Vert UI/UX:** clean Cities: Skylines-like isometric/top-down view, orbit/zoom, clear incident controls, overlays and a legible status timeline.
- **Netlify:** polished playable frontend deployed there; avoid running an always-on SUMO server in Netlify Functions.
- **String (conditional):** source and normalize documented public road/traffic/closure information; only claim track fit when retrieval actually powers the game.
- Optional Whop only if a legitimate product use arises. Do not prioritize Bilt, Peri, or artificial monetization.

### Three-minute video (180 sec)
1. **0:00–0:20:** start on a recognizable EWR / NJ Turnpike interchange from an aerial isometric angle; zoom in to individual cars.
2. **0:20–0:45:** advance from off-peak to a weekday rush using date/time controls; show demand rise and cars-only vs all-vehicles lanes.
3. **0:45–1:15:** click to close a lane or overturn a truck; cars brake, merge and a queue forms.
4. **1:15–1:45:** X-Ray overlay reveals congestion propagating upstream; optional single hard brake shows a shock wave.
5. **1:45–2:30:** synchronized Parallel Universes; baseline vs lane closure or incident, same vehicle demand and seed.
6. **2:30–3:00:** show queue length, completed-trip travel time, throughput, recovery; optionally trigger obviously fictional black-swan aircraft obstruction for an entertaining final beat.

## Scope boundaries — non-negotiable
**Play area:** a controlled, cropped network centered on NJ Turnpike I-95 Interchange 14 near Newark Liberty International Airport (EWR) and the I-78/NB-HCE connection. Include a meaningful south approach segment, the Exit 14 branch network, west I-78 local/express approaches, and short eastern extension. **No other drivable street network** in v1; EWR airport terminals/runways, Port Newark, bay, rail and other roads are scenic geometry ONLY. Required upstream/downstream boundary portals preserve vehicles where roads leave the crop. Use truthful route names and directional signage when verified.

**Avoid:** citywide traffic, procedural full airport, construction gameplay, multiplayer, chatbots, realistic collision dynamics, high fidelity weather/plane physics, generalized map import UI, full road surgery, data purchased without approval, precise claims about actual December 2026 traffic.

## Verified geographic constraints / road truth
- I-95 Turnpike mainline uses separate **inner Cars Only** and **outer All Vehicles** carriageways in each direction south of Interchange 14, but lane counts and connectivity vary near ramps: do not extrapolate an endless uniform 4-roadway strip.
- **Interchange 14 joins I-95, I-78 and Newark Bay–Hudson County Extension (NB-HCE)**. The eastbound approach to the toll plaza has **8 approach lanes** according to the NJTA report: 3 I-78 express, 2 from US 1&9/Port St entrance ramps, and 3 local (check page 15 figure/text for precise third component). This project does not simulate US 1&9 as a drivable network, but can represent inflow as boundary portals.
- Eastbound, beyond the toll plaza, **2 lanes continue toward NB-HCE**, **2 connect to northbound I-95**, **1 connects to southbound I-95** (these are selected ramp movements, not a statement that these are the only possible connections).
- Westbound, after the plaza, traffic separates into **3 I-78 local lanes**, **2 I-78 express lanes**, and **1 lane toward US 1&9 northbound**; some feeder/ramp approach branches have varying counts.
- Official traffic analysis reports **2021 peak-hour NB-HCE between Exits 14 and 14A**: eastbound 4,533 veh/h AM and 3,852 PM; westbound 3,640 AM and 3,569 PM. **These are NB-HCE segment observations, NOT total I-95 mainline volumes, and not 2026 readings.**
- Mainline number-of-lanes and geometry must be validated against OSM imagery/lane tags and official diagrams; where unclear record explicit ASSUMPTION in `data/road_provenance.json`.
- NJ Turnpike south of Exit 14 has a specific outer-roadway HOV restriction during some weekday peak hours. Leave HOV policy out of MVP unless independently verified and correctly encoded. See NJ Admin Code 19:9-1.24.

**Primary references:**
1. NJTA 2025 Traffic Analysis Appendix B: https://www.njta.com/media/8875/appxb_traffic_2025-04-18-1.pdf (sections 3.2.1–3.2.2; Figures 3-1 and 3-2)
2. NJTA 2025 EIS: https://www.njta.com/media/8873/final-eo215-eis.pdf (Section 3.7; Table 3.7-8)
3. NJDOT traffic counts: https://data.nj.gov/Transportation/Traffic-Counts-Data/c74r-6c8d
4. NJDOT traffic monitoring: https://nj.gov/transportation/refdata/gis/arcgis.shtm
5. NJTA project FAQ / changing planned upgrades: https://nbhce.njta.gov/faq/
6. SUMO docs: https://sumo.dlr.de/docs/TraCI/ and https://sumo.dlr.de/docs/

## Architecture decision
**Hybrid browser experience, server-native simulation.** Keep React as visual/game UI, move physics to **Eclipse SUMO** (headless, Python orchestration) rather than rewriting microscopic traffic physics in JS. The authoritative engine must not depend on client FPS. In development run local `docker compose up`; hosted demo uses a persistent Python container on a suitable container host and Netlify for static frontend. Do not assume Netlify Functions can run long-lived SUMO/WebSocket sessions.

| Layer | Recommended stack | Why |
|---|---|---|
| Frontend | Vite + React + TypeScript + React Three Fiber / Three.js + drei; Zustand for client UI | browser-native 3D pan/orbit/zoom, instancing for many cars; no full Unity build |
| Map geometry | Preprocessed OSM extract -> SUMO `.net.xml` + `road_scene.json` meshes; optional MapLibre basemap under 3D scene | authoritative road alignment, stable offline scene; avoid mismatched 2D and 3D coordinates |
| Simulation | SUMO `libsumo` or TraCI via Python 3.12; step 1 second initially; IDM/Krauss and LC2013 configured in SUMO | tested vehicle flow physics, per-class access rules |
| Control API | FastAPI with WebSocket streaming + REST scenario management | multiple live UIs; deterministic commands and metrics |
| Data | GeoJSON, CSV/Parquet, versioned JSON provenance, static baked scene | no DB needed for demo; later Postgres/PostGIS |
| Test | pytest for engine/data, Vitest for UI contracts, Playwright smoke, scenario metric assertions | catch animations that do not match engine |
| Delivery | Netlify frontend, Docker container backend; environment-driven endpoint | clean deployment and reproducible local setup |

**Performance constraints:** Default game clock = 1 wall minute / 1 simulated hour (60x), with 1x, 2x, pause and slower mode if needed. **This is a target, not a guaranteed physical simulation rate.** Benchmark at rush-hour demand; adaptive chunked stepping + snapshot interpolation, with a clear 'simulation catching up' indicator instead of silently dropping vehicle physics. Cars rendered at ~30/60 FPS from 5–15 Hz server snapshots; don't send a WebSocket message per vehicle. SUMO default 1s steps; step cannot be arbitrarily enlarged without affecting physics.

## Feature priority
- **P0:** actual recognizable road network, 3D camera/meshes, animated vehicle flow, clock, distinct vehicle permissions (car only versus mixed), time-of-day patterns, lane blockages, manual rollover, accurate state/metrics.
- **P1:** Traffic X-Ray overlay, hard-brake shock wave, baseline-vs-intervention parallel universes under same schedule/seed.
- **P2:** 1–2 clearly fictional black swan incident presets (tree fall and near-EWR aircraft obstruction): short *non-graphic* environmental animation; model consequence as closures and reopening, not aircraft physics.
- **P3 after hackathon:** import arbitrary locations, scenario marketplace, advanced ramp editing, richer demand calibration and fleet classes.

## Event engine
All events share `{id, type, startSimTime, durationSec, affectedLaneIds, severity, seed, fictional, provenance}`. Canonical event types: `LANE_CLOSURE`, `TRUCK_ROLLOVER`, `HARD_BRAKE`, `FALLEN_TREE`, `AIRCRAFT_OBSTRUCTION`, `CLEAR`. The last is hypothetical, never a factual EWR event. The engine owns capacity/closures, frontend owns presentation. All perturbations must be deterministic for a fixed seed.

## Demand and scientific honesty
Start from **measured site/segment/period counts** when available, derive directional and per-class flows using labeled assumptions, calibrate against official peak counts. Build weekday 07–09 and 16–19 peaks, weekend difference, and defined overnight minima. Freeze a deterministic OD/vehicle-release schedule before A/B branching. For comparisons, show **no-change baseline** and interventions under same schedule and random seed; rerouting may diverge appropriately after edit. Metrics: served trips, network entries, exits, average travel time of COMPLETED trips with sample count, average delay vs free-flow, mean speed, max queue (vehicle count or meters), throughput over explicit window. At the edge of finite network, avoid showing 'zero congestion' merely because vehicles cannot spawn; track **unmet demand/backlog at portals**.

## Shared contracts (orchestrator creates first)
`packages/contracts/src/types.ts` + mirrored Pydantic schemas in `services/sim/app/contracts.py`:
- `RoadScene { version, originLatLon, metersPerUnit, roadSegments[], lanes[], portals[], scenery[] }`;
- `VehicleState { id, class, laneId, x, y, yaw, speedMps, lengthM }`;
- `SimulationSnapshot { scenarioId, simTimeISO, simSec, speedTarget, vehicles[], laneState[], metrics, events[] }`;
- `SimulationCommand { commandId, scenarioId, type, payload, issuedAt }`;
- `ExperimentDefinition { baseScenarioId, seed, odScheduleHash, changes[], forkSimSec }`;
- `ProvenanceRecord { sourceUrl, dateRetrieved, sourcePeriod, location, quality: observed|estimated|synthetic, assumptions[] }`.
- API endpoints: `GET /health`, `GET /api/scenes`, `POST /api/sessions`, `POST /api/sessions/{id}/command`, `GET /api/sessions/{id}/metrics`, `WS /ws/sessions/{id}`. Specify coordinate units meters and lanes with stable IDs.

## Agent ownership / parallel execution
All agents must **read this file** plus their role spec before coding. Each subagent edits only its owned paths. Coordinator commits contracts/skeleton first then runs agents in parallel; no shared `package.json` edits without coordinator approval. Agents submit commits with tests and a brief integration note. See `01`–`06` briefs. Orchestrator resolves merges and owns cross-module decisions.

| Agent | Exclusive ownership | Deliverable |
|---|---|---|
| A Map/Geo | `tools/geo/`, `data/roads/`, `data/provenance/` | source-backed drivable network and aligned render scene |
| B Engine | `services/sim/` except contracts | SUMO sessions, clock, vehicle behavior, reproducible events |
| C Data | `tools/traffic/`, `data/traffic/` | calibrated, provenance-labeled time-of-day release schedule |
| D 3D | `apps/web/src/scene/`, `apps/web/src/render/` | pan/zoom/orbit, car instancing, scene meshes and overlays |
| E UI/UX | `apps/web/src/ui/`, `apps/web/src/styles/` | menu, controls, timeline, metrics, UX; presentation only |
| F Integration/Security | `infra/`, `tests/integration/`, `.github/`, root project files by coordinator | deploy, smoke tests, secrets/security, build workflow |

## Suggested model allocation (do not depend on exact brand labels)
**Highest reasoning models** (Claude Opus 5.5 medium/high or your strongest available Codex GPT-6.1/6 high) for **Agent A geography topology, Agent B SUMO, coordinator architectural integration, and C calibration**. **Fast capable coding models** (Claude Sonnet class / Codex GPT-6 Sol or 6.1 Sol / whichever coding tier you have) for **Agent D R3F, E UI, F test/infra**. Have a *different* strong model review SUMO ↔ geometry ↔ metrics, not just its own work. Don't assume names imply capability hierarchy; benchmark with a small concrete test. Use repo commits and tests, not conversation memory, for handoff between Claude and Codex. See `07_MODEL_ASSIGNMENTS.md`.

## Security minimum (every agent follows)
- `.env.example` contains placeholders only; `.env`, tokens, cookies, proxy credentials, dumps, and personal uploads ignored via `.gitignore`.
- **Never put String/Massive/provider keys in browser code or `VITE_*`**. Only backend can call providers. Mask secrets in logs and error payloads.
- Restrictive CORS to exact Netlify/local development origins; check session authorization or use non-sensitive disposable demo sessions with unpredictable IDs and rate limits. WebSocket origin validation.
- Validate all JSON with Pydantic/Zod; cap count of vehicles, replay duration, scenario size, command rate, uploaded file sizes. No arbitrary URL fetch from users (SSRF). No shell commands constructed from client input.
- Honor external data licenses, rate limits, TOS; record attribution; no precise personal location or PII necessary for MVP. Use seeded test agents, not real driver data.
- Use dependency lockfiles, automated secret scanning (`gitleaks` if available), and GitHub branch protections as feasible. Do not ask subagents to expose credentials in prompts.

## Acceptance gate
- A clean install boots web and simulation backend from README. Default scene load visible without external paid API.
- Road network visually resembles Exit 14 and has meaningful directed ramps; car-only section excludes trucks/buses in *engine*, not just the mesh.
- Time changes demand; cars actually slow/merge behind a blocked lane; removal restores capacity.
- A/B same random seed + identical intervention yields stable results; baseline and intervention metrics use same measurement windows and units.
- X-Ray derives from true engine lane speeds/density; UI zoom works smoothly; no unrealistic fixed sprite motion at constant speeds.
- All number labels state historical observation vs modeled estimate; no fake 'live traffic' claim.
