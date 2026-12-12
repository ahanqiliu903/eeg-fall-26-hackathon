"""Compile the checked-in OSM subset into a matched SUMO network and render scene.

    uv run python tools/geo/fdr/build.py                     rebuild from the checked-in subset
    uv run python tools/geo/fdr/build.py context.json        refresh the subset first, from the
                                                             Overpass response build_scenery.py caches
"""

from collections import Counter
import hashlib
import json
import math
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from xml.etree import ElementTree as ET

from pyproj import Transformer

sys.path.insert(0, str(Path(__file__).parent))
from alignment import DECK_NODES, EDGES, HEIGHTS, SIGNALS, TURNS

ROOT = Path(__file__).resolve().parents[3]
ROADS = ROOT / "data/roads/fdr_lower_manhattan"
SOURCE = ROADS / "source/fdr.osm.json"
ORIGIN = (40.709, -73.993)
transform = Transformer.from_crs(4326, 32618, always_xy=True)
OX, OY = transform.transform(*reversed(ORIGIN))
BLEND_M = 60  # distance over which a ramp leaves its OSM line to meet a bridge deck


def way_of(item):
    return abs(item[0] if isinstance(item, tuple) else item)


def extract(path):
    data = json.loads(Path(path).read_text())
    wanted = {way_of(w) for e in EDGES.values() for w in e.ways}
    ways = {w["id"]: w for w in data["elements"] if w["type"] == "way" and w["id"] in wanted}
    if ways.keys() != wanted:
        raise ValueError(f"Missing ways {wanted - ways.keys()}")
    nodes = {n: [p["lon"], p["lat"]] for w in ways.values() for n, p in zip(w["nodes"], w["geometry"])}
    SOURCE.parent.mkdir(exist_ok=True)
    SOURCE.write_text(json.dumps(dict(
        osmBase=data["osm3s"]["timestamp_osm_base"],
        attribution="© OpenStreetMap contributors", license="https://opendatacommons.org/licenses/odbl/1-0/",
        ways=[{k: ways[i][k] for k in ("id", "nodes", "tags")} for i in sorted(ways)],
        nodes={str(n): nodes[n] for n in sorted(nodes)}), indent=1, ensure_ascii=False) + "\n")


class Deck:
    """Bridge axis by distance from the Manhattan end. Mirrors frame() in render/bridges.ts."""

    def __init__(self, points):
        self.points = points
        self.at = [0]
        for p, q in zip(points, points[1:]):
            self.at.append(self.at[-1] + math.dist(p[:2], q[:2]))

    def __call__(self, s, offset):
        i = next(i for i in range(1, 6) if s <= self.at[i] + 1e-6)
        a, b = self.points[i - 1], self.points[i]
        d = self.at[i] - self.at[i - 1]
        t = (s - self.at[i - 1]) / d
        x, y, z = (u + (v - u) * t for u, v in zip(a, b))
        crown = 16 * t * (1 - t) if i == 3 else 0
        dx, dy = (b[0] - a[0]) / d, (b[1] - a[1]) / d
        return x + dy * offset, y - dx * offset, z + crown + 0.05


def decks():
    scenery = json.loads((ROADS / "scenery.json").read_text())["scenery"]
    return {s["id"]: Deck(s["footprint"]) for s in scenery if s["kind"].startswith("bridge:")}


def deck_line(deck, start, stop, offset):
    end = deck.at[-1]
    a, b = (end if v is None else v for v in (start, stop))
    sign = 1 if b > a else -1
    stations = {a, b} | {s for s in deck.at if min(a, b) < s < max(a, b)}
    stations |= {s for s in range(0, int(end), 20) if min(a, b) < s < max(a, b) and
                 min(abs(s - t) for t in (*deck.at, a, b)) > 3}
    return [deck(s, sign * offset) for s in sorted(stations, reverse=sign < 0)]


def shift(points, offset):
    """Offset a path to its right with mitred corners."""
    if not offset:
        return points
    out = []
    for i, (x, y) in enumerate(points):
        normals = []
        for p, q in [points[max(i - 1, 0):i + 1], points[i:i + 2]] if 0 < i < len(points) - 1 else \
                [points[:2] if i == 0 else points[-2:]]:
            d = math.dist(p, q)
            normals.append(((q[1] - p[1]) / d, -(q[0] - p[0]) / d))
        nx, ny = (sum(n) / len(normals) for n in zip(*normals))
        k = offset / max(0.5, nx * nx + ny * ny)
        out.append((x + nx * k, y + ny * k))
    return out


def stretch(line):
    """Distance along a path at each point."""
    total = [0]
    for p, q in zip(line, line[1:]):
        total.append(total[-1] + math.dist(p[:2], q[:2]))
    return total


def grades(chains):
    """Interpolate node heights along connected roads between the fixed ones."""
    fixed = {}
    ways = {w["id"]: w["nodes"] for w in json.loads(SOURCE.read_text())["ways"]}
    for key, z in HEIGHTS.items():
        fixed[ways[key[0]][key[1]] if isinstance(key, tuple) else key] = z
    links = []
    for key, (ids, line) in chains.items():
        if EDGES[key].ground:
            fixed.update((i, 0) for i in ids)
    for key, (ids, line) in chains.items():
        if EDGES[key].deck:
            fixed[ids[0]], fixed[ids[-1]] = line[0][2], line[-1][2]
            continue
        links += [(a, b, max(1, math.dist(p, q))) for a, b, p, q in zip(ids, ids[1:], line, line[1:])]
    # Nodes are springs in series. Eliminate the free ones one at a time, then back-substitute.
    near = {}
    for a, b, d in links:
        for u, v in ((a, b), (b, a)):
            near.setdefault(u, {}).setdefault(v, 0)
            near[u][v] += 1 / d
    order = []
    for n in [n for n in near if n not in fixed]:
        pull = near.pop(n)
        total = sum(pull.values())
        order.append((n, pull, total))
        for u in pull:
            near[u].pop(n)
            for v in pull:
                if u != v:
                    near[u][v] = near[u].get(v, 0) + pull[u] * pull[v] / total
    for n, pull, total in reversed(order):
        fixed[n] = sum(fixed[u] * w for u, w in pull.items()) / total
    return fixed


def layout():
    osm = json.loads(SOURCE.read_text())
    ways = {w["id"]: w for w in osm["ways"]}
    xy = {int(k): tuple(v - o for v, o in zip(transform.transform(*p), (OX, OY)))
          for k, p in osm["nodes"].items()}
    bridges = decks()
    chains = {}
    for key, edge in EDGES.items():
        if edge.deck:
            name, start, stop, offset = edge.deck
            line = deck_line(bridges[name], start, stop, offset)
            a, b = DECK_NODES[key]
            chains[key] = [a, *(None for _ in line[2:]), b], line
            continue
        ids = []
        for item in edge.ways:
            way, i, j = item if isinstance(item, tuple) else (item, 0, None)
            nodes = ways[abs(way)]["nodes"]
            if way < 0:
                if ways[-way]["tags"].get("oneway") == "yes":
                    raise ValueError(f"{key} drives against one-way {-way}")
                nodes = nodes[::-1]
            nodes = nodes[i: None if j is None else j + 1]
            if ids and nodes[0] != ids[-1]:
                raise ValueError(f"Broken chain at {key}: {way}")
            ids += nodes[1:] if ids else nodes
        chains[key] = ids, shift([xy[i] for i in ids], edge.offset)
    heights = grades(chains)
    ends = {}
    for key, (ids, line) in chains.items():
        if EDGES[key].deck:
            for node, p in ((ids[0], line[0]), (ids[-1], line[-1])):
                ends.setdefault(node, []).append(p)
    lines = {}
    for key, (ids, line) in chains.items():
        if EDGES[key].deck:
            lines[key] = line
            continue
        # Ramps and wide approaches line up with the deck. A single side-street lane just turns onto it.
        s = stretch(line)
        pull = [(0, 0), (0, 0)]
        for k, (node, p) in enumerate(((ids[0], line[0]), (ids[-1], line[-1]))):
            if node in ends and not (EDGES[key].ground and EDGES[key].lanes == 1):
                target = min(ends[node], key=lambda q: math.dist(q[:2], p))
                pull[k] = target[0] - p[0], target[1] - p[1]
        blend = min(BLEND_M, s[-1])
        moved = []
        for d, (x, y), node in zip(s, line, ids):
            f, g = max(0, 1 - d / blend), max(0, 1 - (s[-1] - d) / blend)
            moved.append((x + pull[0][0] * f + pull[1][0] * g, y + pull[0][1] * f + pull[1][1] * g,
                          heights[node]))
        lines[key] = moved
    for src, options in TURNS.items():
        for dst in options:
            if chains[src][0][-1] != chains[dst][0][0]:
                raise ValueError(f"{src} does not meet {dst}")
    return {k: (c[0][0], c[0][-1], lines[k]) for k, c in chains.items()}


def convert(tmp, roads):
    nodes, edges, cons = map(ET.Element, ("nodes", "edges", "connections"))
    ends = {}
    for key, (start, stop, line) in roads.items():
        edge = EDGES[key]
        ends.setdefault(start, []).append(line[0])
        ends.setdefault(stop, []).append(line[-1])
        ET.SubElement(edges, "edge", id=key, **{"from": str(start)}, to=str(stop), numLanes=str(edge.lanes),
                      priority="3" if edge.mph >= 35 else "2", speed=f"{edge.mph * 0.44704:.4f}",
                      width=str(edge.width), spreadType="center", allow="passenger",
                      shape=" ".join(",".join(f"{v:.3f}" for v in p) for p in line))
    incoming = Counter(stop for _, stop, _ in roads.values())
    for i, points in ends.items():
        x, y, z = (sum(v) / len(points) for v in zip(*points))
        kind = "traffic_light" if i in SIGNALS else "zipper" if incoming[i] > 1 else "priority"
        ET.SubElement(nodes, "node", id=str(i), x=f"{x:.3f}", y=f"{y:.3f}", z=f"{z:.3f}", radius="6", type=kind)
    for src, options in TURNS.items():
        for dst, pairs in options.items():
            for a, b in pairs.split():
                ET.SubElement(cons, "connection", **{"from": src}, to=dst, fromLane=a, toLane=b)
    for f in (nodes, edges, cons):
        ET.ElementTree(f).write(tmp / f.tag)
    subprocess.run([
        str(Path(sys.executable).parent / "netconvert"), "-n", "nodes", "-e", "edges", "-x", "connections",
        "--plain.extend-edge-shape", "false", "--offset.disable-normalization", "--no-turnarounds",
        "--junctions.internal-link-detail", "8", "-o", "fdr.net.xml",
    ], cwd=tmp, check=True)
    net = ET.parse(tmp / "fdr.net.xml")  # drops netconvert's timestamped comment
    net.write(ROADS / "fdr.net.xml", encoding="utf-8", xml_declaration=True)
    return net


def export(net):
    after = {}
    for c in net.findall("connection"):
        target = c.get("to") + "_" + c.get("toLane")
        after.setdefault(c.get("from") + "_" + c.get("fromLane"), []).append(c.get("via", target))
    segments, lanes, portals = [], [], []
    for edge in net.findall("edge"):
        key = edge.get("id")
        ids = []
        for lane in edge.findall("lane"):
            ids.append(lane.get("id"))
            points = [[*map(float, p.split(",")), 0.0][:3] for p in lane.get("shape").split()]
            lanes.append(dict(
                id=ids[-1], segmentId=key, centerline=points, widthM=float(lane.get("width", 3.2)),
                lengthM=float(lane.get("length")), speedLimitMps=float(lane.get("speed")),
                allowedClasses=["passenger"], nextLaneIds=after.get(ids[-1], []), surface="asphalt",
                bridge=max(p[2] for p in points) >= 5))
        segments.append(dict(id=key, name="Junction" if key[0] == ":" else EDGES[key].name, laneIds=ids))
        if key.endswith(("_in", "_out")):
            portals.append(dict(id=key, kind="entry" if key.endswith("_in") else "exit", laneIds=ids))
    scene = dict(originLatLon=ORIGIN, metersPerUnit=1, roadSegments=segments, lanes=lanes, portals=portals,
                 scenery=json.loads((ROADS / "scenery.json").read_text())["scenery"])
    scene["version"] = "fdr-" + hashlib.sha256(json.dumps(scene).encode()).hexdigest()[:12]
    (ROADS / "road_scene.json").write_text(json.dumps(scene, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(len(segments), "segments", len(lanes), "lanes", len(portals), "portals", scene["version"])


if __name__ == "__main__":
    if len(sys.argv) > 1:
        extract(sys.argv[1])
    with TemporaryDirectory() as folder:
        export(convert(Path(folder), layout()))
