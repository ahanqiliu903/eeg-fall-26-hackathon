# FDR Drive, Lower Manhattan: integration note

The second map, `fdr_lower_manhattan`. It uses the same engine, wire contracts, renderer and controls as
Exit 14. The engine finds it through `data/roads/fdr_lower_manhattan/scenario.json`.

## Where things live

| What | Path | Built by |
| --- | --- | --- |
| Drivable network, render lanes | `data/roads/fdr_lower_manhattan/{fdr.net.xml,road_scene.json}` | `tools/geo/fdr/build.py` |
| Buildings, water, bridges | `data/roads/fdr_lower_manhattan/scenery.json` | `build_scenery.py` here |
| Traffic | `data/traffic/fdr_lower_manhattan/` | `tools/traffic/fdr/` |
| Sources and assumptions | `provenance.json` in both data folders | |

`build.py` copies the scenery into `road_scene.json`, so rerun it after rebuilding the scenery.

```sh
uv run apps/web/src/scene/scenarios/fdr/build_scenery.py /path/to/osm-cache   # downloads on first run
.venv/bin/python tools/geo/fdr/build.py                                       # add the cached context.json to refresh OSM roads
.venv/bin/pytest tools/geo/fdr tools/traffic/fdr services/sim/tests/test_fdr.py
npx vitest run apps/web/src/scene/scenarios
```

## Bridges

Bridge lanes are real SUMO lanes laid along the bridge axes in `scenery.json`. The renderer recognizes lanes
that rest on a deck (`deckTest` in `render/bridges.ts`) and skips the viaduct parts there.

| Bridge | From FDR Drive | To FDR Drive |
| --- | --- | --- |
| Brooklyn | Exit 2 ramps, both directions | Ramps north and south |
| Manhattan | Southbound Exit 3, South, Pike and Division Streets, Bowery | Northbound, by Canal, Allen, Pike and South Streets |
| Williamsburg | Southbound Exit 4, Grand and Clinton Streets | Southbound, by Delancey, Suffolk and Grand Streets |

Other directions are not connected. `MOVEMENTS` in `tools/geo/fdr/alignment.py` lists every legal trip, and
`validate.py` checks each one against the compiled network.

## Scenery kinds

| Kind | Meaning |
| --- | --- |
| `land`, `park`, `pier`, `street:<width>` | Ground shapes. Streets are centerlines in metres of width |
| `building:<style>` | Footprint height is the base, `heightM` the top, so setbacks stack |
| `pyramid:<style>` | Roof from the footprint height up to a point at `heightM` |
| `bridge:<name>` | Six deck points from Manhattan to Brooklyn: street, anchorage, tower, tower, anchorage, street |
| `landmark:one_wtc`, `landmark:pier17` | Custom meshes |
| `place` | Brown landmark sign. `id` is the name, `heightM` its height |
| `ferry`, `ship`, `barge` | Decorative, stern to bow |
| `camera_home` | Opening view: eye, then target |

## Accuracy

Road lines, directions, lane counts, footprints, shoreline, bridge tower positions and most building heights
come from OpenStreetMap (ODbL). Road heights are estimates, and nothing sits below street level: where FDR Drive
really dips under Houston Street, the street rises over it instead. There is no cross traffic on the connecting
streets. The provenance files list the rest.
