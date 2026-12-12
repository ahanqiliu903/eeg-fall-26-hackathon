# Local road compiler

Phase D can call `app.compiler.compile_design(draft)` with a validated
`DesignRevision` or its JSON object. It returns a directory named by its
64-character bundle ID. Handle `CompileError.diagnostics` as the list of
revision-specific `BuildDiagnostic` records. Compile in a worker thread so
NETCONVERT and geometry work leave the event loop free.

| Output | Use |
| --- | --- |
| `network.net.xml` | Pass to a fresh SUMO session |
| `scene.json` | Parse with `RoadScene` and render beside that session |
| `mapping.json` | Stable portal IDs, authored road-to-lane mappings, split lineage and OpenStreetMap provenance |
| `report.json` | Parse directly with `CompiledBundleReference` |

Both engines should use the same requested portal pairs. A severed portal is
absent from the accepted scene and retains an empty lane array in
`portalMap`. The base scene retains the missing portal's original location
for alert display. A split through an exit keeps its ID on the downstream
boundary piece. An entry keeps its ID on the upstream piece. Use
`roadLaneMap` and `splitLineage` to correlate the draft with accepted lane
and edge IDs.

The default cache is `interstate-bundles` beneath the OS temporary
directory. Set `INTERSTATE_BUNDLE_CACHE` to an operator-owned directory
or supply `cache_dir` when testing. Validate incoming bundle IDs as
`ContentHash` before resolving a directory. The cache key hashes the
revision, pinned inputs, generated plain source and compiler settings.
Builds publish complete directories atomically and clean failed working
directories. Published artifacts are retained for reference sessions.
An operator can remove old inactive cache entries.

Exit 14 builds use the original source alignment from `tools/geo/build.py`.
An unchanged revision verifies the round trip and publishes the pinned file
bytes. Editable builds regenerate geometry, connections and every internal
SUMO lane. FDR is available as an unchanged reference bundle. Construction
currently targets Exit 14.

Control points are east, north and elevation in meters. For base roads,
the compiler projects the selected lane 0 station onto the authored
carriageway. A curve uses up to four Bézier control points. A straight edit
uses a polyline. Authored roads require 10 horizontal meters and grade at
most 15%. Intersections between changed and other external lanes require
5 meters of separation unless the intended topology puts them in a shared
junction. Internal junction connections use SUMO priority.

The dedicated lane option adds one same-side downstream lane at a mid-road
merge. Existing lane connections keep their through movement. Endpoint
attachments follow the travel direction, from a road end into a new road
start or from a new road end into a road start. Demolition removes a whole
authored road and its incident turns. Reshape is supported on unsplit
roads and preserves the junction locations. A speed or lane restriction can
strand demand. Phase D accounts for those trips using the original requests.
