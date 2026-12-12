"""Check the shipped FDR network, scene and every directed movement."""

from itertools import combinations, pairwise
import json
from math import dist, floor
from pathlib import Path
import sys

import sumolib

ROOT = Path(__file__).resolve().parents[3]
sys.path[:0] = [str(ROOT / "services/sim"), str(Path(__file__).parent)]
from alignment import EDGES, MOVEMENTS
from app.contracts import RoadScene
from build import ROADS, decks

BANNED = ("truck", "trailer", "bus", "delivery")
CLEARANCE_M = 4.7  # FDR Drive's own overpasses are posted lower than interstate standards


def crossings(scene, net):
    """Road centerlines that cross in plan either share a junction or clear each other vertically."""
    touches = {}
    for edge in net.getEdges(withInternal=True):
        key = edge.getID()
        ends = {key[1:].rsplit("_", 1)[0]} if key[0] == ":" else {edge.getFromNode().getID(), edge.getToNode().getID()}
        touches[key] = ends
    cells, segments, found = {}, [], []
    for lane in scene.lanes:
        for a, b in pairwise(lane.centerline):
            for x in range(floor(min(a[0], b[0]) / 40), floor(max(a[0], b[0]) / 40) + 1):
                for y in range(floor(min(a[1], b[1]) / 40), floor(max(a[1], b[1]) / 40) + 1):
                    cells.setdefault((x, y), []).append(len(segments))
            segments.append((lane, a, b))
    for i, j in {pair for cell in cells.values() for pair in combinations(cell, 2)}:
        (p, a, b), (q, c, d) = segments[i], segments[j]
        if p.segmentId == q.segmentId or touches[p.segmentId] & touches[q.segmentId]:
            continue
        x, y, u, v = b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]
        det = x * v - y * u
        if abs(det) < 1e-9:
            continue
        f = ((c[0] - a[0]) * v - (c[1] - a[1]) * u) / det
        g = ((c[0] - a[0]) * y - (c[1] - a[1]) * x) / det
        if 0 < f < 1 and 0 < g < 1:
            found.append((abs(a[2] + f * (b[2] - a[2]) - c[2] - g * (d[2] - c[2])), p.id, q.id,
                          round(a[0] + f * x), round(a[1] + f * y)))
    return sorted(found)


def validate():
    scene = RoadScene.model_validate_json((ROADS / "road_scene.json").read_bytes())
    net = sumolib.net.readNet(str(ROADS / "fdr.net.xml"), withInternal=True)
    lanes = {lane.id: lane for lane in scene.lanes}
    assert lanes.keys() == {l.getID() for e in net.getEdges(withInternal=True) for l in e.getLanes()}
    for key, lane in lanes.items():
        actual = net.getLane(key)
        assert lane.centerline == [list(p) for p in actual.getShape3D()], key
        assert min(p[2] for p in lane.centerline) >= 0, key
        assert lane.allowedClasses == ["passenger"] and actual.allows("passenger"), key
        assert not any(actual.allows(c) for c in BANNED), key
        assert set(lane.nextLaneIds) == {t.getViaLaneID() or t.getToLane().getID() for t in actual.getOutgoing()}
        assert key[0] == ":" or key.rsplit("_", 1)[0].endswith("_out") or lane.nextLaneIds, f"dead end {key}"

    exits = {p.id for p in scene.portals if p.kind == "exit"}
    assert {p.id for p in scene.portals if p.kind == "entry"} == MOVEMENTS.keys()
    assert exits == set().union(*MOVEMENTS.values())
    for src, targets in MOVEMENTS.items():
        for dst in exits:
            route, _ = net.getFastestPath(net.getEdge(src), net.getEdge(dst), vClass="passenger")
            assert bool(route) == (dst in targets), (src, dst, [e.getID() for e in route or ()])

    # Bridge traffic has to stay on the decks the renderer draws.
    for key, edge in EDGES.items():
        if edge.deck:
            deck = decks()[edge.deck[0]]
            for lane in net.getEdge(key).getLanes():
                for x, y, z in lane.getShape3D():
                    off, height = min((dist((x, y), (p := deck(s, 0))[:2]), p[2])
                                      for s in range(0, int(deck.at[-1]) + 1, 2))
                    assert off < 18 and abs(z - height) < 1.5, (lane.getID(), off, z, height)

    found = crossings(scene, net)
    assert found and found[0][0] >= CLEARANCE_M, [c for c in found if c[0] < CLEARANCE_M]
    print(f"{scene.version}: {len(lanes)} lanes, {len(scene.portals)} portals, {len(MOVEMENTS) * len(exits)} "
          f"movements, {len(found)} grade-separated crossings, minimum clearance {found[0][0]:.1f} m")


if __name__ == "__main__":
    validate()
