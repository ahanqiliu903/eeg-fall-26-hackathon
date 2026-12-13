"""Build one SUMO network per layout from the measured street.

Sidewalks and the raised bike lane are edges of their own beside the roadway. Crosswalks then run from curb to
curb, and turning cars meet cyclists as crossing traffic.
"""

from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from xml.etree import ElementTree as ET

from .street import (CROSS, CROSSWALK_M, ENDS, FT, PILOT, POCKET_M, REACH, SIDE_LANE_FT, SIDE_ROW_FT, SIDE_WALK_FT, SIDES,
                     WALK_ENDS, bands, carriageway, to_map)

CAR = "passenger taxi"
PARKING = "delivery"  # nobody in the demand uses it. netconvert leaves fully closed lanes out of crossings.
SPEED = 25 * 0.44704  # posted, NYC Street Centerline
ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "data/roads/fifth_avenue"


def side_half(name):
    return SIDES[name].width_ft * FT / 2


def stop_line(name, sign):
    """Where traffic waits, clear of the crosswalk. `sign` is -1 for the north arm."""
    return CROSS[name] + sign * (side_half(name) + 1.5 + CROSSWALK_M + 1.5)


def pocket(name):
    return stop_line(name, -1) - POCKET_M


# Avenue roadway: edge -> (from node, to node, northern end, southern end).
AVENUE = {
    "A53": ("n", "52", ENDS[0], CROSS["52"]), "A52": ("52", "p51", CROSS["52"], pocket("51")),
    "A52p": ("p51", "51", pocket("51"), CROSS["51"]), "A51": ("51", "50", CROSS["51"], CROSS["50"]),
    "A50": ("50", "p49", CROSS["50"], pocket("49")), "A50p": ("p49", "49", pocket("49"), CROSS["49"]),
    "A49": ("49", "48", CROSS["49"], CROSS["48"]), "A48": ("48", "s", CROSS["48"], ENDS[1]),
}
BIKEWAY = {
    "B53": ("n", "52", ENDS[0], CROSS["52"]), "B52": ("52", "51", CROSS["52"], CROSS["51"]),
    "B51": ("51", "50", CROSS["51"], CROSS["50"]), "B50": ("50", "49", CROSS["50"], CROSS["49"]),
    "B49": ("49", "48", CROSS["49"], CROSS["48"]), "B48": ("48", "s", CROSS["48"], ENDS[1]),
}
WALKS = {"52": ("wn", "51"), "51": ("51", "50"), "50": ("50", "49"), "49": ("49", "ws")}  # block south of each street


def roadway_lanes(layout):
    return [s for s, _, _ in bands(layout) if s.kind in ("bus", "general")]


def roadway_edges(layout):
    inner = [(a, b) for s, a, b in bands(layout) if s.kind in ("bus", "general")]
    return inner[0][0], inner[-1][1]


def build(layout):
    nodes, edges, cons = map(ET.Element, ("nodes", "edges", "connections"))
    lanes = roadway_lanes(layout)
    buses = [i for i, s in enumerate(lanes) if s.kind == "bus"]
    general = [i for i, s in enumerate(lanes) if s.kind == "general"]
    raised = any(s.kind == "bike" for s, _, _ in bands(layout))

    def node(key, u, v, kind="priority"):
        x, y = to_map(u, v)
        ET.SubElement(nodes, "node", id=key, x=f"{x:.3f}", y=f"{y:.3f}", type=kind)

    def edge(key, a, b, path, widths, allow, speed=SPEED, priority=3):
        e = ET.SubElement(edges, "edge", id=key, **{"from": a}, to=b, numLanes=str(len(widths)), speed=f"{speed:.3f}",
                          priority=str(priority), spreadType="center",
                          shape=" ".join("{:.3f},{:.3f}".format(*to_map(*p)) for p in path))
        for i, (w, who) in enumerate(zip(widths, allow)):
            ET.SubElement(e, "lane", index=str(i), width=f"{w:.3f}", allow=who)

    def link(a, b, i, j, who=None):
        c = ET.SubElement(cons, "connection", **{"from": a}, to=b, fromLane=str(i), toLane=str(j))
        if who:
            c.set("allow", who)

    for key in CROSS:
        node(key, CROSS[key], 0, "traffic_light")
    for key, u in (("n", ENDS[0]), ("s", ENDS[1]), ("p51", pocket("51")), ("p49", pocket("49"))):
        node(key, u, 0)

    west, east = roadway_edges(layout)
    middle = (west + east) / 2
    shared = CAR + ("" if raised else " bicycle")
    for key, (a, b, start, stop) in AVENUE.items():
        turn = key.endswith("p")  # cars may enter the bus lanes here, only to turn right
        edge(key, a, b, [(start, middle), (stop, middle)], [s.feet * FT for s in lanes],
             ["bus " + shared if s.kind == "bus" and turn else "bus" if s.kind == "bus" else shared for s in lanes])
    if raised:
        _, bike_west, bike_east = next(b for b in bands(layout) if b[0].kind == "bike")
        v = (bike_west + bike_east) / 2
        for key, (a, b, start, stop) in BIKEWAY.items():
            edge(key, a, b, [(start, v), (stop, v)], [bike_west - bike_east], ["bicycle"])

    walk = {side: next((a, b) for s, a, b in (bands(layout) if side == "w" else bands(layout)[::-1]) if s.kind == "walk")
            for side in "we"}
    for key, u in (("wn", WALK_ENDS[0]), ("ws", WALK_ENDS[1])):
        for side in "we":
            node(key + side, u, sum(walk[side]) / 2)
    for key, (a, b) in WALKS.items():
        for side in "we":
            ends = [n + side if n[0] == "w" else n for n in (a, b)]
            us = [WALK_ENDS[0] if n == "wn" else WALK_ENDS[1] if n == "ws" else CROSS[n] for n in (a, b)]
            v = sum(walk[side]) / 2
            edge(f"W{key}{side}", *ends, [(us[0], v), (us[1], v)], [walk[side][0] - walk[side][1]], ["pedestrian"], 2, 1)

    for name, street in SIDES.items():
        # `sign` is +1 on the side traffic comes from.
        for part, sign in (("i", -street.direction), ("o", street.direction)):
            away = f"{name}{part}"
            compass = "e" if sign > 0 else "w"
            v = -sign * REACH  # east is negative v
            node(away, CROSS[name], v)
            count = street.lanes_in if part == "i" else street.lanes_out
            widths, allow = [SIDE_LANE_FT * FT] * count, [f"bus {CAR} bicycle"] * count
            if part == "o" and street.bike_out:
                widths.append(5 * FT)
                allow.append("bicycle")
            # Parking lanes fill the street to its measured width, so crossings have their real length.
            spare = (street.width_ft * FT - sum(widths)) / 2
            widths, allow = [spare, *widths, spare], [PARKING, *allow, PARKING]
            if part == "o" and name in ("49", "50"):
                allow[0] += " bus"  # the M50 pulls over to the curb here
            path = [(CROSS[name], v), (CROSS[name], 0)]
            if part == "i":
                edge(f"S{name}i", away, name, path, widths, allow, priority=2)
            else:
                edge(f"S{name}o", name, away, path[::-1], widths, allow, priority=2)
            for side, s in (("n", -1), ("s", 1)):
                # The clear path runs along the buildings.
                u = CROSS[name] + s * (SIDE_ROW_FT / 2 - SIDE_WALK_FT / 2) * FT
                node(f"{away}{side}", u, v)
                edge(f"W{name}{compass}{side}", f"{away}{side}", name, [(u, v), (u, 0)], [SIDE_WALK_FT * FT],
                     ["pedestrian"], 2, 1)

    # Along the avenue. Cars may not go straight on from the bus lanes.
    last = general[-1]
    for a, b in (("A53", "A52"), ("A52", "A52p"), ("A52p", "A51"), ("A51", "A50"), ("A50", "A50p"), ("A50p", "A49"), ("A49", "A48")):
        for i in range(len(lanes)):
            link(a, b, i, i, "bus" if i in buses and a.endswith("p") else None)
    if raised:
        chain = list(BIKEWAY)
        for a, b in zip(chain, chain[1:]):
            link(a, b, 0, 0)
    # Lane 0 of a side street is parking, so its moving lanes start at 1.
    link("A52p", "S51o", 0, 1, shared)
    link("A50p", "S49o", 0, 1, shared)
    link("A51", "S50o", last, 1)
    if raised:
        link("B51", "S50o", 0, 1)
        link("B52", "S51o", 0, 2)
        link("B50", "S49o", 0, 1)
    # On westbound streets the left lane turns south. On 50th the right lane does.
    for name in ("51", "49"):
        link(f"S{name}i", f"S{name}o", 1, 1)
        link(f"S{name}i", f"A{name}", 2, last, CAR if raised else None)
        if SIDES[name].bike_out:
            link(f"S{name}i", f"S{name}o", 1, 2, "bicycle")
        if raised:
            link(f"S{name}i", f"B{name}", 2, 0)
    link("S50i", "S50o", 2, 1)
    link("S50i", "A50", 1, general[0], CAR if raised else None)
    if raised:
        link("S50i", "B50", 1, 0)

    into = {"51": "A52p", "50": "A51", "49": "A50p"}
    bikes_into = {"51": "B52", "50": "B51", "49": "B50"}
    for name in PILOT:
        arms = {"north": [into[name]] + ([bikes_into[name]] if raised else []),
                "south": [f"A{name}"] + ([f"B{name}"] if raised else []),
                SIDES[name].direction: [f"S{name}o"], -SIDES[name].direction: [f"S{name}i"]}
        for members in arms.values():
            ET.SubElement(cons, "crossing", node=name, edges=" ".join(members), priority="true", width=f"{CROSSWALK_M}")

    OUT.mkdir(parents=True, exist_ok=True)
    target = OUT / f"{layout}.net.xml"
    with TemporaryDirectory() as tmp:
        for f in (nodes, edges, cons):
            ET.ElementTree(f).write(Path(tmp) / f.tag)
        done = subprocess.run([
            str(Path(sys.executable).parent / "netconvert"), "-n", "nodes", "-e", "edges", "-x", "connections",
            "--plain.extend-edge-shape", "false", "--offset.disable-normalization", "--no-turnarounds",
            "--walkingareas", "--junctions.internal-link-detail", "8", "--default.junctions.radius", "4",
            "--tls.default-type", "static", "-o", "net.xml",
        ], cwd=tmp, capture_output=True, text=True)
        if done.returncode:
            raise RuntimeError(done.stderr)
        net = ET.parse(Path(tmp) / "net.xml")  # drops the dated comment
    net.write(target, encoding="utf-8", xml_declaration=True)
    return net, done.stderr


if __name__ == "__main__":
    for name in ("existing", "proposal"):
        net, notes = build(name)
        print(name, notes.strip()[:3000])
