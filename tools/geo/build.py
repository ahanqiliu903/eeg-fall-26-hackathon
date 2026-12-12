"""Compile the checked-in OSM subset into a matched SUMO and rendering pair."""

from pathlib import Path
from xml.etree import ElementTree as ET
from tempfile import TemporaryDirectory
import math
import json
import subprocess
import sys
import hashlib

from pyproj import Transformer
if __package__:
    from .alignment import EDGES, HEIGHTS, TURNS
    from .scenery import build_scenery
else:
    from alignment import EDGES, HEIGHTS, TURNS
    from scenery import build_scenery

ROOT = Path(__file__).resolve().parents[2]
ROADS = ROOT / "data/roads"
SOURCE = ROADS / "source/exit14.osm.json"
ORIGIN = (40.706, -74.151)
transform = Transformer.from_crs(4326, 32618, always_xy=True)
OX, OY = transform.transform(*reversed(ORIGIN))


def project(lon, lat):
    x, y = transform.transform(lon, lat)
    return (x - OX, y - OY)


def chains():
    osm = json.loads(SOURCE.read_text())
    ways = {w["id"]: w["nodes"] for w in osm["ways"]}
    nodes = {int(k): project(*v) for k, v in osm["nodes"].items()}
    for key, edge in EDGES.items():
        chain = []
        for way in edge.ways:
            w, i, j = (way, 0, None) if isinstance(way, int) else way
            ids = ways[w][i : None if j is None else j + 1]
            if chain and ids[0] != chain[-1]:
                raise ValueError(f"Broken chain at {key}: {w}")
            chain.extend(ids[1:] if chain else ids)
        path = [nodes[i] for i in chain]
        # Widen two very shallow OSM gores to clear the adjacent 3.5 m lane.
        if key == "ni_ramp":
            x, y = path[0]
            path.insert(1, (x + 20, y + 26))
        if key == "to_inner":
            x, y = path[-1]
            path.insert(-1, (x + 5, y + 27))
        yield key, chain[0], chain[-1], path


def grade(key, points):
    profile = HEIGHTS.get(key, [(0, 0)])
    length = sum(math.dist(p, q) for p, q in zip(points, points[1:]))
    knots = {s: z for s, z in profile if s < length}
    knots.setdefault(0, 0)
    knots[length] = profile[-1][1]

    def z(s):
        if s >= length - 1e-6:
            return knots[length]
        if s in knots:
            return knots[s]
        a = max(k for k in knots if k < s)
        b = min(k for k in knots if k > s)
        return knots[a] + (knots[b] - knots[a]) * (s - a) / (b - a)

    result = [(*points[0], z(0))]
    s = 0
    for p, q in zip(points, points[1:]):
        d = math.dist(p, q)
        for k in sorted(knots):
            if s + 1 < k < s + d - 1:
                f = (k - s) / d
                result.append((p[0] + f * (q[0] - p[0]), p[1] + f * (q[1] - p[1]), z(k)))
        s += d
        result.append((*q, z(s)))
    return result


NETCONVERT_OPTIONS = (
    "--plain.extend-edge-shape", "false",
    "--offset.disable-normalization",
    "--no-turnarounds",
    "--junctions.internal-link-detail", "8",
)


def plain_network():
    """Generate the editable source trees from the checked-in OSM alignments."""
    nodes, edges, cons = map(ET.Element, ("nodes", "edges", "connections"))
    ends = {}
    for key, start, end, points in chains():
        edge = EDGES[key]
        line = grade(key, points)
        for node, p in [(start, line[0]), (end, line[-1])]:
            if node in ends and math.dist(ends[node], p) > 0.1:
                raise ValueError((node, key, ends[node], p))
            ends[node] = p
        if key == "ni_ramp":
            line = line[1:]
        ET.SubElement(
            edges,
            "edge",
            id=key,
            **{"from": str(start)},
            to=str(end),
            numLanes=str(edge.lanes),
            priority="3" if edge.mph >= 50 else "2",
            speed=str(edge.mph * 0.44704),
            width="3.5",
            spreadType="center",
            allow="passenger" if edge.cars else "passenger truck bus",
            shape=" ".join(",".join(f"{v:.3f}" for v in p) for p in line),
        )
    for i, (x, y, z) in ends.items():
        ET.SubElement(
            nodes,
            "node",
            id=str(i),
            radius="15" if i == 254150470 else "4",
            x=str(x),
            y=str(y),
            z=str(z),
            type="zipper" if i in {254150470, 13782982597, 9198708894, 7138430993} else "priority",
        )
    for src, options in TURNS.items():
        for dst, pairs in options.items():
            for a, b in pairs.split():
                ET.SubElement(cons, "connection", **{"from": src}, to=dst, fromLane=a, toLane=b)
    return nodes, edges, cons


def convert(tmp):
    for tree in plain_network():
        ET.ElementTree(tree).write(tmp / tree.tag)
    exe = Path(sys.executable).parent / "netconvert"
    subprocess.run(
        [
            str(exe) if exe.exists() else "netconvert",
            "-n",
            "nodes",
            "-e",
            "edges",
            "-x",
            "connections",
            *NETCONVERT_OPTIONS,
            "-o",
            "turnpike14.net.xml",
        ],
        cwd=tmp,
        check=True,
    )
    # Remove netconvert's timestamped comment for stable rebuilds.
    net = ET.parse(tmp / "turnpike14.net.xml")
    net.write(ROADS / "turnpike14.net.xml", encoding="utf-8", xml_declaration=True)
    return net


def export(net):
    connections = {}
    for c in net.findall("connection"):
        src = c.get("from") + "_" + c.get("fromLane")
        dst = c.get("to") + "_" + c.get("toLane")
        connections.setdefault(src, []).append(c.get("via", dst))
    segments, lanes, portals = [], [], []
    mapping = {}
    for edge in net.findall("edge"):
        key = edge.get("id")
        internal = key.startswith(":")
        title = "Exit 14 · Junction" if internal else EDGES[key].name
        ids = []
        for lane in edge.findall("lane"):
            lid = lane.get("id")
            ids.append(lid)
            points = []
            for p in lane.get("shape").split():
                x, y, *z = map(float, p.split(","))
                points.append([x, y, z[0] if z else 0])
            classes = [
                k
                for k in ["passenger", "truck", "bus"]
                if k in lane.get("allow", "passenger truck bus").split()
                and k not in lane.get("disallow", "").split()
            ]
            lanes.append(
                dict(
                    id=lid,
                    segmentId=key,
                    centerline=points,
                    widthM=float(lane.get("width", 3.5)),
                    lengthM=float(lane.get("length")),
                    speedLimitMps=float(lane.get("speed")),
                    allowedClasses=classes,
                    nextLaneIds=connections.get(lid, []),
                    surface="asphalt",
                    bridge=max(p[2] for p in points) >= 5,
                )
            )
            mapping[lid] = dict(
                edge=key,
                index=int(lane.get("index")),
                osmWays=[]
                if internal
                else [w if isinstance(w, int) else w[0] for w in EDGES[key].ways],
            )
        segments.append(dict(id=key, name=title, laneIds=ids))
        if key.endswith(("_in", "_out")):
            portals.append(
                dict(id=key, kind="entry" if key.endswith("_in") else "exit", laneIds=ids)
            )
    scene = dict(
        originLatLon=ORIGIN,
        metersPerUnit=1,
        roadSegments=segments,
        lanes=lanes,
        portals=portals,
        scenery=build_scenery(json.loads(SOURCE.read_text()), project),
    )
    scene["version"] = "exit14-" + hashlib.sha256(json.dumps(scene).encode()).hexdigest()[:12]
    for name, data in [("road_scene", scene), ("lane_mapping", mapping)]:
        (ROADS / f"{name}.json").write_text(
            json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n"
        )
    inverse = Transformer.from_crs(32618, 4326, always_xy=True)
    coords = [inverse.transform(OX + x, OY + y) for lane in lanes for x, y, _ in lane["centerline"]]
    lons, lats = zip(*coords)
    manifest = dict(
        sceneId="turnpike14",
        version=scene["version"],
        boundsWgs84WestSouthEastNorth=[min(lons), min(lats), max(lons), max(lats)],
        sourceQueryBounds=json.loads(SOURCE.read_text())["bounds"],
        originLatLon=ORIGIN,
        metersPerUnit=1,
        sourceCrs="EPSG:4326",
        projectedCrs="EPSG:32618",
        originEastingNorthingM=[OX, OY],
        sumoNetOffsetM=[0, 0],
        transform="Project longitude, latitude to UTM 18N and subtract originEastingNorthingM. SUMO and scene XY are identical. Z is estimated elevation relative to ground.",
        attribution="© OpenStreetMap contributors",
        license="https://opendatacommons.org/licenses/odbl/1-0/",
        provenance="../provenance/road_sources.json",
        sha256={
            name: hashlib.sha256((ROADS / name).read_bytes()).hexdigest()
            for name in (
                "turnpike14.net.xml",
                "road_scene.json",
                "lane_mapping.json",
                "source/exit14.osm.json",
            )
        },
    )
    (ROADS / "scene_manifest.json").write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n"
    )
    print(len(segments), len(lanes), len(portals), scene["version"])


if __name__ == "__main__":
    with TemporaryDirectory() as folder:
        export(convert(Path(folder)))
