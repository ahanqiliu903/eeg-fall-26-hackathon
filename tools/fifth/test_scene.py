"""The scenes must match the SUMO networks and layout files they are made from, and stay off the street."""

import json
from pathlib import Path
import sys

import pytest
import sumolib

from . import scene, scenery
from .features import layout_file
from .network import OUT
from .scenery import LINE, SIDE, area, clip, inside
from .street import CROSS, LAYOUTS, REACH, SIDES, carriageway, to_street

sys.path.append(str(Path(__file__).resolve().parents[2] / "services/sim"))
from app.contracts import RoadScene  # noqa: E402
from app.demand import legal_destinations  # noqa: E402

pytestmark = pytest.mark.parametrize("layout", list(LAYOUTS))


def load(layout):
    return RoadScene.model_validate_json((OUT / f"{layout}.scene.json").read_bytes())


def frame(footprint):
    return [to_street(*p[:2]) for p in footprint]


def overlap(p, q):
    """Shared area of any polygon and a convex one."""
    q = q if area(q) > 0 else q[::-1]
    for (a, b), (c, d) in zip(q, q[1:] + q[:1]):
        # Turn each edge of q onto an axis and cut there.
        turned = [((c - a) * (y - b) - (d - b) * (x - a), (c - a) * (x - a) + (d - b) * (y - b)) for x, y in p]
        size = (c - a) ** 2 + (d - b) ** 2
        p = [(a + (w * (c - a) - n * (d - b)) / size, b + (w * (d - b) + n * (c - a)) / size) for n, w in clip(turned, 0, 0, 1)]
        if len(p) < 3:
            return 0
    return abs(area(p))


def test_lanes_match_network(layout):
    net = sumolib.net.readNet(str(OUT / f"{layout}.net.xml"), withInternal=True)
    lanes = {lane.id: lane for lane in load(layout).lanes}
    allowed = {l.getID(): [c for c in ("passenger", "truck", "bus") if l.allows(c)] for e in net.getEdges(withInternal=True) for l in e.getLanes()}
    assert lanes.keys() == {k for k, v in allowed.items() if v}
    assert not any(k[0] in "WB" for k in lanes)
    for key, lane in lanes.items():
        assert lane.allowedClasses == allowed[key]
        assert set(lane.nextLaneIds) == {n for o in net.getLane(key).getOutgoing() if (n := o.getViaLaneID() or o.getToLane().getID()) in lanes}
        assert all(p[2] == 0 for p in lane.centerline)


def test_legal_turns_are_reachable(layout):
    data = load(layout)
    reach = legal_destinations(data)
    places = json.loads((OUT / "features.json").read_text())["portals"]
    assert {(p.id, p.kind) for p in data.portals} == {(p["id"], p["kind"]) for p in places if "car" in p["modes"]}
    moves = json.loads((OUT / "movements.json").read_text())["movements"]
    for m in moves:
        if "car" in m["modes"]:
            assert m["toPortalId"] in reach[m["fromPortalId"], "passenger"], m["id"]
    for a, b in {("fifth_n", "fifth_s"), ("49_e", "49_w"), ("50_w", "50_e"), ("51_e", "51_w")}:
        assert b in reach[a, "bus"]


def test_heads_and_ground_match_layout(layout):
    data, _ = layout_file(layout)
    items = {s.id: s for s in load(layout).scenery}
    assert len(items) == len(load(layout).scenery) < 4000
    heads = {s.id: s for s in items.values() if s.kind.startswith("signal:")}
    assert heads.keys() == {h["id"] for h in data["signalHeads"]}
    for h in data["signalHeads"]:
        assert heads[h["id"]].kind == f"signal:{h['kind']}" and heads[h["id"]].footprint[0] == h["position"]
    for s in data["surfaces"]:
        if s["kind"] in ("sidewalk", "crossing", "roadway"):
            assert items[s["id"]].footprint == s["outline"]
    assert {s.id for s in items.values() if s.kind == "stop"} == {s["name"] for s in data["stops"]}
    assert any(s.kind == "surface:bike" for s in items.values()) == (layout == "proposal")


def test_buildings_stay_off_the_street(layout):
    data = load(layout)
    # Building line to building line covers every sidewalk, and the lanes lie between the curbs.
    walks = [frame(s.footprint) for s in data.scenery if s.kind == "surface:sidewalk" and not s.id.startswith("corner")]
    streets = [[(-400, -LINE), (-400, LINE), (400, LINE), (400, -LINE)]]
    streets += [[(u - SIDE, -REACH), (u - SIDE, REACH), (u + SIDE, REACH), (u + SIDE, -REACH)] for u in CROSS.values()]
    solids = [s for s in data.scenery if s.kind.split(":")[0] in ("building", "pyramid", "landmark")]
    assert len(solids) > 500
    for s in solids:
        p = frame(s.footprint)
        if min(abs(u) for u, _ in p) < 250 and min(abs(v) for _, v in p) < 150:
            assert all(overlap(p, q) < .05 for q in walks + streets), s.id
    for lane in data.lanes:
        for u, v in frame(lane.centerline):
            assert abs(v) < LINE or any(abs(u - CROSS[n]) < SIDE for n in SIDES), lane.id


def test_trees_stand_in_furnishing_strips(layout):
    data = load(layout)
    shared = {s["id"] for s in json.loads((OUT / "scenery.json").read_text())["scenery"]}
    trees = [s for s in data.scenery if s.kind == "tree" and s.id not in shared]
    strips = [frame(s.footprint) for s in data.scenery if s.kind == "surface:furnishing"]
    closed = [frame(s.footprint) for s in data.scenery if s.kind == "surface:crosswalk" or s.id.startswith("corner")]
    west = carriageway(layout)[0]
    stops = [sorted(u for u, _ in f) for s in data.scenery if s.kind == "stop" and abs((f := frame(s.footprint))[0][1] - west) < .1]
    assert len(trees) > 20 and len(stops) == 4
    for tree in trees:
        u, v = frame(tree.footprint)[0]
        assert any(inside((u, v), p) for p in strips) and not any(inside((u, v), p) for p in closed)
        assert v < 0 or not any(a < u < b for a, b in stops), tree.id


def test_opening_view_is_clear(layout):
    data = load(layout)
    eye, target = next(s.footprint for s in data.scenery if s.kind == "camera_home")
    (a, b), (c, d) = frame([eye, target])
    assert abs(b) < LINE and abs(d) < LINE and eye[2] > 15
    # Narrow windows move the eye back along the same line.
    assert abs(d + (b - d) * 2.5) < LINE


def test_scripts_reproduce_files(layout):
    assert scenery.text() == (OUT / "scenery.json").read_text()
    for name, text in scene.files().items():
        assert text == (OUT / name).read_text(), name
    manifest = json.loads((OUT / "scenario.json").read_text())
    chosen = manifest if layout == "existing" else manifest["proposal"]
    assert chosen["roadScene"] == f"{layout}.scene.json" and (OUT / chosen["network"]).is_file()
    assert load("existing").version != load("proposal").version
