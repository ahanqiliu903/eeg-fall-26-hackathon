"""Write both Fifth Avenue layouts as road scenes for the live map.

Lanes come from the SUMO networks, ground and signals from features.py, and buildings from scenery.json.
"""

import hashlib
import json
from math import cos, sin

import sumolib

from .features import ASSUMPTIONS, SOURCES, box, layout_file, point, portals, stops
from .network import OUT, roadway_edges, side_half, stop_line
from .scenery import LINE, SIDE, STREETS
from .street import (CROSS, CROSSWALK_M, ENDS, FT, LAYOUTS, ORIGIN, PILOT, REACH, SIDE_WALK_FT, SIDES, WALK_ENDS, bands, carriageway,
                     to_street)

CLASSES = ("passenger", "truck", "bus")
CURB_M, BIKE_M, PAINT_M = 0.15, 0.08, 0.01
WALKED = 1.8  # how far past the building line the simulated corners reach
TREE_GAP_M = 9.0  # assumed, and the same on both streets
NAMES = {"49": "49th Street", "50": "50th Street", "51": "51st Street"}


def usable(lane):
    return [c for c in CLASSES if lane.allows(c)]


def roads(layout):
    net = sumolib.net.readNet(str(OUT / f"{layout}.net.xml"), withInternal=True)
    segments, lanes = [], []
    for edge in net.getEdges(withInternal=True):
        key, ids = edge.getID(), []
        for lane in edge.getLanes():
            if not usable(lane):
                continue
            after = [net.getLane(c.getViaLaneID() or c.getToLane().getID()) for c in lane.getOutgoing()]
            ids.append(lane.getID())
            lanes.append(dict(
                id=lane.getID(), segmentId=key, centerline=[[x, y, 0.0] for x, y in lane.getShape()],
                widthM=lane.getWidth(), lengthM=lane.getLength(), speedLimitMps=lane.getSpeed(), allowedClasses=usable(lane),
                nextLaneIds=list(dict.fromkeys(n.getID() for n in after if usable(n))), surface="asphalt", bridge=False))
        if ids:
            name = "Junction" if key[0] == ":" else "Fifth Avenue" if key[0] == "A" else NAMES[key[1:3]]
            segments.append(dict(id=key, name=name, laneIds=ids))
    drivable = {s["id"]: s["laneIds"] for s in segments}
    gates = [dict(id=p["id"], kind=p["kind"], laneIds=drivable[p["sumo"][layout]["edge"]]) for p in portals() if "car" in p["modes"]]
    return segments, lanes, gates


def item(key, kind, footprint, height=0.0):
    return dict(id=key, kind=kind, footprint=footprint, heightM=height)


def reach(name):
    """From the middle of a side street to the far edge of its crosswalks, where the rounded corner ends."""
    return side_half(name) + 1.5 + CROSSWALK_M


def strips():
    """Where the avenue's furnishing strips run, between the corners."""
    order = sorted(PILOT, key=CROSS.get)
    return list(zip([WALK_ENDS[0], *(CROSS[n] + reach(n) for n in order)], [*(CROSS[n] - reach(n) for n in order), WALK_ENDS[1]]))


def ground(layout, data):
    """Paint stops at the crosswalks, and the bike lane comes down to the road at each corner."""
    out, curbs = [], carriageway(layout)
    cuts = [(stop_line(n, -1), stop_line(n, 1)) if n in PILOT else (CROSS[n] - SIDE, CROSS[n] + SIDE) for n in sorted(CROSS, key=CROSS.get)]
    runs = list(zip([ENDS[0], *(b for _, b in cuts)], [*(a for a, _ in cuts), ENDS[1]]))
    for s in data["surfaces"]:
        key, kind, outline = s["id"], s["kind"], s["outline"]
        frame = [to_street(*p[:2]) for p in outline]
        us, vs = zip(*frame)
        if kind in ("bus_lane", "bike_lane"):
            paint, height = ("surface:bus", 0.0) if kind == "bus_lane" else ("surface:bike", BIKE_M)
            out += [item(f"{key}.{i}", paint, box(*run, vs[0], vs[1]), height) for i, run in enumerate(runs)]
            if kind == "bike_lane":
                out += [item(f"{key}.at{n}", paint, box(CROSS[n] - side_half(n) - 1.5, CROSS[n] + side_half(n) + 1.5, vs[0], vs[1]), PAINT_M) for n in PILOT]
        elif kind == "furnishing":
            run = min(strips(), key=lambda r: abs(sum(r) - min(us) - max(us)))
            out.append(item(key, "surface:furnishing", box(*run, vs[0], vs[1]), CURB_M))
        elif kind != "lane":
            out.append(item(key, f"surface:{'crosswalk' if kind == 'crossing' else kind}", outline, CURB_M if kind == "sidewalk" else 0.0))
        if key.startswith("corner"):  # asphalt between the rounded curb and the two straight ones
            name = min(PILOT, key=lambda n: abs(CROSS[n] - us[0]))
            at, half, curb = CROSS[name], side_half(name), curbs[0] if vs[0] > 0 else curbs[1]
            far, wide = max(abs(u - at) for u in us), max(map(abs, vs))
            bend = [(abs(v), p) for (u, v), p in zip(frame, outline)
                    if not (abs(u - at) > far - .01 and abs(v) > abs(curb) + .1) and not (abs(v) > wide - .01 and abs(u - at) > half + .1)]
            out.append(item(f"{key}.road", "surface:roadway", [point(at + (half if us[0] > at else -half), curb), *(p for _, p in sorted(bend))]))
    return out + beyond(layout, curbs)


def beyond(layout, curbs):
    """Curbs on side streets, and the avenue's sidewalks out to both ends. The simulation has nobody there."""
    out = []

    def add(kind, *edges):
        out.append(item(f"{kind}.{len(out)}", f"surface:{kind}", box(*edges), CURB_M if kind != "roadway" else 0.0))

    for name, at in CROSS.items():
        half, pilot = side_half(name) if name in PILOT else STREETS[name][1], name in PILOT
        walk = SIDE - SIDE_WALK_FT * FT
        for west in (1, -1):
            for south in (1, -1):
                if pilot:
                    add("furnishing", at + south * half, at + south * walk, west * (LINE + WALKED), west * REACH)
                else:
                    add("furnishing", at + south * half, at + south * walk, west * LINE, west * REACH)
                    add("sidewalk", at + south * walk, at + south * SIDE, west * LINE, west * REACH)
                    add("sidewalk", at + south * half, at + south * SIDE, curbs[0 if west > 0 else 1], west * LINE)
            if not pilot:
                add("roadway", at - half, at + half, curbs[0 if west > 0 else 1], west * REACH)
    north, south = min(CROSS.values()), max(CROSS.values())
    ends = [(STREETS["53"][0] + STREETS["53"][1], north - SIDE), (north + SIDE, WALK_ENDS[0]), (WALK_ENDS[1], south - SIDE),
            (south + SIDE, STREETS["47"][0] - STREETS["47"][1])]
    for strip, a, b in bands(layout):
        if strip.kind in ("walk", "furnishing"):
            for run in ends:
                add("sidewalk" if strip.kind == "walk" else "furnishing", *run, a, b)
    return out


def furniture(layout, data):
    out = []
    for h in data["signalHeads"]:
        x, y, z = h["position"]
        # The file gives the direction of travel. A walker's head already looks across the street at whoever is coming.
        s = 1 if h["kind"] == "walk" else -1
        out.append(item(h["id"], f"signal:{h['kind']}", [[x, y, z], [round(x + s * cos(h["yaw"]), 3), round(y + s * sin(h["yaw"]), 3), z]]))
    west = roadway_edges(layout)[0]
    waiting = []
    for s in stops(west):
        if "frontU" in s:
            waiting.append((s["frontU"] - s["lengthM"], s["frontU"]))
            line = [(waiting[-1][0], west), (waiting[-1][1], west)]
        else:
            side = SIDES[s["edge"][1:3]]
            u = CROSS[s["edge"][1:3]] + side.direction * side.width_ft * FT / 2
            line = [(u, s["frontV"] + side.direction * s["lengthM"]), (u, s["frontV"])]
        out.append(item(s["name"], "stop", [point(*p) for p in line]))
    n = 0
    for strip, a, b in bands(layout):
        if strip.kind == "furnishing":
            for u0, u1 in strips():
                count = int((u1 - u0 - 6) // TREE_GAP_M) + 1
                for k in range(count):
                    u = (u0 + u1) / 2 + (k - (count - 1) / 2) * TREE_GAP_M
                    if a > 0 and any(p - 2 < u < q + 2 for p, q in waiting):
                        continue
                    n += 1
                    out.append(item(f"tree.{n}", "tree", [point(u, (a + b) / 2)] * 2, round(7 + sin(n * 2.4), 1)))
    return out


def scene(layout):
    data, _ = layout_file(layout)
    segments, lanes, gates = roads(layout)
    shared = OUT / "scenery.json"
    scenery = ground(layout, data) + furniture(layout, data) + (json.loads(shared.read_text())["scenery"] if shared.exists() else [])
    out = dict(originLatLon=ORIGIN, metersPerUnit=1, roadSegments=segments, lanes=lanes, portals=gates, scenery=scenery)
    return dict(version=f"fifth-{layout}-" + hashlib.sha256(json.dumps(out).encode()).hexdigest()[:12], **out)


MANIFEST = dict(
    id="fifth_avenue", displayName="Fifth Avenue — Rockefeller Center", region="New York, New York",
    roadScene="existing.scene.json", network="existing.net.xml", demandProfileId="fifth_avenue", provenance="provenance.json",
    proposal=dict(roadScene="proposal.scene.json", network="proposal.net.xml"),
    window=dict(startTimeISO="2026-10-20T16:45:00-04:00", durationSec=5400, openSec=1200))


DRAWN = [
    "Street trees stand every 9 m in the furnishing strips of both layouts, outside bus stops and corners. They are not counted from the street or from the city's design.",
    "Bus lane paint stops at the crosswalks, and the raised bike lane meets the road there. Both are drawing choices.",
    "Sidewalks past the walking area, 52nd Street and 48th Street are drawn but have no people and no cross traffic.",
]


def provenance():
    """Same records as the other two roads use. assumptions.json holds the detail."""
    def record(url, period, place, quality, *notes):
        return dict(sourceUrl=url, dateRetrieved="2026-12-13", sourcePeriod=period, location=place, quality=quality, assumptions=list(notes))

    out = [record(s["sourceUrl"], s["version"], "Fifth Avenue, 49th to 51st Street", "observed", s["use"], *([s["note"]] if "note" in s else [])) for s in SOURCES]
    shared = OUT / "scenery.json"
    if shared.exists():
        out.append(json.loads(shared.read_text())["provenance"])
    return out + [record(None, "Modeling assumptions", "Fifth Avenue, 49th to 51st Street", "estimated", *(a["text"] for a in ASSUMPTIONS), *DRAWN)]


def dump(value, **kwargs):
    return json.dumps(value, ensure_ascii=False, **kwargs) + "\n"


def files():
    out = {f"{name}.scene.json": dump(scene(name), separators=(",", ":")) for name in LAYOUTS}
    return out | {"scenario.json": dump(MANIFEST, indent=2), "provenance.json": dump(provenance(), indent=1)}


if __name__ == "__main__":
    for name, text in files().items():
        (OUT / name).write_text(text)
        print(name, len(text) // 1024, "KB")
