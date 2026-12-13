# SUMO service

Run from the repository root with the pinned uv environment.

```sh
uv sync --locked
uv run --locked uvicorn app.main:app --app-dir services/sim --port 8000 --workers 1 --no-access-log --log-level warning --ws-max-size 8192
```

The local HTTP base URL is http://localhost:8000. Exact allowed browser origins
come from ALLOWED_ORIGINS. The server hosts every road that has a manifest:
data/roads/scenario.json first, then data/roads/*/scenario.json by folder name.
Folders without one are ignored. It fails startup if any listed file is missing,
outside data/, or invalid.
The API documentation is available at /docs.

POST /api/sessions accepts sceneId, seed, startTimeISO and speedTarget. Add
compare=true for a synchronized control run. SessionInfo returns the primary
scenarioId, optional baselineId and the hash of the shared immutable release
sequence. WebSocket paths use either ID. Commands go only to the primary ID.
DELETE of the primary ID stops both engines and cleans their temporary files.

Identifiers grant access to disposable sessions, so keep access logging disabled.
Four simultaneous engines, eight viewers per session, bounded requests and
command rates protect local demo resources. Use a single ASGI worker. The
registry is in memory. Sessions expire after an hour of wall time, or after
45 seconds with no viewers. They pause when the one-day release horizon ends.

## Designs, tests and reports

| Endpoint | Request | Success JSON |
| --- | --- | --- |
| POST /api/designs/compile | DesignRevision, at most 256 KB | CompiledBundleReference |
| GET /api/bundles/{bundleId}/scene | | RoadScene |
| GET /api/tests | | TestDefinition[] |
| GET /api/sessions/{id}/report | | RunReport so far, for either side of a pair |
| GET /api/sessions/{id}/report?final=true | | RunReport of an earlier identical run that reached the cutoff, or 404 |

A rejected design returns 422 with `{"diagnostics": BuildDiagnostic[]}`. Other
422 responses have `detail`. Two designs compile at once, and 60 a minute.

POST /api/sessions also accepts bundleId, referenceBundleId (with compare=true)
and testId. A side without a bundle runs the original road. A test sets the
start time, seed and cutoff, whatever the request says, and the session pauses
at the cutoff with its report complete. Tests come from
data/experiments/*/test.json. Their times must be multiples of five seconds.
Sessions that name none of the three behave as before and have no report.

Trips are frozen from the original road, so every design gets the same travelers
with the same vehicles and speed factors. A trip without a legal route on a
design counts as unreachable from its due time and never enters SUMO. The
original road must still have a route for every trip.

Every five simulated seconds the engine returns an Observation, whatever the
playback speed. app/runs.py hands them to the detector and the objectives, and
adds movements, alerts and objectiveProgress to the frames. Those lists are up to
five seconds older than the vehicles in the same frame.

ADVANCE_TO runs both sides to simSec as fast as possible. Frames keep coming with
catchingUp set. On arrival the session continues at its current speed, so set
speed 0 first to stop there. SET_SPEED during an advance ends it.

To retest, create the new session first and DELETE the old one once it has
started. There is room for two pairs. If a third is requested, the server waits
up to three seconds for a pair to close, and drops one that has had no viewer for
five. Twenty sessions may start per minute.

Engine takes a routing policy. "fastest" keeps each trip on the fastest
empty-road path. "adaptive" also lets drivers pick again every minute from recent
travel times, repeatably for a seed. Delay is measured against the fastest
empty-road path under both, so a detour counts as delay.

## Scenario manifest

```json
{
  "id": "fdr_lower_manhattan",
  "displayName": "FDR Drive / Lower Manhattan",
  "region": "New York, New York",
  "roadScene": "road_scene.json",
  "network": "fdr.net.xml",
  "demandProfileId": "fdr_lower_manhattan",
  "provenance": "provenance.json"
}
```

roadScene and network are file names beside the manifest. provenance may be a
relative path within data/. Lane IDs and permissions must match between the two
road files. demandProfileId selects a generator from PROFILES in app/demand.py,
so a new road with its own demand needs one entry there. A manifest cannot name
a Python module.

## Behavior and definitions

SUMO uses one-second steps with Krauss car-following and LC2013 lane changing.
Fleet acceleration, braking, desired speed and speed factors vary with a seeded
distribution. Each trip has its own explicit speed factor, because SUMO would
otherwise draw them in file order and one missing trip would change everyone else. Cars-only restrictions are encoded in the SUMO network.

An obstruction is a stopped object halfway along the selected lane. During safe
insertion the lane temporarily has a 0.1 m/s speed limit, restored once the object
enters. SUMO retains its normal insertion and braking safety checks. Objects
are excluded from vehicles and metrics. Clearing removes the object. Aircraft
obstructions block the selected edge and are always fictional. Internal junction
lanes and lanes shorter than 10 meters reject incident commands.

Hard braking asks SUMO to decelerate the selected vehicle. Its followers respond
through car-following physics. Slowdown duration is bounded at 30 seconds.

Queues count vehicles below 0.1 m/s. All requested arrivals stay either admitted
or counted as source backlog. SUMO teleporting and delayed-departure removal are
disabled. Throughput is withheld until a full five-minute window. Completed-trip
travel time starts at actual admission and excludes source waiting. Delay is
travel time minus class-speed-capped fastest-route time. Backlog separately
reports unmet demand. Scenario clocks use elapsed UTC seconds, displayed in
America/New_York across DST transitions.

The default traffic provider combines published-count-based estimates with
explicitly synthetic through demand and modeled profiles. See
../../data/traffic/calibration_report.md. INTERSTATE_DEMAND=synthetic selects
the simpler synthetic schedule. Invalid or unavailable data fails explicitly.
The clock accepts any integer multiplier from 1 to 120, plus 0 for pause.

## Tests and performance

```sh
.venv/bin/pytest services/sim/tests
```

Tests require loopback sockets. They cover deterministic replay, permissions,
queue formation, clearance, hard-brake propagation, source conservation,
metrics, CORS, clock synchronization, command deduplication, WebSocket origins,
resource cleanup, switching between roads, the actual Exit 14 ramp and, once its
network is built, FDR Drive.

See [benchmarks](BENCHMARKS.md) for measured performance and limitations.

## Live service verification

Run the browser acceptance suite from the repository root with Google Chrome
installed. It launches the Python service and Vite, uses the baked traffic
provider, and exercises real SUMO sessions.

```sh
npm run test:e2e
```

Tests cover streaming movement, class permissions, speed control, incidents,
comparison, camera controls and reconnect behavior.
