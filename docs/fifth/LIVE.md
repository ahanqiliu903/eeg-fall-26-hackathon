# Fifth Avenue as a live third map

Fifth Avenue, 49th to 51st, runs in the same program as Exit 14 and Lower Manhattan: same engine, scene, controls and
panels. It has no road editor. Its special feature is that Parallel Universes compares two streets instead of two copies
of one: the existing street (left, baseline) and the city's December 2026 proposal (right, main session).

Scene id `fifth_avenue`. Only one period exists, Tuesday 2026-10-20 16:45 to 18:15 New York time. Trips are released
until 18:00. 16:45 to 17:00 is warm-up, so visitors join at 17:05 (`openSec` 1200). Positions everywhere are
[east, north, elevation] in meters from the middle of Fifth and 50th, origin 40.7585437, -73.9772064.

## Files, in data/roads/fifth_avenue

| File | Holds |
| --- | --- |
| scenario.json | The usual manifest for the existing street, plus `proposal: {roadScene, network}` and `window` |
| existing.scene.json, proposal.scene.json | One `RoadScene` per layout, with different versions |
| scenery.json | Buildings, trees and ground shared by both, copied into the scenes |

`lanes` holds only lanes a passenger car, truck or bus may use, internal junction lanes included, with the SUMO lane id.
Parking lanes, sidewalks, crossings and the raised bike lane are scenery.

## New scenery kinds

| Kind | Meaning |
| --- | --- |
| `surface:roadway`, `surface:sidewalk`, `surface:furnishing`, `surface:crosswalk`, `surface:bus`, `surface:bike` | Flat polygon. `heightM` is its height above the road, so curbs show: sidewalk and furnishing 0.15, bike lane 0.08 |
| `signal:vehicle`, `signal:bike`, `signal:walk` | Head. `id` is the head id sent in snapshots. Footprint is the head's position, then a point it faces |
| `stop` | Bus stop. `id` is its name, footprint is the curb line of the stop |
| `tree` | One tree at the first footprint point, `heightM` tall. Footprint needs two points, so repeat it |
| `building:*`, `landmark:*`, `place`, `street:*`, `park`, `land`, `camera_home` | As on the FDR map |

## Wire additions, all optional

Snapshots may carry `walkers` ([id, east, north, yaw], front center), `cyclists`, `signals` and `modes`. Yaw is radians
counterclockwise from east, as for vehicles. Values are rounded to centimeters and hundredths of a radian. Bikes are
never in `vehicles`. `modes` counts trips requested from second 900 on.

`SceneSummary` may carry `layouts` and `window`. `SessionRequest.layout` picks the street for a single run and defaults to
existing. With `compare: true` the main session is the proposal and `baselineId` is the existing street, whatever `layout`
says. `SessionInfo.layout` is the main session's. `referenceSceneVersion` is set in a comparison.
`GET /api/scenes/fifth_avenue?layout=proposal` returns the other street.

Incidents placed during a Fifth Avenue comparison happen on both streets at the same lane id, so the test is fair. This
differs from the other maps, where the baseline stays untouched, and the UI must say so.

## What must stay true

- Both streets get the trips in data/traffic/fifth_avenue/trips.json and the plan in `*.signals.add.xml`. The engine
  reuses tools/fifth/simulate.py for routes, vehicle types and walking settings, so a live run behaves like the
  published pair in docs/fifth/RESULTS.md.
- Never claim bikes or buses get faster. Cars get much slower because the proposal has one general lane and the model
  assumes nobody changes route, time or mode. Say so beside any car number.
- Live numbers are unmatched averages so far. The matched results are the recorded pair's, in
  apps/web/public/fifth/pilot/manifest.json.
