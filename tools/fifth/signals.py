"""Signal plans for both layouts, and the movements each signal controls.

The city publishes where signals are, not how they are timed. Everything here except who may cross
at the same time is assumed. Both layouts run the same plan, so a difference never comes from timing.
"""

import hashlib
import json
from xml.etree import ElementTree as ET

from .street import CROSS, PILOT, SIDES
from .network import OUT

CYCLE = 90
AVENUE = 50  # seconds of the cycle for traffic and walkers going along Fifth, changes included
HEAD_START = 7  # walkers start this long before cars
YELLOW, ALL_RED = 3, 2
CLEAR_AVENUE = 16  # 54 ft at 3.5 ft/s, rounded up. Kept in the proposal although its crossing is shorter
CLEAR_STREET = 10  # 32 ft at 3.5 ft/s, rounded up
PROGRESS_MPS = 20 * 0.44704  # speed at which the green travels south from 52nd

TIMING = dict(cycleSec=CYCLE, avenueSec=AVENUE, streetSec=CYCLE - AVENUE, walkHeadStartSec=HEAD_START,
              yellowSec=YELLOW, allRedSec=ALL_RED, clearAvenueSec=CLEAR_AVENUE, clearStreetSec=CLEAR_STREET,
              progressionMps=round(PROGRESS_MPS, 3), basis="assumed")


def offset(name):
    """When the avenue's green begins, in seconds after it begins at 52nd."""
    return round((CROSS[name] - CROSS["52"]) / PROGRESS_MPS) % CYCLE


def stage(second, along):
    """Aspect for walkers and cars `second` seconds into their own part of the cycle."""
    length, clear = (AVENUE, CLEAR_STREET) if along else (CYCLE - AVENUE, CLEAR_AVENUE)
    if not 0 <= second < length:
        return "r", "r"
    walk = "G" if second < length - YELLOW - ALL_RED - clear else "r"
    if second < HEAD_START or second >= length - ALL_RED:
        return walk, "r"
    return walk, "y" if second >= length - ALL_RED - YELLOW else "G"


def links(net, name):
    """Signal links in order: (from edge, to edge, direction, what it carries, moves with the avenue)."""
    crossings = {e.get("id"): e.get("crossingEdges").split() for e in net.iter("edge") if e.get("function") == "crossing"}
    found = {}
    for c in net.iter("connection"):
        if c.get("tl") != name:
            continue
        a, b = c.get("from"), c.get("to")
        if b in crossings:
            # Crossing a side street goes with the avenue.
            found[int(c.get("linkIndex"))] = (a, b, "walk", "walk", crossings[b][0][0] == "S")
        else:
            kind = "bike" if a[0] == "B" else "vehicle"
            found[int(c.get("linkIndex"))] = (a, b, c.get("dir"), kind, a[0] in "AB")
    return [found[i] for i in range(len(found))]


def program(net, name):
    """State string for each second of the cycle, starting with the avenue's head start."""
    pilot = name in PILOT
    out = []
    for second in range(CYCLE):
        state = ""
        for a, _, turn, kind, along in links(net, name):
            if not pilot:  # 52nd and 48th only gate the avenue. Their cross traffic is not modelled
                state += stage(second, True)[1]
                continue
            walk, go = stage(second if along else second - AVENUE, along)
            aspect = walk if kind == "walk" else go
            state += "g" if aspect == "G" and kind != "walk" and turn != "s" else aspect
        out.append(state)
    return out


def write(layout):
    net = ET.parse(OUT / f"{layout}.net.xml")
    root = ET.Element("additional")
    for name in CROSS:
        logic = ET.SubElement(root, "tlLogic", id=name, type="static", programID="plan", offset=str(offset(name)))
        states = program(net, name)
        start = 0
        for i in range(1, CYCLE + 1):
            if i == CYCLE or states[i] != states[start]:
                ET.SubElement(logic, "phase", duration=str(i - start), state=states[start])
                start = i
    ET.indent(root)
    path = OUT / f"{layout}.signals.add.xml"
    ET.ElementTree(root).write(path, encoding="utf-8", xml_declaration=True)
    return path


SIDE = {"w": "west", "e": "east"}


def movements():
    """Legal moves, as agreed between both layouts. Agent 2 builds trips from these."""
    out = []

    def add(name, kind, a, b, modes, basis, note, yields=()):
        out.append(dict(id=f"{name}.{kind}", intersectionId=name, fromPortalId=a, toPortalId=b, modes=modes, basis=basis,
                        note=note, yieldsTo=list(yields)))

    wheels = ["bike", "bus", "car", "taxi"]
    oneway = "One-way directions from NYC Street Centerline. No turn ban is mapped in OpenStreetMap as of 2026-12-13. Signs on site were not checked."
    for name, street in SIDES.items():
        add(name, "avenue.through", "fifth_n", "fifth_s", wheels, "observed", oneway)
        source, sink = (f"{name}_e", f"{name}_w") if street.direction < 0 else (f"{name}_w", f"{name}_e")
        add(name, "street.through", source, sink, wheels, "observed", oneway)
        add(name, "street.to_avenue", source, "fifth_s", ["bike", "car", "taxi"], "assumed", oneway, [f"{name}.cross.south"])
        away = "west" if street.direction < 0 else "east"
        blockers = [f"{name}.cross.{away}"]
        if away == "east":
            blockers.append(f"{name}.bikeway.through (proposal)")
        add(name, "avenue.to_street", "fifth_n", sink, ["bike", "car", "taxi"], "assumed", oneway, blockers)
    return out


def crossing_id(net, name, edge_id):
    members = next(e.get("crossingEdges").split() for e in net.iter("edge") if e.get("id") == edge_id)
    if members[0][0] in "AB":
        return f"{name}.cross." + ("south" if any(m == f"A{name}" for m in members) else "north")
    inbound = members[0].endswith("i")
    return f"{name}.cross." + ("east" if (SIDES[name].direction < 0) == inbound else "west")


def digest(layout):
    return hashlib.sha256((OUT / f"{layout}.signals.add.xml").read_bytes()).hexdigest()


if __name__ == "__main__":
    for layout in ("existing", "proposal"):
        write(layout)
    (OUT / "movements.json").write_text(json.dumps(dict(
        note="Streets are one-way: 49th and 51st run west, 50th runs east, Fifth runs south.",
        timing=TIMING | {"offsetsSec": {n: offset(n) for n in CROSS}}, movements=movements()), indent=1) + "\n")
