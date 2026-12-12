"""Validate the shipped network, declaration, geometry and every portal movement."""

import hashlib
import json
from itertools import pairwise, combinations
from math import dist, floor
from pathlib import Path
import sys

import sumolib

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "services/sim"))
from app.contracts import RoadScene

ROADS = ROOT / "data/roads"
I95_N = {"hce_eb_out", "i78_wb_local_out", "i78_wb_express_out", "us19_out"}
I78_E = {"hce_eb_out", "i95_sb_outer_out", "i95_sb_inner_out", "i95_nb_exit14_out"}
EXPECTED = {
    "i95_nb_outer_in": I95_N | {"i95_nb_outer_out"},
    "i95_nb_inner_in": I95_N | {"i95_nb_inner_out"},
    "i95_sb_outer_in": {"i95_sb_outer_out"},
    "i95_sb_inner_in": {"i95_sb_inner_out"},
    "i95_sb_exit14_in": I95_N,
    "i78_eb_local_in": I78_E,
    "i78_eb_express_in": I78_E,
    "us19_in": I78_E,
    "hce_wb_in": (I95_N | I78_E) - {"hce_eb_out"},
}


def check_crossings(lanes):
    """Broad phase by 40 m cells, then solve XY line intersections and compare Z."""
    grid = {}
    segments = []
    for lane in lanes:
        for a, b in pairwise(lane.centerline):
            assert dist(a[:2], b[:2]) > 0, lane.id
            i = len(segments)
            segments.append((lane.id, a, b))
            for x in range(floor(min(a[0], b[0]) / 40), floor(max(a[0], b[0]) / 40) + 1):
                for y in range(floor(min(a[1], b[1]) / 40), floor(max(a[1], b[1]) / 40) + 1):
                    grid.setdefault((x, y), []).append(i)
    separations = []
    for i, j in {pair for cell in grid.values() for pair in combinations(cell, 2)}:
        aid, a, b = segments[i]
        bid, c, d = segments[j]
        if aid == bid:
            continue
        x, y = b[0] - a[0], b[1] - a[1]
        u, v = d[0] - c[0], d[1] - c[1]
        det = x * v - y * u
        if abs(det) < 1e-9:
            continue
        f = ((c[0] - a[0]) * v - (c[1] - a[1]) * u) / det
        g = ((c[0] - a[0]) * y - (c[1] - a[1]) * x) / det
        if 1e-6 < f < 1 - 1e-6 and 1e-6 < g < 1 - 1e-6:
            dz = abs(a[2] + f * (b[2] - a[2]) - c[2] - g * (d[2] - c[2]))
            assert dz >= 5, (aid, bid, dz)
            separations.append(dz)
    assert separations
    return len(separations), min(separations)


def validate():
    manifest = json.loads((ROADS / "scene_manifest.json").read_text())
    for name, digest in manifest["sha256"].items():
        assert digest == hashlib.sha256((ROADS / name).read_bytes()).hexdigest(), name
    scene = RoadScene.model_validate_json((ROADS / "road_scene.json").read_text())
    assert scene.version == manifest["version"]
    lanes = {l.id: l for l in scene.lanes}
    assert len(lanes) == len(scene.lanes)
    mapping = json.loads((ROADS / "lane_mapping.json").read_text())
    net = sumolib.net.readNet(str(ROADS / "turnpike14.net.xml"), withInternal=True)
    assert (
        lanes.keys()
        == mapping.keys()
        == {l.getID() for e in net.getEdges(withInternal=True) for l in e.getLanes()}
    )
    classes = ("passenger", "bus", "truck")
    for seg in scene.roadSegments:
        edge = net.getEdge(seg.id)
        assert seg.laneIds == [l.getID() for l in edge.getLanes()]
        for key in seg.laneIds:
            lane = lanes[key]
            actual = net.getLane(key)
            assert lane.segmentId == seg.id == mapping[key]["edge"]
            assert lane.centerline == [list(p) for p in actual.getShape3D()]
            assert set(lane.allowedClasses) == {c for c in classes if actual.allows(c)}
            assert set(lane.nextLaneIds) == {
                t.getViaLaneID() or t.getToLane().getID() for t in actual.getOutgoing()
            }
            assert set(lane.nextLaneIds) <= lanes.keys()
            if "_inner_" in seg.id:
                assert lane.allowedClasses == ["passenger"]
    entrances = {p.id for p in scene.portals if p.kind == "entry"}
    exits = {p.id for p in scene.portals if p.kind == "exit"}
    assert entrances == EXPECTED.keys() and exits == set.union(*EXPECTED.values())
    for p in scene.portals:
        assert p.laneIds == [l.getID() for l in net.getEdge(p.id).getLanes()]
    count = 0
    for src, targets in EXPECTED.items():
        for dst in exits:
            for cls in classes:
                permitted = dst in targets and (cls == "passenger" or "_inner_" not in src + dst)
                route, _ = net.getFastestPath(net.getEdge(src), net.getEdge(dst), vClass=cls)
                assert bool(route) == permitted, (src, dst, cls, route)
                count += 1
    crossings, minimum = check_crossings(scene.lanes)
    print(
        f"{scene.version}: {len(lanes)} lanes, {len(scene.portals)} portals, {count} route/class checks, {crossings} crossings, minimum vertical separation {minimum:.2f} m"
    )


if __name__ == "__main__":
    validate()
