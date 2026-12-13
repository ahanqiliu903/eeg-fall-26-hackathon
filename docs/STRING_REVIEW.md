# Traffic information integration review

Reviewed the changes from `15d9e62` through `7b67a13` before adding the traffic
information panel. The working tree was clean at the start of the feature
branch. This note records the existing behavior that the integration must
preserve.

## Current application

The service now discovers scenario manifests and supports both Exit 14 and FDR
Drive. Each scenario selects a demand profile independently of its display
name. The browser has a road editor, compilation, test objectives, congestion
alerts, reports and a compare/edit/test loop. New free-play sessions start at
real time. The renderer includes the FDR bridges and keyboard camera controls.

The simulation freezes release requests from the original scenario before it
uses a redesigned road. Baseline and edited roads receive the same schedule,
seed and start instant. Roads with disconnected movements retain those trips
in their accounting. The information panel therefore describes requested
traffic for the original scenario, even when a redesign changes capacity or
routing. It must not describe the displayed chart as measured throughput.

## Exact hourly projection

Use the active profile's existing `hourly(load_model(), day, hour)` function and
sum its integer portal counts. Both generators round at each portal. Summing
unrounded movements and rounding once can produce a different result.

- Exit 14 blends AM and PM matrices and applies demand, hourly and portal
  scaling before rounding each entry.
- FDR Drive applies its profile shapes and group scaling, then rounds each
  origin. Its generator uses the `weekday_veh` volume with different weekend
  hourly shapes. The chart cannot claim an independently measured weekend
  daily total.
- The explicit synthetic provider uses the base scene's entry lane counts,
  feeder factors and weekday/weekend profiles. Its expected rates are
  illustrative and do not establish exact sampled hourly counts.

Resolve the active profile through the scenario manifest. Use New York local
time to mark the simulated hour and day type. A scenario date in 2026 changes
the modeled profile selection and does not change the year of an observation.

Freeze profile information with the session. A later source refresh must not
silently replace the inputs attributed to a schedule that is already running.
Compiled design and reference geometry may differ, but their evidence and
release assumptions remain those of the same base scenario.

## Evidence boundaries

Exit 14's generator scales movements with the ratio between 2021 balanced and
adjusted base estimates. For example, the eastbound AM ratio is 3,238 / 4,533.
The 2019 toll observation of 3,761 vehicles per hour is a useful published
comparison, but it is not the value used in that ratio. Keep the observation,
balanced estimate and adjusted estimate separate. All apply to the NB-HCE
segment between Interchanges 14 and 14A, rather than the entire I-95 mainline.

FDR's historical hourly rows inform its profile shapes. The current model is
still a composite of different count years and inferred origin/destination
shares. Its bridge group scaling and assumed movements remain modeling
choices. An AADT reference cannot be relabeled as a measured hourly count.

String retrieval must have its own receipt and retrieval timestamp. Existing
numbers previously obtained by another tool do not become String-retrieved
merely by being copied into a new fixture. Cache a small source excerpt,
normalized observations and provenance. Do not cache cookies, authorization
headers or a complete copyrighted document when an excerpt suffices.

## Runtime boundary

The playable API reads cached evidence. No interactive request should cause an
external fetch. Manual refresh belongs in a server-side command with fixed
public sources, finite timeouts and a bounded response size. No browser-side
key is needed. Missing or invalid evidence should keep the model chart usable
while clearly identifying the unavailable source details. A String label
requires a successful verified String retrieval.

## Baseline checks

Before integration, `npm test` passed all 102 frontend tests. A targeted Python
run over traffic generators, wire contracts and scenario loading passed all 69
tests. The existing Starlette/httpx deprecation warning remains. These checks
do not constitute a new calibration or hosted deployment verification.

## Feature acceptance

The three dedicated browser tests passed together against the real local SUMO
service in 17.3 seconds using `E2E_GPU=1 npm run test:e2e -- traffic-info.spec.ts`.

Both maps displayed the session's model profile, verified String source fields,
source links and historical years. Advancing from 07:59 to the next simulated
hour moved the chart marker without another evidence request. Closing and
reopening the panel used its cached response. Escape restored focus to the
trigger. Opening the Exit 14 editor closed the panel and disabled its trigger
until the editor closed.

A separate browser case returned a temporary HTTP 503, then retried with a
response containing no source observations. The chart remained available,
missing counts were identified and the String retrieval label was absent.
Screenshots of both real map panels were reviewed. The axis labels are readable
and observations retain their own units, source year, direction and segment.

Source cache validation now turns malformed structural values into a controlled
validation error, so the read-only API can omit invalid evidence without
preventing a simulation session from starting. The source cache keeps only
short numeric excerpts and hashes. Existing historical model inputs were
verified rather than replaced by newly invented counts.

Final branch validation passed 195 Python tests, 111 frontend tests and the
production build. The three dedicated browser cases passed together against
real SUMO sessions. The generated browser bundle contains no String API key
setting, authenticated request code or refresh endpoint. The server-only HTTP
refresh client was tested with offline responses; live retrieval in this run
used the connected String fetch tool.
