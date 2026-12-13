"""Stable IDs for places in the pilot, shared by trips, simulation and browser. Also the drawable layouts."""

import hashlib
import json
from xml.etree import ElementTree as ET

from . import signals
from .network import BIKEWAY, OUT, WALKS, roadway_edges, stop_line
from .street import (BOARD, CENTERLINE, CROSS, CROSSWALK_M, ENDS, FT, LAYOUTS, NEWS, ORIGIN, PILOT, REACH, SIDE_ROW_FT,
                     SIDE_WALK_FT, SIDES, WALK_ENDS, bands, carriageway, from_latlon, to_map)

MTA = "https://data.ny.gov/d/2ucp-7wg5"
OSM = "https://www.openstreetmap.org/"
WHEELS = ["bike", "bus", "car", "taxi"]
SIDE = {"w": "west", "e": "east"}


def point(u, v, z=0.0):
    return [round(c, 3) for c in (*to_map(u, v), z)]


def walk_place(layout, side, u):
    """Edge and position of a spot on an avenue sidewalk."""
    for name, (a, b) in WALKS.items():
        top = WALK_ENDS[0] if a == "wn" else CROSS[a]
        bottom = WALK_ENDS[1] if b == "ws" else CROSS[b]
        if top <= u <= bottom:
            return dict(edge=f"W{name}{side}", u=u)
    raise ValueError(u)


def portals():
    out = []

    def add(key, modes, kind, name, u, v, existing, proposal=None, basis="observed", source=OSM):
        out.append(dict(id=key, modes=modes, kind=kind, name=name, position=point(u, v), basis=basis, sourceUrl=source,
                        sumo=dict(existing=existing, proposal=proposal or existing)))

    add("fifth_n", WHEELS, "entry", "Fifth Avenue from the north", ENDS[0], 0, dict(edge="A53", bike="A53"), dict(edge="A53", bike="B53"))
    add("fifth_s", WHEELS, "exit", "Fifth Avenue to the south", ENDS[1], 0, dict(edge="A48", bike="A48"), dict(edge="A48", bike="B48"))
    for name, street in SIDES.items():
        for compass, sign in (("w", 1), ("e", -1)):
            entry = (compass == "w") == (street.direction > 0)
            edge = f"S{name}{'i' if entry else 'o'}"
            add(f"{name}_{compass}", WHEELS, "entry" if entry else "exit", f"{name}th Street, {SIDE[compass]} of Fifth".replace("51th", "51st"),
                CROSS[name], sign * REACH, dict(edge=edge, bike=edge))
            for side, s in (("n", -1), ("s", 1)):
                u = CROSS[name] + s * (SIDE_ROW_FT / 2 - SIDE_WALK_FT / 2) * FT
                add(f"walk_{name}_{compass}{side}", ["walk"], "both",
                    f"{'North' if side == 'n' else 'South'} sidewalk of {name}th Street, {SIDE[compass]} of Fifth".replace("51th", "51st"),
                    u, sign * REACH, dict(edge=f"W{name}{compass}{side}", at="far"))
    for side in "we":
        for key, u, label in (("n", WALK_ENDS[0], "north"), ("s", WALK_ENDS[1], "south")):
            v = {"w": 1, "e": -1}[side] * 12.5
            add(f"walk_fifth_{key}{side}", ["walk"], "both", f"{SIDE[side].title()} sidewalk of Fifth, {label} end", u, v,
                walk_place("existing", side, u))
    middle = (CROSS["50"] + CROSS["49"]) / 2
    # The gardens' opening is the gap between two sidewalk ways in OpenStreetMap, 33.8 to 46.0 m south of 50th.
    doors = [("channel_gardens", "Channel Gardens", "w", 39.9, "observed"), ("saks", "Saks Fifth Avenue", "e", middle, "assumed"),
             ("cathedral", "St. Patrick's Cathedral", "e", CROSS["51"] / 2, "assumed"),
             ("atlas_court", "Rockefeller Center, Atlas courtyard", "w", CROSS["51"] / 2, "assumed")]
    for key, name, side, u, basis in doors:
        add(f"door_{key}", ["walk"], "both", name, u, {"w": 15.24, "e": -15.24}[side], walk_place("existing", side, u), basis=basis,
            source=OSM if basis == "observed" else BOARD.replace("page=3", "page=7"))
    return out


# In service in the MTA's September 2026 stop list, retrieved 2026-12-13.
STOPS = {
    "450123": dict(name="5 Av/W 50 St", latlon=(40.758663, -73.977155), routes=["M1", "M2", "M3"], edge="A51"),
    "400515": dict(name="5 Av/W 49 St", latlon=(40.758031, -73.977678), routes=["M4", "M5"], edge="A50p"),
    "450046": dict(name="5 Av/W 51 St, before 51st", latlon=(40.759315, -73.976742), routes=["BxM6", "BxM7", "BxM8", "BxM9", "BxM10"], edge="A52p"),
    # The next two are published at the corner itself. A bus standing there would cover the crosswalk, so they sit just past it.
    "450122": dict(name="5 Av/W 51 St, after 51st", latlon=(40.759158, -73.976839), routes=["BxM11"], edge="A51", lengthM=14.0,
                   frontU=-54.0, basis="assumed"),
    "402171": dict(name="E 50 St/5 Av", latlon=(40.758431, -73.977104), routes=["M50"], edge="S50o", lengthM=14.0, frontV=-34.0, basis="assumed"),
    "402189": dict(name="W 49 St/5 Av", latlon=(40.758113, -73.978021), routes=["M50"], edge="S49o", lengthM=14.0, frontV=37.0),
}
STOP_M = 27.0  # assumed: room for two buses, less than a marked zone


def stops(west=roadway_edges("existing")[0]):
    out = []
    for key, stop in STOPS.items():
        if stop["edge"][0] == "S":
            # The curb on the right of the one-way traffic.
            name = stop["edge"][1:3]
            u = CROSS[name] + SIDES[name].direction * (SIDES[name].width_ft * FT / 2 - 1)
            place = dict(frontV=stop["frontV"], position=point(u, stop["frontV"]))
        else:
            line = {"A52p": "51", "A51": "50", "A50p": "49"}[stop["edge"]]
            front = stop.get("frontU", min(from_latlon(*stop["latlon"])[0], stop_line(line, -1) - 1))
            place = dict(frontU=round(front, 2), position=point(front, west + 1))
        out.append(dict(id=key, name=stop["name"], routes=stop["routes"], edge=stop["edge"], lane=0, **place,
                        lengthM=stop.get("lengthM", STOP_M), basis=stop.get("basis", "observed"), sourceUrl=MTA))
    return out


def counters():
    return [
        dict(id="site65", name="NYC DOT pedestrian site 65, between 50th and 51st", mode="walk", sides=["w", "e"], u=-40.2,
             basis="assumed", note="DOT counts both sidewalks midblock. The exact line is not published, so this one is the block's middle."),
        dict(id="bike51", name="Bicycles passing 51st Street", mode="bike", sides=["road"], u=CROSS["51"] + 14,
             basis="assumed", note="DOT names 51st Street without a line."),
    ]


def features():
    return dict(
        format=1, originLatLon=ORIGIN, extent="49th–51st",
        frame="u is meters south of the middle of 50th Street, v is meters west of the avenue's middle. Positions are [east, north, elevation].",
        intersections=[dict(id=n, name=f"Fifth Avenue and {n}{'st' if n == '51' else 'th'} Street", position=point(CROSS[n], 0),
                            signalIds=[n]) for n in PILOT],
        crossings=[dict(id=f"{n}.cross.{arm}", intersectionId=n, crosses="avenue" if arm in ("north", "south") else "street",
                        basis="observed", note="Marked, signalled crossing in OpenStreetMap, 2026-12-13. Not checked on site.")
                   for n in PILOT for arm in ("north", "east", "south", "west")],
        midblockCrossings=dict(items=[], note="None is mapped between 49th and 51st, so none is modelled."),
        openingView=dict(intersectionId="50", crossingId="50.cross.north"),
        portals=portals(), stops=stops(), counters=counters())


def box(u0, u1, v0, v1):
    return [point(u0, v0), point(u0, v1), point(u1, v1), point(u1, v0)]


def layout_file(layout):
    net = ET.parse(OUT / f"{layout}.net.xml")
    surfaces = []

    def add(key, kind, outline, walkable, basis):
        surfaces.append(dict(id=key, kind=kind, outline=outline, walkable=walkable, basis=basis))

    west, east = carriageway(layout)
    add("avenue", "roadway", box(*ENDS, west, east), False, "observed" if layout == "existing" else "derived")
    for name, street in SIDES.items():
        half = street.width_ft * FT / 2
        add(f"street_{name}", "roadway", box(CROSS[name] - half, CROSS[name] + half, REACH, -REACH), False, "observed")
    edges = sorted(CROSS[n] for n in PILOT)
    clear = SIDE_ROW_FT / 2 * FT
    blocks = [(WALK_ENDS[0], edges[0] - clear), (edges[0] + clear, edges[1] - clear), (edges[1] + clear, edges[2] - clear),
              (edges[2] + clear, WALK_ENDS[1])]
    count = {}
    for strip, a, b in bands(layout):
        n = count[strip.kind] = count.get(strip.kind, 0) + 1
        if strip.kind in ("walk", "furnishing"):
            for i, (u0, u1) in enumerate(blocks):
                if strip.kind == "furnishing":
                    add(f"furnishing_{n}_{i}", "furnishing", box(u0, u1, a, b), False, strip.basis)
        else:
            kind = {"bus": "bus_lane", "bike": "bike_lane", "general": "lane"}[strip.kind]
            add(f"{strip.kind}_{n}", kind, box(*ENDS, a, b), False, strip.basis)
    # Straight from the simulation, so what is drawn as walkable is where people can walk.
    for e in net.iter("edge"):
        kind, lane = e.get("function"), e.find("lane")
        shape = [tuple(map(float, p.split(",")[:2])) for p in lane.get("shape").split()]
        if kind == "walkingarea":
            add(f"corner{e.get('id').replace(':', '_')}", "sidewalk", [[*p, 0.0] for p in shape], True, "assumed")
        elif kind == "crossing" or e.get("id")[0] == "W":
            (x0, y0), (x1, y1) = shape[0], shape[-1]
            length = ((x1 - x0) ** 2 + (y1 - y0) ** 2) ** 0.5
            w = float(lane.get("width")) / 2
            nx, ny = -(y1 - y0) / length * w, (x1 - x0) / length * w
            outline = [[round(x, 3), round(y, 3), 0.0] for x, y in ((x0 + nx, y0 + ny), (x1 + nx, y1 + ny), (x1 - nx, y1 - ny), (x0 - nx, y0 - ny))]
            if kind == "crossing":
                name = e.get("id").split("_")[0][1:]
                add(signals.crossing_id(net, name, e.get("id")), "crossing", outline, True, "observed")
            else:
                side = len(e.get("id")) == 4 and e.get("id")[3] in "we"
                add(f"walk_{e.get('id')[1:]}", "sidewalk", outline, True,
                    ("observed" if layout == "existing" else "city_proposal") if side else "assumed")

    heads = []
    for name in PILOT:
        groups = {}
        for i, (a, b, turn, kind, along) in enumerate(signals.links(net, name)):
            groups.setdefault((a if kind != "walk" else b, kind), []).append((i, a, b, turn))
        for (edge, kind), members in groups.items():
            if kind == "walk":
                lane = next(e.find("lane") for e in net.iter("edge") if e.get("id") == edge)
                ends = [tuple(map(float, p.split(",")[:2])) for p in lane.get("shape").split()]
                key = signals.crossing_id(net, name, edge)
                for end, (here, there) in enumerate(((ends[0], ends[-1]), (ends[-1], ends[0]))):
                    heads.append((f"{key}.{end}", name, kind, [key], [*here, 3.0], (there, here), members[0][0]))
            else:
                lane = next(e.findall("lane") for e in net.iter("edge") if e.get("id") == edge)
                a, b = (tuple(map(float, p.split(",")[:2])) for p in lane[len(lane) // 2].get("shape").split()[-2:])
                straight = [m for m in members if m[3] == "s"] or members
                move = "avenue" if edge[0] in "AB" else "street"
                ids = sorted({f"{name}.{move}.through" if t == "s" else f"{name}.{move}.to_{'street' if move == 'avenue' else 'avenue'}" for _, _, _, t in members})
                heads.append((f"{name}.{move}.{kind}", name, kind, ids, [*b, 5.0], (b, a), straight[0][0]))
    from math import atan2
    return dict(
        format=1, layout=layout, originLatLon=ORIGIN, networkSha256=hashlib.sha256((OUT / f"{layout}.net.xml").read_bytes()).hexdigest(),
        signalsSha256=signals.digest(layout), surfaces=surfaces,
        signalHeads=[dict(id=k, intersectionId=n, kind=kind, movementIds=ids, position=[round(c, 3) for c in p],
                          yaw=round(atan2(a[1] - b[1], a[0] - b[0]), 4)) for k, n, kind, ids, p, (a, b), _ in heads],
        stops=[dict(id=s["id"], name=s["name"], position=s["position"], lengthM=s["lengthM"],
                    basis=s["basis"] if layout == "existing" else "assumed") for s in stops(west)],
        widths=[dict(id="walk_clear", label="Clear walking path, each side", meters=round(next(s.feet for s in LAYOUTS[layout] if s.kind == "walk") * FT, 3),
                     basis="observed" if layout == "existing" else "city_proposal"),
                dict(id="curb_to_curb", label="Distance to cross Fifth Avenue", meters=round(west - east, 3),
                     basis="observed" if layout == "existing" else "derived")]), {k: (n, i) for k, n, _, _, _, _, i in heads}


ASSUMPTIONS = [
    dict(id="signal_timing", basis="assumed", sourceUrl="https://www.nyc.gov/html/dot/html/infrastructure/signals.shtml",
         text="Signals run an assumed 90-second plan with 50 seconds for the avenue and a 7-second head start for walkers. The city does not publish the timing. Both layouts use the same plan.",
         affects=["walk.crossing_wait", "walk.trip_time", "bike.trip_time", "bus.trip_time", "car.trip_time", "car.queue"]),
    dict(id="bike_lane_width", basis="derived", sourceUrl=NEWS,
         text="The bike lane is 6.4 ft wide with its buffer. That is what remains of the 100 ft street after the published 21.8 ft walking paths, 11 ft lanes and 8.5 ft planting zones. The city has not published its width.",
         affects=["bike.trip_time"]),
    dict(id="lanes_2026", basis="derived", sourceUrl=BOARD,
         text="The proposal keeps the 11 ft lanes and 8.5 ft planting zones of the 2024 section, with the bike lane on the east side as in the 2026 rendering.",
         affects=["walk.crossing_distance", "car.trip_time"]),
    dict(id="turn_conflict", basis="assumed", sourceUrl=None,
         text="Cars turning left onto 50th Street yield to bikes going straight. There is no separate bike signal.",
         affects=["bike.trip_time", "car.queue"]),
    dict(id="stops_kept", basis="assumed", sourceUrl=MTA,
         text="Bus stops stay where they are in the proposal, and a stopping bus stands for the same assumed time in both layouts. Two stops published at a corner are placed just past the crosswalk.", affects=["bus.trip_time", "bus.dwell"]),
    dict(id="turns_signs", basis="assumed", sourceUrl=OSM,
         text="Every turn that the one-way streets allow is treated as legal. Signs were not checked on site.", affects=["car.queue", "car.trip_time"]),
    dict(id="boundary", basis="assumed", sourceUrl=None,
         text="Traffic leaves freely past 48th Street. Signals at 52nd and 48th only pace the avenue.", affects=["car.queue", "car.trip_time"]),
    dict(id="side_streets", basis="assumed", sourceUrl=CENTERLINE,
         text="Side streets are 60 ft between buildings with 10 ft of clear walking path on each side, and do not change in the proposal.", affects=["walk.trip_time"]),
    dict(id="no_midblock", basis="assumed", sourceUrl=OSM, text="People cross only at the marked corners.", affects=["walk.trip_time"]),
]

SOURCES = [
    dict(id="osm", version="2026-12-13T05:31:36Z", retrieved="2026-12-13", sourceUrl=OSM, use="Intersection positions, crossings, turn lanes, Channel Gardens opening",
         note="© OpenStreetMap contributors, ODbL. Volunteer data, not a survey."),
    dict(id="centerline", version="updated 2020-08-28 and later", retrieved="2026-12-13", sourceUrl=CENTERLINE, use="Roadway widths (54 ft avenue, 30 to 32 ft streets), directions, 25 mph limit"),
    dict(id="board2024", version="2024-10-29", retrieved="2026-12-13", sourceUrl=BOARD, use="Existing cross-section: 15 + 8 + 10 + 11 + 11 + 11 + 11 + 8 + 15 ft. Carried-over 11 ft lanes and 8.5 ft planting zones",
         note="A typical section. Exceptions on these two blocks were not checked."),
    dict(id="news2026", version="2026-12-10", retrieved="2026-12-13", sourceUrl=NEWS, use="100 ft street, 21.8 ft clear path each side, two bus lanes, raised southbound bike lane. Its side comes from the rendering"),
    dict(id="mta_stops", version="2026Sep", retrieved="2026-12-13", sourceUrl=MTA, use="Six bus stops and their routes"),
]

if __name__ == "__main__":
    (OUT / "features.json").write_text(json.dumps(features(), indent=1, ensure_ascii=False) + "\n")
    (OUT / "assumptions.json").write_text(json.dumps(dict(sources=SOURCES, assumptions=ASSUMPTIONS), indent=1, ensure_ascii=False) + "\n")
    for name in LAYOUTS:
        data, _ = layout_file(name)
        print(name, len(data["surfaces"]), "surfaces", len(data["signalHeads"]), "heads")
