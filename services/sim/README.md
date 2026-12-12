# SUMO service

Run from the repository root with the pinned uv environment.

```sh
uv sync --locked
uv run --locked uvicorn app.main:app --app-dir services/sim --port 8000 --workers 1 --no-access-log --log-level warning --ws-max-size 8192
```

The local HTTP base URL is http://localhost:8000. Exact allowed browser origins
come from ALLOWED_ORIGINS. The server hosts one scene, turnpike14. It fails
startup if the scene/network is missing or schemas and versions are invalid.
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

## Behavior and definitions

SUMO uses one-second steps with Krauss car-following and LC2013 lane changing.
Fleet acceleration, braking, desired speed and speed factors vary with a seeded
distribution. Cars-only restrictions are encoded in the SUMO network.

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

The default synthetic demand includes weekday/weekend profiles, independent
seeded portal arrivals, class shares, legal destinations and reduced feeder
weights. It is not calibrated. Agent C can supply its generator through
INTERSTATE_DEMAND=traffic. Invalid or unavailable provider data fails explicitly.

## Tests and performance

```sh
.venv/bin/pytest services/sim/tests
```

Tests require loopback sockets. They cover deterministic replay, permissions,
queue formation, clearance, hard-brake propagation, source conservation,
metrics, CORS, clock synchronization, command deduplication, WebSocket origins,
resource cleanup and the actual Exit 14 ramp.

See [benchmarks](BENCHMARKS.md) for measured performance and limitations. The
Dockerfile uses the repository root as build context and has not been built
locally because the Docker daemon is unavailable.
