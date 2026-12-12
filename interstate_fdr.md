# INTERSTATE — FDR Drive / Lower Manhattan Scenario

**Type:** Additive implementation brief for existing INTERSTATE repository  
**Status:** Hackathon expansion / optional second demo map  
**Read first:** `interstate_specs/00_MASTER_SPEC.md`, `01_AGENT_GEO_ROADS.md`, `02_AGENT_SIM_ENGINE.md`, `03_AGENT_TRAFFIC_DATA.md`, `04_AGENT_3D_RENDERER.md`, `05_AGENT_PRODUCT_UI.md`, `06_AGENT_INTEGRATION_SECURITY.md`  
**Important:** Do not replace or regress the completed NJ Turnpike / Exit 14 scene. Both scenarios must use the same simulator contracts, renderer, event engine, controls and A/B comparison UI.

## 1. Goal and success condition

Add a **playable, top-down 3D FDR Drive scenario from the Battery Park Underpass / South Street waterfront north to the Williamsburg Bridge / Houston Street vicinity**, recognizable to a New York audience. Keep the main FDR roadway and the most important entrance/exit connectors drivable; render surrounding Manhattan streets, river, bridge structures, iconic buildings and Brooklyn skyline as optimized scenery.

**Success =** user selects `FDR Drive — Lower Manhattan` from a home-menu road selector, sees a distinctly Manhattan scene, zooms from aerial view to individual vehicles, runs actual traffic through the correctly connected FDR ramps, closes lanes / introduces an incident, observes congestion, and switches back to `NJ Turnpike — EWR` without restarting the app or breaking saved sessions.

This is a **second map/scenario**, not a new engine or a complete NYC city simulator. Graphics are stylized and low-poly, based on Cities: Skylines-like legible road geometry (not copied assets).

### Recommended demo framing

- 0:00–0:12: Road-selection menu displays **two real maps** — NJ Turnpike EWR and FDR Lower Manhattan. Select FDR; camera glides down over East River / Brooklyn Bridge.
- 0:12–0:30: Orbit/zoom into real vehicle flow, show waterfront, stacked viaduct and bridge approaches, inspect a verified FDR exit.
- 0:30–1:00: Fast-forward to weekday rush hour; demand increases according to labeled NYC data-derived profiles.
- 1:00–1:35: Close a lane at a merge or trigger an overturned-car incident. Traffic X-Ray displays a growing queue.
- 1:35–2:15: Alter lane count, or compare the same blockage to baseline in Parallel Universes; show reproducible queue/throughput change.
- 2:15–3:00: Switch to the NJ Turnpike for 10 seconds to show multiple playable geographies, then finish with measured results and a clean skyline shot. Or reverse the map order if the EWR scenario performs better.

## 2. Geographic boundaries and factual road topology

### Playable corridor

- **South end:** FDR/Battery Park Underpass connection to West Street / South Street area. A **simulation boundary portal** represents vehicles entering/leaving the underpass. Do **not** conflate this underpass with the separate Hugh L. Carey (Brooklyn–Battery) Tunnel.
- **Mid-corridor:** South Street viaduct and South Street Seaport waterfront; Brooklyn Bridge approaches; Manhattan Bridge-adjacent FDR frontage/ramps.
- **North end:** Grand Street/Williamsburg Bridge area, optionally extending toward Houston Street solely to include the **northbound Exit 5** and a clean terminal portal. Capture the endpoints based on OSM topology, not an invented fixed bounding box.
- **No city-street traffic simulation** beyond short ramp stubs and optional turnarounds needed for topological validity. Each exit feeds a defined **sink**; each relevant on-ramp is a **source**. The bridges may extend visibly across the East River, but do not simulate Brooklyn local streets.

### Verified connections / directionality to preserve

| Location | Grounded connection and modeling instruction |
|---|---|
| Battery / South Street | South boundary via FDR/Battery Park Underpass; Exit 1 / South Street connections are direction-dependent. Validate from OSM and dated authoritative diagrams. |
| Brooklyn Bridge | **Northbound FDR Exit 2** connects to Brooklyn Bridge / Civic Center approaches. Model only verifiable ramp stubs and a Brooklyn Bridge-bound destination sink; the bridge itself is a landmark and optional continuation segment. Do not invent a symmetric southbound Exit 2. |
| Manhattan Bridge | **Southbound FDR Exit 3**, signed **South Street / Manhattan Bridge**; **northbound entrance** from South Street/Manhattan Bridge area per NYC DOT Lower East Side waterfront report. Route via actual service-road / feeder geometry; do not draw an imaginary flyover directly from FDR onto the Manhattan Bridge deck. |
| Williamsburg Bridge / Grand Street | **Southbound Exit 4** serves **Grand Street**, connecting toward the Williamsburg Bridge through the service-road/street system; a related **southbound entrance** is documented. The bridge is **not** a simple direct freeway-to-freeway ramp from FDR. |
| Houston Street / Williamsburg Bridge | **Northbound Exit 5** serves **Houston Street / Williamsburg Bridge**; include if crop reaches north far enough. Avoid interpreting Exit 4 and Exit 5 as one intersection. |

**Primary directional cross-check:** NYC DOT's *East Village / Lower East Side Waterfront Access Study* lists northbound and southbound ramp/service-road movements; the FDR exit list documents Exit 2 NB, Exit 3 SB, Exit 4 SB, and Exit 5 NB. The final drivable topology must be checked against a current dated OSM extract and SUMO routing tests. If a turn is ambiguous, remove it rather than fabricate it.

**Road characteristics:** The FDR commonly has three lanes per direction but varies around underpasses, exits, and approaches. Respect verified per-segment OSM lane counts and road direction; don't paint six uniform lanes for the entire crop. Some corridor sections are elevated viaducts; preserve bridge/tunnel tags, grade separation and visible supports. **Commercial trucks are restricted on FDR Drive** under NYC DOT's parkway/commercial vehicle restrictions. This is NOT the NJ Turnpike's inner-cars-only / outer-all-vehicles split. Model mostly passenger cars plus only legally permitted vehicle classes; show trucks on scenic nearby roads only if desired, not as FDR simulation traffic.

### Reference links

- NYC DOT / NYC Parks, *East Village / Lower East Side Waterfront Access Study*, pp. 53–54 (ramp directions): https://nycdotprojects.info/sites/default/files/EV-LES%20Waterfront%20Access%20Study%20-%20Final%20Report.pdf
- FDR exit list (secondary cross-check): https://www.nysroads.com/list-fdr.php
- NYC DOT commercial-vehicle restrictions: https://www.nyc.gov/html/dot/html/motorist/parkway-restrictions.shtml
- NYC DOT Brooklyn Bridge: https://www.nyc.gov/html/dot/html/bridges/brooklyn_bridge.shtml
- OpenStreetMap: https://www.openstreetmap.org/

## 3. Scenery and recognizable landmarks

### Must-have visual landmarks (strong silhouettes, prioritized)

1. **Brooklyn Bridge:** stone tower pairs, suspension cables, Brooklyn-bound span across the East River. Separate bridge span geometry from its **real** FDR ramp connectivity.
2. **Manhattan Bridge:** steel tower/truss or suspension silhouette and vertical elevation, crossing to Brooklyn northeast of Brooklyn Bridge.
3. **Williamsburg Bridge:** distinctive red/steel truss-suspension silhouette farther north. Its Manhattan approach must visually meet the Delancey Street/Grand Street vicinity; only build drivable FDR connectors verified above.
4. **East River and waterfront:** realistic shoreline geometry; visible water shader, piers, promenade; South Street viaduct on supports; small ambient ferries or boats as purely cosmetic.
5. **South Street Seaport / Pier 17:** prominent low-rise waterfront market block and Pier 17 projection. Recognizable relative to Brooklyn Bridge and viaduct.
6. **Financial District skyline:** prominent **One World Trade Center** placed at the correct approximate inland/western location; distinguishable needle-topped tower, simplified. Also **8 Spruce Street (New York by Gehry)** near Brooklyn Bridge, and **Manhattan Municipal Building** near Civic Center.
7. **Two Bridges / Lower East Side:** distinct residential tower blocks, East River waterfront and entrance roads; enough urban density to feel like Manhattan rather than an empty highway.

### Optional scenery (only after road graph is correct)

- Staten Island Ferry / Whitehall Terminal at southern edge if within crop; Battery Park as a green landmark.
- Brooklyn waterfront skyline with low-detail DUMBO buildings.
- Bridge roadway lanes populated with a handful of **non-authoritative cosmetic vehicles** only if clearly separated from simulated FDR flow. Preferred: avoid fake moving traffic on bridges unless connected to sim route portals.
- Piers, streetlights, guardrails, shoreline trees, ferry silhouettes, a faint city street grid as non-drivable backdrop.

### Visual implementation requirements

- Same camera as EWR: perspective/isometric orbit, wheel zoom, pan, top-down toggle, one-click focus; reasonable high-altitude view encompassing all three bridges and at least one recognizable skyscraper.
- Traffic micro scale: cars recognizable on lane ribbons; lane widths consistent with real-world dimensions; road elevation obvious over South Street and at bridge crossings.
- Scene LOD tiers: `full` within 300–500 m of camera target, `simple` for mid-distance buildings, merged low-poly blocks for far skyline. Avoid hundreds of React components for buildings or vehicles; use instanced meshes / batched buffers.
- Prioritize correct geographic **relative placement and silhouette** over facade photorealism. Buildings should be static optimized meshes, not external runtime asset/API requirements.
- Respect user-provided Cities: Skylines screenshots as **stylistic direction only**; no unlicensed game models/textures.
- Provide screenshot(s) of aerial scene and low-altitude bridge approach, with performance numbers at target rush-hour car count.

### Suggested data for buildings

- NYC Open Data **3-D Building Model** (`tnru-abg2`): https://data.cityofnewyork.us/d/tnru-abg2
- NYC Open Data **Building Footprints** (`3g6p-4u5s`): https://data.cityofnewyork.us/d/3g6p-4u5s
- OSM `building=*`, `height`, `building:levels`, plus water/pier geometry. Use supplied heights where reliably available; otherwise use explicitly approximated extrusions. Note source licenses and attributions.

## 4. Simulation and data requirements

- **Reuse** existing SUMO/Python backend, TraCI/libsumo session handling, vehicle snapshot schema, timestamp controls, pause/2×, incident engine, lane editing, Traffic X-Ray, and A/B comparison. The engine must load a scenario by ID; no hardcoded `turnpike14` paths in engine internals.
- **Scenario manifest** (example below) links SUMO network, render scene, demand profile, provenance, start date, camera preset, boundary portals and permitted vehicle types.
- New FDR demand must be directional, hour-of-day and weekday/weekend dependent. Do not copy NJ Turnpike lane permissions or volume multipliers. Use sampled NYC DOT counts for relevant sites and observed link speeds as calibration/validation when matched to exact links; otherwise label demand as **illustrative, calibrated where possible**.
- Historical sources to evaluate: NYC Automated Traffic Volume Counts (`7ym2-wayt`), Traffic Volume Counts Historical (`btm5-ppia`), DOT Traffic Speeds after 2018 (`wa4a-ebba`). Sampled count locations are sparse; link IDs and dates must be matched. Do not claim exact FDR demand for 2026 without observations.
- Include source/sink demand at ramp stubs; model flow diversion **only** if SUMO graph has an actual alternative path. Under congestion with no valid diversion, queuing and unmet boundary demand are expected, not silent teleportation or disappearance.
- FDR-specific event presets: a lane-blocking disabled car / multi-vehicle incident, lane closure near ramp merge, and optional hypothetical construction restriction. Do not copy EWR aircraft-crash preset into FDR as an actual event.
- Existing simulation clock, with labeled sample profiles; for fair A/B use exact same vehicle release schedule, seed, simulation horizon, warmup period, and measurement windows.

**Data-source links:**
- https://data.cityofnewyork.us/Transportation/Automated-Traffic-Volume-Counts/7ym2-wayt/data
- https://data.cityofnewyork.us/Transportation/Traffic-Volume-Counts-Historical-/btm5-ppia
- https://data.cityofnewyork.us/Transportation/DOT-traffic-speeds-after-2018-07-01/wa4a-ebba

## 5. Shared contracts and modularity

**Do not fork a second renderer or traffic engine.** Introduce a scenario registry:

```ts
// Illustrative shape; coordinator aligns with existing project types.
type ScenarioDefinition = {
  id: "turnpike14" | "fdr_lower_manhattan" | string;
  displayName: string;
  region: string;
  roadSceneUrl: string;
  networkAssetId: string;
  demandProfileId: string;
  cameraPreset: { target: [number, number, number]; distance: number; azimuthDeg: number; elevationDeg: number };
  features: { laneEditing: boolean; incidents: boolean; xray: boolean; compare: boolean };
  provenanceUrl: string;
};
```

**Suggested assets / paths** (coordinate with actual repository conventions):

```
data/roads/fdr_lower_manhattan/
  fdr.net.xml                  # SUMO drivable graph
  road_scene.json              # aligned 3D lane geometry/elevations/portals
  scenery.json                 # buildings, bridges, waterfront, landmarks
  provenance.json              # every verification, uncertainty, data license
  scenario.json                # scene config + IDs
  screenshots/
data/traffic/fdr_lower_manhattan/
  hourly_demand.csv
  matched_observations.csv
  calibration_report.md
tools/geo/fdr/                  # extraction and conversion scripts
tools/traffic/fdr/              # demand and validation scripts
apps/web/src/scene/scenarios/   # FDR-specific custom bridge/landmark meshes only
```

### Contract test requirements

1. Both `turnpike14` and `fdr_lower_manhattan` appear in selector, load with no missing assets, and can be switched multiple times without leaking sim processes or GPU buffers.
2. One coordinate transform (`origin`, meters per unit, axes) places roads, SUMO cars, bridge ramps and scenery consistently.
3. Lane IDs in simulation match selectable 3D lane IDs; car motion is streamed from SUMO snapshots (not independent procedural cars), including elevated viaduct positions.
4. All drivable exits connect to valid sinks/sources; directed routing exists for intended movements; no false intersections where ramps cross at different Z levels.
5. Trucks are forbidden on FDR drivable lanes in the SUMO network, not merely hidden from rendering.
6. Both scenes work with incidents, clock, X-Ray and Parallel Universes without bespoke per-map business logic.
7. Metrics show sample size and timeframe, and scene labels distinguish **verified road facts**, **historical traffic observations**, **modeled demand**, and **fictional incidents**.

## 6. Parallel subagent ownership

| Agent | Owns | Deliverables | Can start now? |
|---|---|---|---|
| **A — FDR Geography** | `tools/geo/fdr/**`, `data/roads/fdr_lower_manhattan/{fdr.net.xml,road_scene.json,provenance.json}` | OSM crop, elevation, ramps, lane permissions, geospatial route tests, asset IDs | **Yes** |
| **C — FDR Traffic Data** | `tools/traffic/fdr/**`, `data/traffic/fdr_lower_manhattan/**` | Match NYC DOT observations to corridor, hourly profiles, provenance and calibration checks | **Yes** |
| **D — FDR 3D Landmarks** | `apps/web/src/scene/scenarios/fdr/**`, `data/roads/fdr_lower_manhattan/scenery.json` | Bridges, East River, piers, landmark silhouettes, LOD, camera presets | **Yes**, using OSM anchor placeholders until Agent A delivers |
| **E — Scenario Selector** | `apps/web/src/ui/**` (new scenario selection components) | Two polished road cards, map preview, scene switch/load states | **Yes**, against a mocked registry |
| **B — Engine Compatibility** | `services/sim/**` (restricted to scenario loader/refactors) | Registry-based network loading, FDR permission tests, shared incident and time behavior | Once contract drafted; can work in parallel using sample manifest |
| **F / Coordinator** | shared contract types, scene registry, integration tests, build configs | Cross-agent type freeze, path integration, deployments, secret handling | **Immediately** |

**Model allocation:** Highest reasoning Codex/Claude for Agent A (geography) and B (SUMO topology), medium/high for C (data QA); strong fast coding model for D (3D) and E (UX); strong coding model for F integration. Optimize for existing repository familiarity, not hypothetical model ranking. Assign exclusive paths and merge tested commits.

## 7. Execution order and guardrails

**Wave 0 — Coordinator (first):** Define registry API, `ScenarioDefinition`, asset origin/coordinate conventions, stable IDs, error contracts. Do not make every agent independently invent these shapes.

**Wave 1 — Parallel:** A fetches and validates FDR graph; C evaluates measured traffic coverage; D builds low-poly landmarks using known anchors; E builds scenario menu with mock metadata; B makes engine scenario-agnostic.

**Wave 2 — Integration:** A exports production scene; D aligns bridges to final coordinates; C writes calibrated release profiles or clearly marked synthetic ones; B loads and steps FDR; F tests scenes and performance.

**Wave 3 — Polish:** Visible place names, skyline silhouettes, cinematic initial camera, smooth two-scene switching, and one successful closure/recovery demo.

### Scope cuts (strict)

- **No** fully simulated Manhattan side streets, Brooklyn road grid, metro system, ferries, bridge traffic on full river crossings, or realistic collision/destruction physics.
- **No** full-coverage high-resolution photogrammetry or manually modeled facades.
- **No** need for live traffic feeds or a String request at runtime; bake source-backed data for a reliable offline scenario. If String is used to retrieve road notices or studies, show source provenance and make it materially affect one preset.
- **No** false traffic predictions: measured historical data constrains the scenario; simulation results are model outputs, not actual expected December 2026 speeds.
- **No** secrets in web build or `VITE_*` environment variables; `.env` local only, masked logs, origin-checked WebSockets and bounded sessions. Never embed provider tokens in the scenery asset JSON. Protect against untrusted road-scene import and large blobs.

## 8. Acceptance checklist / definition of done

- [ ] Home menu offers **NJ Turnpike — EWR** and **FDR Drive — Lower Manhattan**; both actually launch.
- [ ] FDR corridor follows real shoreline/road alignment with correct directional exits and elevation transitions.
- [ ] Brooklyn, Manhattan and Williamsburg bridges are obvious and geographically positioned; bridge-bound ramps match source topology, not invented direct highway flyovers.
- [ ] Pier 17 / South Street Seaport, Financial District skyline / One World Trade Center, 8 Spruce Street, Two Bridges towers are recognizable from aerial view.
- [ ] Cars move on actual FDR lanes, stop behind incidents and display meaningful time-dependent queues; no simulated commercial trucks on restricted highway lanes.
- [ ] Zoom, orbit, pan, follow car, X-Ray, incidents, time controls and comparison work on FDR with no renderer fork.
- [ ] NYC dataset provenance included; measured counts are only presented where segment/date match is established.
- [ ] Switch back to NJ Turnpike scene without visual or engine regression.
- [ ] Screenshots, automated topological tests and a one-page integration note are delivered.

**Scope priority:** (1) correct road geometry and working vehicle simulation, (2) recognizable bridges/skyline, (3) seamless map selector, (4) source-backed demand, (5) polish. A working two-scene demo beats an unfinished high-resolution Manhattan reconstruction.
