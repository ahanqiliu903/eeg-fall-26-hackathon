# Road builder

In Exit 14, open **Build roads** beside the camera controls. The editor pauses
the run and keeps the current area in an overhead view. Click an incoming lane, then point
to a receiving lane to preview the ramp. Click to commit the ramp and its
two attachments as one revision. Use an outside lane for a dedicated merge
midway along a carriageway. For an endpoint merge, clear **Own merge lane**.
Select **Straight** to draw a direct segment.

**Select road** allows removal, lane count, widening, speed and vehicle
permissions. A curved draft ramp includes numeric control-point and elevation
editing. Its connected endpoints stay fixed. **Lane links** takes an incoming
lane's end and an outgoing lane's start at the same junction. Escape cancels a
pending gesture. Undo and Redo operate on complete revisions. Arrow keys, WASD,
N and H keep their camera functions. Use **View from above** for an overhead
view, or orbit to reach a lane under a flyover.

The [wire conventions](../../../../packages/contracts/fixtures/PHASE2.md)
define logical lane indexes, stations and bundle references. Ramp geometry
is provisional. The compiler checks clearance and exports the accepted ramp,
junction and through lanes.

## Retest integration

Import `useBuildDraft()` from `src/build` to get `active`, `draft`,
`revisionId`, `selectedRoadId` and `mapLocation`. The location is a point
in local [east, north, elevation] meters. Use `useBuildStore.getState()`
for actions outside rendering.

- Submit the exact current draft with Retest. Keep the last successful result
  until the new revision compiles and runs.
- Call `applyDiagnostics(revisionId, diagnostics)` on failure. The draft and
  undo history remain available. The panel lists the diagnostics and the map
  marks any returned location.
- Call `acceptBundle(bundle)` for a successful current revision. Once the
  viewport displays that scene version, the picker uses `roadLaneMap` to
  recover authored IDs. It projects accepted hits onto the pinned base lanes
  or the authored shape to recover a station.
- Both actions return false when the response belongs to a previous draft.
  Use that return value before changing the session or displayed scene.

The draft stays in memory when Build is closed. Loading a new browser page
starts a new draft. The editor supports Exit 14 and directed roads. Base
road reshaping, moving junctions and disk persistence remain later work.
