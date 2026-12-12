# /// script
# requires-python = ">=3.11"
# dependencies = ["shapely==2.1.2", "pyproj==3.7.2"]
# ///
"""Build Lower Manhattan scenery, plus a placeholder FDR road for renderer development.

    uv run apps/web/src/scene/scenarios/fdr/build_scenery.py /path/to/osm-cache

The cache folder is filled from the Overpass API on the first run and reused after that.
Output is RoadScene.scenery (wire v1), so the road scene can carry it without contract changes.
Local coordinates are UTM 18N metres minus ORIGIN, as in tools/geo/build.py.
"""

import json
import math
import re
import subprocess
import sys
from collections import Counter, defaultdict
from pathlib import Path

from pyproj import Transformer
from shapely import STRtree
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box
from shapely.ops import linemerge, polygonize, unary_union

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[5]
OUT = ROOT / "data/roads/fdr_lower_manhattan/scenery.json"
DEV = HERE.parents[1] / "dev/fdr-placeholder.json"
ORIGIN = (40.709, -73.993)  # lat, lon. The FDR network must use the same origin.
CORE = "40.6975,-74.0210,40.7260,-73.9620"
QUERIES = {
    "context": f"""[out:json][timeout:170][bbox:{CORE}];
(way[natural=water]; relation[natural=water]; way[man_made=pier]; way[leisure~"park|garden"]; relation[leisure=park];
 way[highway~"^(motorway|motorway_link|trunk|trunk_link|primary|secondary|tertiary|residential|unclassified)$"];);
out body geom;""",
    "buildings": f"""[out:json][timeout:170][bbox:{CORE}];
(way[building]; relation[building]; way["building:part"](40.699,-74.0150,40.7155,-73.984););
out tags geom;""",
    "far": """[out:json][timeout:170];
(way[natural=coastline](40.655,-74.075,40.790,-73.890);
 way[building][height~"^([4-9][0-9]|[1-9][0-9][0-9])([.]|$)"](40.726,-74.015,40.768,-73.965);
 way[building][height~"^([6-9][0-9]|[1-9][0-9][0-9])([.]|$)"](40.683,-74.045,40.6975,-73.975););
out tags geom;""",
}

to_utm = Transformer.from_crs(4326, 32618, always_xy=True)
OX, OY = to_utm.transform(ORIGIN[1], ORIGIN[0])


def xy(lat, lon):
    x, y = to_utm.transform(lon, lat)
    return x - OX, y - OY


def load(cache: Path, name: str):
    path = cache / f"{name}.json"
    if not path.exists():
        cache.mkdir(parents=True, exist_ok=True)
        subprocess.run(
            ["curl", "-sSf", "--compressed", "-m", "280", "--retry", "3", "--retry-delay", "25",
             "--retry-all-errors", "-A", "osm-scenery-build/1.0", "--data-urlencode", f"data={QUERIES[name]}",
             "https://overpass-api.de/api/interpreter", "-o", str(path)], check=True)  # fmt: skip
    data = json.loads(path.read_text())
    return data["elements"], data["osm3s"]["timestamp_osm_base"]


def points(geometry):
    return [xy(p["lat"], p["lon"]) for p in geometry if p]


def polygon(e):
    """Outer boundary of a way or multipolygon. Courtyards are dropped."""
    if e["type"] == "way":
        pts = points(e.get("geometry", []))
        parts = [Polygon(pts)] if len(pts) > 3 and pts[0] == pts[-1] else []
    else:
        lines = [LineString(points(m["geometry"])) for m in e.get("members", [])
                 if m.get("role") in ("outer", "outline") and len(m.get("geometry") or []) > 1]  # fmt: skip
        parts = list(polygonize(unary_union(lines))) if lines else []
    parts = [p.buffer(0) for p in parts]
    out = []
    for p in parts:
        out += p.geoms if isinstance(p, MultiPolygon) else [p]
    return [Polygon(p.exterior) for p in out if p.area > 1]


def metres(tags, key, default=None):
    m = re.match(r"^\s*([\d.]+)", tags.get(key, ""))
    return float(m.group(1)) if m else default


scenery, notes, numbers = [], Counter(), Counter()


def add(kind, pts, height=0.0, key=None, z=0.0):
    if key is None:
        numbers[kind] += 1
        key = f"{kind}-{numbers[kind]}"
    foot = [[round(p[0], 1), round(p[1], 1), round(p[2] if len(p) > 2 else z, 1)] for p in pts]
    scenery.append(dict(id=key, kind=kind, footprint=foot, heightM=round(height, 1)))


def add_polygon(kind, p, height=0.0, z=0.0, tolerance=0.6, smallest=12.0):
    for q in getattr(p, "geoms", [p]):
        q = q.simplify(tolerance)
        if isinstance(q, Polygon) and q.area >= smallest and len(q.exterior.coords) > 3:
            add(kind, q.exterior.coords[:-1], height, z=z)


# ---- Bridges. Tower positions and heights are OSM bridge:support=pylon outlines;
# deck heights are approximate published clearances. Order runs Manhattan to Brooklyn:
# street, anchorage, tower, tower, anchorage, street.
BRIDGES = {
    "brooklyn": (82.9, [(40.71165, -74.00420, 2), (40.709296, -74.000894, 27), (40.707267, -73.998339, 37),
                        (40.704102, -73.994359, 37), (40.701982, -73.991716, 27), (40.70040, -73.98975, 3)]),
    "manhattan": (102, [(40.71480, -73.99478, 2), (40.710825, -73.992642, 33), (40.708811, -73.991494, 41),
                        (40.705115, -73.989441, 41), (40.703084, -73.988278, 33), (40.69945, -73.98627, 3)]),
    "williamsburg": (94, [(40.71762, -73.98545, 1), (40.715500, -73.978400, 36), (40.714421, -73.974791, 41),
                          (40.712785, -73.969429, 41), (40.711620, -73.965600, 36), (40.71022, -73.96105, 5)]),
}  # fmt: skip
PLACES = [
    ("Brooklyn Bridge", 40.70568, -73.99635, 62), ("Manhattan Bridge", 40.70696, -73.99047, 72),
    ("Williamsburg Bridge", 40.71360, -73.97211, 72), ("South Street Seaport", 40.70640, -74.00300, 34),
    ("Pier 17", 40.70535, -74.00143, 34), ("One World Trade Center", 40.71304, -74.01321, 560),
    ("8 Spruce Street", 40.71084, -74.00555, 292), ("Municipal Building", 40.71300, -74.00385, 205),
    ("Two Bridges", 40.71080, -73.99180, 150), ("Lower East Side", 40.71400, -73.98250, 70),
    ("Battery Park", 40.70330, -74.01560, 40), ("East River", 40.70850, -73.98100, 8),
    ("DUMBO", 40.70330, -73.98950, 60),
]  # fmt: skip


def corridor(ways):
    """OSM ways that make up the FDR from the Battery Park Underpass portal to Houston Street."""
    out = []
    for e in ways:
        t = e["tags"]
        if t.get("highway") not in ("motorway", "motorway_link") or e["id"] in (5681925, 413749473):
            continue
        lat = sum(p["lat"] for p in e["geometry"]) / len(e["geometry"])
        lon = sum(p["lon"] for p in e["geometry"]) / len(e["geometry"])
        if not (40.7013 < lat < 40.7228 and -74.0122 < lon < -73.970):
            continue
        # The box also holds BQE ramps in Brooklyn; the FDR stays north of this line across the river.
        if lat < 40.7055 and lon > -74.0030:
            continue
        if lat > 40.711 and lon < -73.985:  # Holland Tunnel ramps
            continue
        if t.get("tunnel") == "yes" and lat < 40.71:
            continue
        out.append(e)
    return out


def build(cache: Path):
    context, stamp = load(cache, "context")
    buildings, stamp_b = load(cache, "buildings")
    far, stamp_f = load(cache, "far")
    ways = [e for e in context if "highway" in e.get("tags", {}) and e.get("geometry")]
    fdr = corridor(ways)

    # Land and water. OSM coastlines keep land on their left.
    x0, y0 = xy(40.658, -74.072)
    x1, y1 = xy(40.787, -73.893)
    frame = box(x0, y0, x1, y1)
    coast = [LineString(points(e["geometry"])) for e in far if e["tags"].get("natural") == "coastline"]
    merged = unary_union([frame.exterior, *[c.intersection(frame) for c in coast]])
    cells = list(polygonize(merged))
    tree, votes = STRtree(cells), defaultdict(int)
    for c in coast:
        q = list(c.coords)
        for a, b in zip(q, q[1:]):
            l = math.hypot(b[0] - a[0], b[1] - a[1])
            if l < 4:
                continue
            mx, my, nx, ny = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, -(b[1] - a[1]) / l, (b[0] - a[0]) / l
            for side in (1, -1):
                for i in tree.query(Point(mx + nx * side * 1.5, my + ny * side * 1.5), "within"):
                    votes[int(i)] += side * l
    add("water", [(-16000, -16000), (16000, -16000), (16000, 16000), (-16000, 16000)], key="east-river-and-harbor")
    land = [cells[i] for i, v in votes.items() if v > 0 and cells[i].area > 400]
    near = Point(0, 0).buffer(3200)
    for p in land:
        add_polygon("land", p, tolerance=1.5 if p.intersects(near) else 12, smallest=400)
    land_all = unary_union(land)

    for e in context:
        t = e.get("tags", {})
        if t.get("man_made") == "pier":
            for p in polygon(e):
                add_polygon("pier", p, 1.4, smallest=120)
        elif t.get("leisure") == "park" or (t.get("leisure") == "garden" and e["type"] == "way"):
            if re.search(r"Esplanade|Waterfront|Slip|Plaza|Greenway", t.get("name", "")):
                continue  # paved
            for p in polygon(e):
                add_polygon("park", p.intersection(land_all), smallest=500 if t["leisure"] == "park" else 900, tolerance=1)

    road = unary_union([LineString(points(e["geometry"])).buffer(12) for e in fdr])
    # Streets are backdrop. Anything in a tunnel, on a bridge or belonging to the FDR stays out.
    width = dict(primary=15, secondary=13, tertiary=11, trunk=17, motorway=17)
    groups = defaultdict(list)
    ids = {e["id"] for e in fdr}
    for e in ways:
        t = e["tags"]
        if e["id"] in ids or any(t.get(k, "no") not in ("no",) for k in ("tunnel", "bridge")) or t["highway"].endswith("_link"):
            continue
        groups[width.get(t["highway"], 9)].append(LineString(points(e["geometry"])))
    for w, lines in groups.items():
        line = linemerge(unary_union(lines))
        for s in getattr(line, "geoms", [line]):
            if s.length > 25:
                add("street", s.simplify(1.0).coords, 0, z=0)
                scenery[-1]["kind"] = f"street:{w}"

    # Buildings. Where OSM maps the parts of a large building, those replace the plain footprint.
    parts, whole = [], []
    for e in buildings + [f for f in far if "building" in f["tags"]]:
        t = e["tags"]
        if t.get("building") in ("roof", "construction", "shed", "guardhouse") and "building:part" not in t or "bridge:support" in t:
            continue
        for p in polygon(e):
            if t.get("building:part") and "building" not in t:
                parts.append((p, t))
            else:
                whole.append((p, t, "building:part" in t))
    index = STRtree([p for p, _ in parts])
    used = set()
    for p, t, is_part in whole:
        c = p.centroid
        if any(math.dist((c.x, c.y), xy(a, b)) < 25 for _, line in BRIDGES.values() for a, b, _ in line[2:4]):
            continue  # some bridge towers are also mapped as buildings
        name = t.get("name", "")
        if name == "One World Trade Center":
            r = p.minimum_rotated_rectangle
            add("landmark:one_wtc", r.exterior.coords[:-1], 417)
            notes["landmark"] += 1
            used.update(int(i) for i in index.query(p.buffer(6), "contains"))
            continue
        if name == "Pier 17":
            add("landmark:pier17", p.simplify(1).exterior.coords[:-1], 21)
            notes["landmark"] += 1
            continue
        if p.intersects(road) and p.intersection(road).area > .15 * p.area:
            notes["removed_on_corridor"] += 1
            continue
        mine = [int(i) for i in index.query(p.buffer(1), "contains")]
        mine = [i for i in mine if i not in used]
        cover = unary_union([parts[i][0] for i in mine]).area / p.area if mine else 0
        if cover > .6:
            used.update(mine)
            notes["from_parts"] += 1
            if not is_part:
                h = max(metres(parts[i][1], "height", 0) for i in mine)
                for i in mine:
                    emit(parts[i][0], parts[i][1], t, h)
                continue
            for i in mine:
                emit(parts[i][0], parts[i][1], t, metres(t, "height", 60))
        h = metres(t, "height")
        if h is None:
            levels = metres(t, "building:levels")
            h = levels * 3.4 + 2 if levels else 13
            notes["height_from_levels" if levels else "height_assumed"] += 1
        else:
            notes["height_mapped"] += 1
        # Detail falls with distance from the corridor: plain boxes far off, small sheds dropped.
        d = c.distance(road)
        if d > 900 and (p.area < 160 and h < 25):
            notes["small_far_dropped"] += 1
            continue
        if not near.contains(c):
            p = p.minimum_rotated_rectangle
        emit(p, t, t, h, height=h, tolerance=.5 if d < 700 else 1.6)

    for name, (tower, line) in BRIDGES.items():
        add(f"bridge:{name}", [(*xy(a, b), z) for a, b, z in line], tower, key=f"{name}-bridge")
    for name, lat, lon, h in PLACES:
        x, y = xy(lat, lon)
        add("place", [(x, y), (x + 1, y)], h, key=name)
    # Cosmetic boats, two points each: stern to bow.
    for kind, lat, lon, deg, l in [("ferry", 40.7005, -74.0060, 205, 92), ("ferry", 40.7092, -73.9870, 20, 27),
                                   ("ferry", 40.7030, -73.9990, 40, 27), ("ferry", 40.7126, -73.9705, 70, 27),
                                   ("barge", 40.7098, -73.9800, 12, 62), ("ship", 40.70490, -74.00255, 130, 60),
                                   ("ship", 40.70555, -74.00210, 130, 42)]:  # fmt: skip
        x, y = xy(lat, lon)
        a = math.radians(deg)
        add(kind, [(x, y), (x + math.cos(a) * l, y + math.sin(a) * l)])
    # First view: eye, then target, in local metres. Takes in all three bridges and One World Trade Center.
    add("camera_home", [(3000, -720, 930), (640, 220, 0)], key="home")

    meta = dict(
        attribution="© OpenStreetMap contributors", license="https://opendatacommons.org/licenses/odbl/1-0/",
        osmTimestamps=sorted({stamp, stamp_b, stamp_f}), projectedCrs="EPSG:32618", counts=dict(sorted(notes.items())),
        assumptions=[
            "Building heights are OSM height tags; otherwise levels x 3.4 m + 2 m, otherwise 13 m.",
            "Bridge towers use OSM bridge:support outlines and heights. Deck heights, cables and trusses are stylized.",
            "Pier 17 height, boats, rooftop tanks and trees are decorative and not surveyed.",
            "Buildings overlapping the FDR roadway by more than 15 percent were removed.",
            "Bridges and city streets are scenery. They carry no simulated traffic.",
        ],
    )
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(dict(originLatLon=ORIGIN, metersPerUnit=1, provenance=meta, scenery=scenery),
                              separators=(",", ":"), ensure_ascii=False) + "\n")  # fmt: skip
    print(len(scenery), "items", OUT.stat().st_size // 1024, "KB", dict(notes))
    print(Counter(s["kind"].split("-")[0] for s in scenery).most_common())
    placeholder(fdr)


def emit(p, tags, parent, parent_height, height=None, tolerance=.5):
    h = height if height is not None else metres(tags, "height", 14)
    base = metres(tags, "min_height", 0) if height is None else 0
    if h <= base:
        return
    gehry = abs(parent_height - 271.6) < .1
    use = parent.get("building", "")
    style = ("steel" if gehry else "brick" if use in ("apartments", "residential", "dormitory", "school", "church") and parent_height < 80
             else "glass" if parent_height > 150 and use in ("office", "commercial", "hotel") or use == "residential" and parent_height > 150
             else "stone" if parent_height > 85 else "city")  # fmt: skip
    roof = metres(tags, "roof:height", 0)
    if tags.get("roof:shape") in ("pyramidal", "hipped", "dome") and 1 < roof < h - base + 1:
        eave = max(base, h - roof)
        if eave > base + .5:
            add_polygon(f"building:{style}", p, eave, base, tolerance, 4)
        add_polygon("pyramid:gold" if tags.get("roof:shape") == "dome" else "pyramid:copper", p, h, eave, tolerance, 4)
        return
    add_polygon(f"building:{style}", p, h, base, tolerance, 12 if base == 0 else 4)


# ---- Placeholder road. Real OSM centerlines and lane counts, guessed heights, no SUMO network behind it.
def placeholder(fdr):
    W = 3.4
    ends = Counter()
    line = {}
    for e in fdr:
        line[e["id"]] = points(e["geometry"])
        for p in (line[e["id"]][0], line[e["id"]][-1]):
            ends[p] += 1
    pieces = []
    for e in fdr:
        q, start = line[e["id"]], 0
        for i in range(1, len(q)):
            if i == len(q) - 1 or q[i] in ends:
                pieces.append((e, q[start : i + 1]))
                start = i
    # Heights: each way has a deck level, then grades are relaxed to 5 percent.
    level = lambda t: 0 if t.get("bridge") != "yes" else 15 if t.get("layer") == "2" else 8
    z, links = defaultdict(list), defaultdict(set)
    dense = []
    for e, q in pieces:
        s = LineString(q)
        n = max(1, round(s.length / 12))
        d = [q[0], *[s.interpolate(i / n, normalized=True).coords[0] for i in range(1, n)], q[-1]]
        dense.append((e, d))
        for p in d:
            z[p].append(level(e["tags"]))
        for a, b in zip(d, d[1:]):
            links[a].add(b)
            links[b].add(a)
    h = {p: sum(v) / len(v) for p, v in z.items()}
    for _ in range(400):
        for p, others in links.items():
            m = sum(h[o] for o in others) / len(others)
            if any(abs(h[p] - h[o]) > .05 * math.dist(p, o) for o in others):
                h[p] += (m - h[p]) * .6
    segments, lanes, at_start, at_end = [], [], defaultdict(list), defaultdict(list)
    names = {"2": "Exit 2 · Brooklyn Bridge", "3": "Exit 3 · South Street", "4": "Exit 4 · Grand Street", "5": "Exit 5 · Houston Street"}
    for k, (e, d) in enumerate(dense):
        t = e["tags"]
        key, n = f"fdr{k}", max(1, int(t.get("lanes", "1")))
        g = LineString(d).simplify(.3)
        c = [p for p in d if p in (d[0], d[-1]) or g.distance(Point(p)) < 5]
        name = "FDR Drive · " + ("North" if d[-1][1] > d[0][1] else "South") if t["highway"] == "motorway" else names.get(t.get("junction:ref", "")[:1], "FDR Drive ramp")
        made = []
        for i in range(n):
            off = ((n - 1) / 2 - i) * W
            out = []
            for j, p in enumerate(c):
                a, b = c[max(0, j - 1)], c[min(len(c) - 1, j + 1)]
                l = math.dist(a, b) or 1
                out.append([round(p[0] + (b[1] - a[1]) / l * off, 2), round(p[1] - (b[0] - a[0]) / l * off, 2), round(h[p], 2)])
            length = sum(math.dist(u[:2], v[:2]) for u, v in zip(out, out[1:]))
            made.append(f"{key}_{i}")
            lanes.append(dict(id=made[-1], segmentId=key, centerline=out, widthM=W, lengthM=round(length, 2),
                              speedLimitMps=17.88 if t["highway"] == "motorway" else 11.18, allowedClasses=["passenger"],
                              nextLaneIds=[], surface="asphalt", bridge=max(p[2] for p in out) > 4))  # fmt: skip
        segments.append(dict(id=key, name=name, laneIds=made))
        at_start[d[0]].append(made)
        at_end[d[-1]].append(made)
    by = {l["id"]: l for l in lanes}
    for node, incoming in at_end.items():
        for a in incoming:
            for b in at_start.get(node, []):
                for i, lane in enumerate(a):
                    by[lane]["nextLaneIds"].append(b[min(len(b) - 1, round(i * (len(b) - 1) / max(1, len(a) - 1)))])
                for j, lane in enumerate(b):
                    src = by[a[min(len(a) - 1, round(j * (len(a) - 1) / max(1, len(b) - 1)))]]
                    if lane not in src["nextLaneIds"]:
                        src["nextLaneIds"].append(lane)
    portals = [dict(id=f"in{i}", kind="entry", laneIds=a) for i, a in enumerate(x for p, v in at_start.items() if p not in at_end for x in v)]
    portals += [dict(id=f"out{i}", kind="exit", laneIds=a) for i, a in enumerate(x for p, v in at_end.items() if p not in at_start for x in v)]
    DEV.write_text(json.dumps(dict(version="dev-fdr-placeholder", originLatLon=ORIGIN, metersPerUnit=1, roadSegments=segments,
                                   lanes=lanes, portals=portals, scenery=[]), separators=(",", ":"), ensure_ascii=False) + "\n")  # fmt: skip
    print("placeholder", len(segments), "segments", len(lanes), "lanes", [(p["id"], by[p["laneIds"][0]]["centerline"][0][:2]) for p in portals])


if __name__ == "__main__":
    build(Path(sys.argv[1]))
