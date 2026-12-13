# Interstate technical guide

For contributors. The [README](../README.md) introduces the project.

Interstate models the Exit 14 interchange with an authoritative SUMO server
and a browser-based 3D view. Read [ownership](../AGENTS.md) before editing.
The source-backed Exit 14 network and SUMO server are implemented. Renderer,
HUD and deployment continue in their role sessions. See the status and
limitations below before recording a demo.

A second map, FDR Drive in Lower Manhattan, runs on the same server and renderer.
The service loads every `scenario.json` under data/roads. See the
[FDR integration note](../apps/web/src/scene/scenarios/fdr/README.md).

A third map, Fifth Avenue from 49th to 51st Street, has two layouts of one street: `existing` and
`proposal`. A comparison runs both with the same trips, and an incident is applied to both. It has one
fixed evening and no road editor. Its vehicles, bikes and walkers come from the prepared schedule in
`data/traffic/fifth_avenue/trips.json`. See [docs/fifth/LIVE.md](fifth/LIVE.md).

## Start here

Use Node 22.12+ or 24 with npm, and uv with Python 3.12. From the repository root run

```sh
npm ci
uv sync --locked
uv run --locked sumo --version
uv run --locked netconvert --version
npm run check
npm run dev
```

Open http://localhost:5173. The browser expects http://localhost:8000 by default.
Use a root .env.local with VITE_API_BASE_URL to override the public HTTP(S) base URL.
Use HTTPS for a hosted backend. Never put a secret in VITE_*.
Start the backend with `uv run --locked uvicorn app.main:app --app-dir services/sim --port 8000 --workers 1 --no-access-log --log-level warning --ws-max-size 8192`.
The backend should allow the exact origins from .env.example.
For one terminal, run `npm run dev:all` after installing dependencies. It starts
the simulation service, waits for readiness, then starts Vite. Ctrl+C stops both.
See [the integration guide](../infra/README.md) for direct setup and deployment.
Netlify builds the web workspace and runs apps/web/netlify/server, which relays the public site to the simulator.

With Google Chrome installed, `npm run test:shell` checks catalog startup in a browser with a mocked HTTP response.

Run `npm test` for Vitest, `npm run build` for types and the web bundle, and
`uv run --locked pytest` for Python. Pytest adds the repo and services/sim
to the Python path. The Python lock pins SUMO, TraCI and sumolib to 1.29.0.
Use the local .venv/bin executables when a system SUMO differs.

## Integration order

1. A supplies the current stable portal IDs in data/roads/scene_manifest.json. A and C agree on stable portal IDs and legal OD pairs. B starts with its
   tiny SUMO test network. D and E use the fixtures independently. F can start
   the lockfile and contract checks immediately.
2. A supplies one matched network/scene revision to B and D. C supplies
   releases to B. B exposes snapshots. D and E mount through the root web shell.
3. F exercises a real session. Check lane permissions, source backlog,
   convergence after clearing, playback speed and identical-input A/B before demo.

## Wire v1

[Zod + TypeScript](../packages/contracts/src/types.ts) and
[Pydantic](../services/sim/app/contracts.py) are co-owned by the coordinator.
Import from `@interstate/contracts` or `app.contracts`. Use
`model_dump(mode="json", by_alias=True)` in Python. The vehicle class field
is `vehicleClass` in Python and `class` on the wire. Classes are passenger,
truck and bus. [Fixtures](../packages/contracts/fixtures) contain a synthetic
two-lane strip, two consecutive frames and a session example. They are test
inputs only. The zero hash is a placeholder.

### A · Geo

Write data/roads/road_scene.json, turnpike14.net.xml and scene_manifest.json.
Use scene ID `turnpike14`. Bump RoadScene.version when the network changes.
Lane.id equals the SUMO lane ID. Resolve internal junction lanes to scene IDs
or include them explicitly. Every rendered vehicle, event and lane state must
reference the loaded revision. Centerlines run in driving order.
Use local meters [east, north, elevation] relative to the WGS84 [lat, lon]
origin. Record the projection and SUMO offsets in the manifest. The first and
last points give endpoints. Keep portals and segment memberships explicit.

### B · Engine

Serve app.main:app. Session IDs are unpredictable disposable capability IDs.
Use URL-safe letters, digits, underscores and hyphens for session and scene IDs.
Validate origins, bound sessions and expire disconnected sessions after a
reconnect grace period. No provider credentials go to the browser.

| Endpoint | Request | Success JSON |
| --- | --- | --- |
| GET /health | | service readiness |
| GET /api/scenes | | SceneSummary[] |
| GET /api/scenes/{sceneId} | `?layout=existing` or `proposal`, on Fifth Avenue only | RoadScene |
| POST /api/sessions | SessionRequest | SessionInfo |
| POST /api/sessions/{id}/command | SimulationCommand | CommandAck |
| GET /api/sessions/{id}/metrics | | Metrics |
| WS /ws/sessions/{id} | | one SimulationSnapshot per text frame |

Use scenarioId as session ID. Match body and path IDs. Deduplicate commandId.
Acknowledge after applying the command. Return non-2xx on failure. Emit 5–15 Hz
and at least one snapshot per second while paused. Reconnect to the same session.
Send all active vehicles up to the agreed cap. Reject unsupported sizes explicitly.

Seconds are elapsed since session start. ISO timestamps include the offset.
Default to 2026-12-12T00:00:00-05:00 in America/New_York. Speed targets are integer wall-clock multipliers from 1 through 120, with 0
reserved for pause. The slider controls that actual multiplier. 60× advances one
simulated hour per real minute. Presets remain available.
Vehicle x/y mark the front center in local meters. Convert SUMO heading to
yaw in radians counterclockwise from east. Occupancy is a fraction. LaneState
describes the latest step. For Metrics use a trailing 300 s window truncated
to elapsed seconds. Entries, exits and completedTrips are window counts.
Mean trip and delay use completedTrips as denominator. Report null for no
samples and withhold hourly throughput until a full window. Backlog is the
current number awaiting admission. Max queue is the largest single-lane queue
in the window. Mean speed is for current vehicles.

### C · Traffic

Expose `tools.traffic.schedule.iter_releases(start_time, duration_sec, seed)`
with an aware datetime and integer seconds. Yield TripRelease in ascending
(departSec, id) order. B freezes the release stream before branching. Hash
SHA-256 over UTF-8 lines of sorted-key compact JSON with aliases, one LF after
each record. Portal IDs reference A's scene. Use null sourceUrl for unsourced
synthetic data and explain assumptions. Keep historical counts separate.

### D · Renderer

Default export `apps/web/src/scene/InterstateScene.tsx` using
`SceneProps` from `../simulation`. Render into a parent-sized container.
Three.js positions are [east, elevation, -north]. Derive vehicle elevation from
the matching lane. Interpolate between previous and snapshot. Both can be null.
Report clicks via props. Never mutate store snapshots.

### E · Product UI

Default export `apps/web/src/ui/InterstateUI.tsx` accepting React children.
Place children in the map viewport. Import your CSS in this component.
Use `useSimulationStore` from `../simulation`. The shell loads scenes on mount.
Select store fields individually. Start with the selected scene ID and an
offset-aware instant. Status changes through loading, connecting and connected.
Handle offline and stale separately. Show snapshot.catchingUp independently.
Use disconnect on exit. Only the server advances time and applies events.

```ts
await start({sceneId: 'turnpike14', seed: 42, startTimeISO: '2026-12-12T00:00:00-05:00', speedTarget: 60})
await sendCommand({type: 'SET_SPEED', payload: {speedTarget: 120}})
await sendCommand({type: 'TRUCK_ROLLOVER', payload: {laneId, durationSec: 7200}})
await sendCommand({type: 'HARD_BRAKE', payload: {vehicleId, durationSec: 3}})
await sendCommand({type: 'CLEAR', payload: {}})
```

CLEAR with eventId targets a single event. Empty payload clears all.
Lane closures, fallen trees and fictional aircraft obstructions use the same
payload as rollover. Await acknowledgements and render confirmed snapshots.
For synchronized comparison, POST SessionRequest with compare=true. SessionInfo
returns baselineId, odScheduleHash and demandQuality. Read the baseline through
its metrics or WebSocket endpoint. Send commands only to scenarioId. The server
steps both SUMO processes together from the same immutable schedule and seed.
Speed changes apply to both, while incidents affect only the intervention.
The UI comparison session must use baselineId to get this synchronization.
DELETE /api/sessions/{scenarioId} closes both processes. Without an active
viewer they expire after 45 seconds. The client releases sessions on exit.

### F · Integration

Use infra/, tests/integration/ and .github/ only. Keep Playwright tests separate
from Vitest. Target ports 5173 and 8000 and the routes above. Run the contract
tests before integration. Do not treat the synthetic samples as a live demo.

## A/B implementation status

The map follows a curated OSM extract, with class permissions and directed ramps.
The SUMO network and rendered lane centerlines share coordinates. Road geometry
and assumptions are documented in data/roads/README.md. Toll plazas are simplified.
Display © OpenStreetMap contributors with the ODbL attribution link supplied in
the scene manifest. The current road scene has a version derived from its content.

The default traffic provider uses versioned published-count estimates with
labeled assumptions for hourly profiles, class shares and I-95 through traffic.
See data/traffic/calibration_report.md for scope, calibration errors and uncertainty.
INTERSTATE_DEMAND=synthetic selects the simpler demonstration provider.
Missing or invalid data fails session creation explicitly. All requested trips
remain visible as either admitted or awaiting insertion.

Each session has a single clock independent of browser FPS. Physics always steps
one simulated second. The service retains outstanding clock work and reports
catchingUp when it falls behind. A/B doubles process work. Benchmarks are local
measurements, not guaranteed hardware performance. Each session runs for at most
one simulated day, then pauses.

Run the acceptance and performance checks from the repository root.

```sh
.venv/bin/pytest -q
.venv/bin/python tools/geo/validate_scene.py
.venv/bin/python services/sim/benchmark.py
.venv/bin/python services/sim/benchmark_api.py --warmup 5 --seconds 5
```

The SUMO tests need loopback socket permission. The raw load benchmark includes
snapshot validation and JSON serialization at 300, 600 and 1,000 vehicles. The
API benchmark includes both streams for paired runs. It uses an in-process ASGI
client and excludes TLS, internet latency and rendering. The full browser
acceptance suite runs against the real local SUMO service with `npm run test:e2e`.

## Controls and verification

The camera supports left-drag panning, right-drag orbit and scroll-wheel zoom.
On the keyboard, left and right arrows turn the view, up and down tilt it, WASD moves,
N (or the compass) faces north and H returns home.
The + button moves closer and − moves farther. Comparisons share a camera.
Controls settings rebinds the keys and sets pan, orbit and zoom speed. They are stored in the browser
under `interstate-controls-v1`. Vehicle POV shows the road from a selected vehicle. Escape leaves it.
The 1×–120× slider changes the authoritative server speed for both universes.

`npm run test:e2e` starts isolated API and web processes on ports 8001 and 5174.
`E2E_GPU=1 npm run test:e2e` draws with the Mac's own graphics, which is much faster. CI has no graphics
card and skips `design.spec.ts` and `controls-pov.spec.ts`, so run those locally.
Local checks use Google Chrome. CI installs Chromium. It exercises home, actual
vehicle flow, the speed slider, lane closure, rollover, X-Ray, clear, comparison,
zoom, drag and reconnect behavior. Playwright failure artifacts may contain
short-lived disposable session IDs, so they are ignored locally and expire in CI.

The app requires Node, uv, Python and the pinned SUMO packages. No keys or online
traffic feed are required. Hosting guidance and security boundaries are in
[infra](../infra/README.md). Publishing requires a chosen frontend and backend host.

## Traffic Data and String retrieval

The clock's Traffic Data button explains the active session's requested demand.
It works on both maps and closes when the road editor opens. The chart uses New
York local time to mark the current simulation hour. It sums all entry portals,
not just the segment named by a published observation.

- `GET /api/scenes/{sceneId}/traffic-info` previews the configured map profile.
- `GET /api/sessions/{id}/traffic-info` returns the profile captured when that
  session froze its trips. Both comparison IDs refer to the same captured data.
- `TrafficProfileInfo` is validated by the shared Zod/Pydantic contracts. Its
  fingerprint covers the model inputs, provider and profile. The backend calls
  the existing demand generator's hourly projection, including portal rounding.

String retrieves the two fixed public sources outside the interactive service.
The reviewed cache contains three published values with years, units, quality,
source context, retrieval timestamps and short excerpts. Existing model inputs
are verified against these values. Refresh refuses changed observations rather
than silently recalibrating traffic. Historical observations, balanced estimates,
modeled network entries and served throughput retain separate labels.

The initial receipts came from the connected String Web Access tool. The manual
HTTP refresh client is separately tested offline and requires a server-only
`STRING_API_KEY` environment value. The playable application requires no String
key and makes no retrieval calls on clock ticks, panel opens or session frames.

```sh
.venv/bin/python -m tools.traffic.string_sources.refresh
.venv/bin/pytest -q tools/traffic/string_sources services/sim/tests/test_traffic_info.py
npm run test:e2e -- traffic-info.spec.ts
```

See [retrieval and validation](../tools/traffic/string_sources/README.md),
[cached provenance](../data/traffic/string_sources/README.md) and the
[integration review](STRING_REVIEW.md). Source files never store response cookies,
headers, account identifiers or API keys. Missing or invalid evidence produces
an unavailable state while the versioned traffic model continues to run.
