# Fifth Avenue pilot formats

Positions are meters, `[east, north, elevation]`, from the middle of Fifth and 50th. Yaw is counterclockwise
from east. This matches the live wire. Times are seconds since the run began unless a name says otherwise.

## Places: data/roads/fifth_avenue/features.json

Stable IDs for portals, crossings, stops and counters. Trips start and end at portals. A portal's `modes` says who may use it
and its `kind` says whether traffic enters, leaves, or both. Ignore the `sumo` field.

## Legal turns: data/roads/fifth_avenue/movements.json

A bike, bus, car or taxi may travel only between a `fromPortalId` and `toPortalId` pair listed there. Fifth runs
south, 49th and 51st run west, 50th runs east. Walkers may go between any two walk portals.

## Trips: data/traffic/fifth_avenue/trips.json, written by Agent 2

```json
{
  "format": 1, "basis": "estimated", "seed": 42, "clockStartISO": "2026-10-14T16:45:00-04:00",
  "warmupSec": 900, "measuredSec": [900, 4500],
  "trips": [
    {"id": "walk.00001", "mode": "walk", "departSec": 12, "fromPortalId": "walk_fifth_nw", "toPortalId": "door_saks"},
    {"id": "car.00001", "mode": "car", "departSec": 14, "fromPortalId": "fifth_n", "toPortalId": "50_e"},
    {"id": "bus.M1.0001", "mode": "bus", "departSec": 20, "fromPortalId": "fifth_n", "toPortalId": "fifth_s",
     "bus": {"route": "M1", "tripId": "the GTFS trip id", "scheduledSec": 95, "stops": [{"stopId": "450123", "dwellSec": 25}]}}
  ]
}
```

- `departSec` is when the traveler wants to appear at the portal. Second 900 is 5 p.m.
- A bus that passes without stopping has an empty `stops`. `scheduledSec` is its scheduled time at 50th Street.
- Extra fields are allowed on a trip, for example `basis` or `sourceId`. They become part of the hash.
- Release no trips after second 4500. The run then continues so late travelers can finish.
- Check the file and get its hash:

```sh
.venv/bin/python -c "from tools.fifth.trips import load; print(load('data/traffic/fifth_avenue/trips.json')[1])"
```

## Playback: apps/web/public/fifth/<name>/

Served as static files. `sample` is for building the player. `pilot` will hold the real pair.
Schemas and TypeScript types are in packages/contracts/src/replay.ts.

| File | Schema | Holds |
| --- | --- | --- |
| manifest.json | `ReplayManifest` | What to load, camera, clock, results, trip totals, assumptions, hashes |
| existing.layout.json, proposal.layout.json | `StreetLayout` | Areas to draw, signal heads, stops, widths |
| existing.replay.json, proposal.replay.json | `StreetReplay` | Every traveler's position and every signal change |

- Both replays share `startSec`, so second `t` means the same moment in each. Keep one clock when switching.
- `x`, `y` and `yaw` hold a first value and then changes. `unpack()` returns centimeters and degrees. Divide by 100 for meters.
- A traveler exists from `start` to `start + (x.length - 1) * stepSec`. Interpolate between samples.
- Vehicle and bike positions are the middle of the front bumper. A walker's is the middle of the body's front.
- `signals` is keyed by signal head ID. Use the last change at or before `t`.
- A person missing from a replay has not entered yet or has left. Look in `ledger` for totals.
- A result with `difference: null` has no valid comparison. Zero is a real result and must be shown as no change.
- `status: "illustrative"` means no independent measurement supports it. Say so beside the value.
- Match each result's `assumptionIds` to `assumptions` in the manifest.

## Run protocol

Both layouts get the same trips, seed, signal plan, walking speeds and driving styles. After the last release the run
drains until `cutoffSec`. Every requested trip then counts as arrived, active, waiting to enter, unroutable or removed.
Results compare only travelers who finished in both layouts, and `matched` says how many that was.
