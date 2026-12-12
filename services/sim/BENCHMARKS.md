# Local SUMO measurements

Measured December 12, 2026 on macOS arm64 using Python 3.12.15 and
SUMO/TraCI 1.29.0, synthetic Monday 08:00 demand, seed 42,
scene exit14-c6d161d1f280. Results vary with hardware, background activity,
demand and the duration of congestion. These short samples do not establish
a maximum supported load.

## Reproduce

Run from the repository root.

```sh
.venv/bin/python services/sim/benchmark.py
.venv/bin/python services/sim/benchmark_api.py --warmup 5 --seconds 5
```

The load benchmark steps in 6-second batches with a full validated JSON snapshot
per batch. It holds all cars on a long 12-lane test strip to measure precisely
300, 600 and 1,000 active vehicles. It excludes launch, routing and rendering.

| Active vehicles | Simulated seconds | Wall seconds | Achieved multiplier |
| --- | --- | --- | --- |
| 300 | 180 | 0.146 | 1235× |
| 600 | 180 | 0.255 | 705× |
| 1000 | 180 | 0.415 | 434× |
| Exit 14 rush, mean 944 | 180 | 0.615 | 293× |

The ASGI benchmark includes the service clock, serialization and receipt of
WebSocket messages through an in-process client. It freezes a full-day schedule.
It excludes external network latency, TLS and browser rendering.

| Mode | Startup seconds | Measured wall seconds | Achieved multiplier | Snapshots/sec per stream | Catching-up frames |
| --- | --- | --- | --- | --- | --- |
| Single | 3.153 | 5.083 | 60.2× | 8.9 | 0 |
| Paired | 2.372 | 5.001 | 60.0× | 9.2 | 0 |

Both schedules had identical hashes. The paired service advances engines and
publishes their frames together. Reading two sockets at different wall times
can still expose different frame revisions, so the UI must align simSec.

An earlier full vehicle subscription on every physics tick reached only about
42× in the paired API startup test. The final engine samples vehicle poses only
for snapshots and uses lane halting counts on the intermediate ticks. Replay
tests verify this preserves the simulated trajectory. The service reports
catchingUp when it owes additional physics steps and never skips those steps.

## Remaining validation

The Docker image was built and run on Linux arm64 through Docker Desktop on
December 12, 2026. The live container smoke test passed matched baseline state,
vehicle movement and permissions, pause, rollover, clear, session deletion and
SUMO process cleanup. Run services/sim/verify_container.py to repeat it. These
performance measurements still describe the host and in-process ASGI paths.
Container throughput and Linux x86_64 performance have not been measured here.
