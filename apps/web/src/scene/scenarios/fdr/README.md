# FDR Drive, Lower Manhattan: scenery and integration

The 3D city and the road selector are ready. The map goes live when the engine's catalog lists
`fdr_lower_manhattan`; until then its card on the home screen is shown as unavailable.

## What the road scene needs (geography, engine)

1. Use origin `40.709, -73.993` with the same projection as Exit 14: UTM 18N metres minus the origin.
2. Copy the `scenery` array from `data/roads/fdr_lower_manhattan/scenery.json` into the FDR `road_scene.json`.
   It already fits `RoadScene.scenery` in wire v1, so contracts do not change.
3. Keep lane heights at or above 0. The ground hides anything lower, so end the drivable road at the Battery
   Park Underpass portal. Bridge decks are 27 to 41 m up where they cross the corridor.
4. Allow only `passenger` (and `bus` where legal). With no truck lanes in the scene, the rollover incident
   becomes "Overturned car", and with no `runway` the aircraft incident is not offered.
5. Serve the scene from `/api/scenes` with id `fdr_lower_manhattan`.

Checks in `scenery.test.ts` cover wire validity, bridge spans and lane clearance under the bridges.
Point them at the real road scene once it exists, then delete `scene/dev/fdr-placeholder.json`.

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

## Rebuild and preview

```sh
uv run apps/web/src/scene/scenarios/fdr/build_scenery.py /path/to/osm-cache   # downloads on first run
SCENE=data/roads/road_scene.json node apps/web/src/scene/dev/mock-server.mjs  # both maps, toy traffic
VITE_API_BASE_URL=http://localhost:8010 npm run dev -- --port 5181
```

The preview road uses real OSM centerlines and lane counts with guessed heights and toy traffic. It is not the
FDR network: its ramps, merges and queues prove nothing about the real one.

## Accuracy

Footprints, shoreline, bridge tower positions and most heights come from OpenStreetMap (ODbL).
Estimated heights, removed buildings and decorative items are counted or listed under `provenance` in `scenery.json`.
