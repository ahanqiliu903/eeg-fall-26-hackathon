# Phase 2 wire examples

- [Unchanged design](design-unchanged.json) pins the base map.
- [Ramp design](design-ramp.json) shows an atomic revision with one curved road
  and two attachments. Its eastbound receiving carriageway gains a lane.
- [Run report](run-report.json) shows one affected movement and two scored
  conditions. Bundle IDs, results and scene version are examples.
- [Invalid reference](design-invalid-reference.json) parses as a design. The
  reference check returns `UNKNOWN_ROAD` for `missing-carriageway` in revision
  `ramp-invalid-right-2` when given the base carriageway IDs.

Each `DesignRevision.edits` array is the ordered recipe against the pinned
base. `parentRevisionId` records history. Road IDs identify directed
carriageways, using base scene segment IDs or IDs assigned when adding a
road. Use authored IDs in future edits and compiled IDs for accepted geometry.
A compiler resolves authored IDs through its split lineage. Lane indexes
follow SUMO numbering, starting at zero on the right in the direction of travel.

Control points and diagnostic and alert locations use [east, north, elevation]
in meters. `target.distanceM` is horizontal distance along a directed road's
reference path from its start. For base roads, derive that path from lane 0
of the pinned scene. The compiler joins upstream to downstream in the direction
implied by the new road's endpoint. With `own_lane` at a receiving
attachment, the compiler preserves the through lanes and gives the entrant a
dedicated downstream lane. `targetLane` identifies the adjacent existing lane.

`portalMap` maps stable portal IDs to accepted lane IDs, with an empty array
for a severed portal. `roadLaneMap` lists accepted lanes for each surviving
authored road. `splitLineage` lists pieces in driving order. `bundleId` is
a lowercase SHA-256 hex digest. Use the returned scene version to pair
snapshots and geometry. In session info, `sceneVersion` identifies the primary
scene and `referenceSceneVersion` the comparison scene.

All clocks are elapsed simulation seconds. The measurement starts after
`warmupSec`, lasts `measureSec`, and ends at or before `cutoffSec`.
Alert `peak` is a vehicle count. Active alerts use `clearedSec: null`.
Set it to the observed clearing time for cleared alerts. Admissions are
cumulative and may include a removed vehicle that previously entered.
During a partial run, objective conditions can report `pending` with their
current observed and required values. `ADVANCE_TO` carries `{ "simSec": 240 }`
as an absolute target in the session clock. Phase D wires that command and
the optional bundle and test fields into the runtime.
