"""Build the Midtown around the pilot: buildings, ground, plants, labels and the opening view.

    .venv/bin/python -m tools.fifth.scenery                       # from the saved extract, offline
    .venv/bin/python -m tools.fifth.scenery /path/to/osm-cache    # downloads if the cache is empty, then rewrites the extract

Shapes are worked out in the street frame of street.py, where blocks are plain rectangles.
"""

from collections import Counter
import json
from math import cos, floor, pi, sin
from pathlib import Path
import re
import subprocess
import sys

from .network import OUT
from .street import CROSS, ENDS, FT, ORIGIN, PILOT, REACH, ROW_FT, SIDE_ROW_FT, from_latlon, to_map

EXTRACT = OUT / "source/midtown.json"
QUERIES = {
    "area": """[out:json][timeout:170][bbox:40.7555,-73.9830,40.7625,-73.9715];
(way[building]; relation[building]; way["building:part"]; relation["building:part"];
 way[leisure=garden]; way[landuse=grass]; way[natural=tree_row]; node[natural=tree];);
out body geom;""",
    "far": """[out:json][timeout:170][bbox:40.7440,-73.9960,40.7740,-73.9580];
way[building][height~"^([7-9][0-9]|[1-9][0-9][0-9])([.]|$)"];
out body geom;""",
}
TAGS = ("name", "height", "min_height", "building", "building:part", "building:levels", "building:colour", "building:material",
        "roof:shape", "roof:height", "roof:colour", "roof:material", "start_date", "leisure", "landuse", "natural")


# ---- Source

def download(cache):
    cache.mkdir(parents=True, exist_ok=True)
    out = []
    for name, query in QUERIES.items():
        path = cache / f"{name}.json"
        if not path.exists():
            subprocess.run(["curl", "-sSf", "--compressed", "-m", "280", "--retry", "5", "--retry-delay", "30", "--retry-all-errors",
                            "-A", "osm-scenery-build/1.0", "--data-urlencode", f"data={query}",
                            "https://overpass-api.de/api/interpreter", "-o", str(path)], check=True)
        out.append((name, json.loads(path.read_text())))
    return out


def outer(e):
    """Outer rings of a way or multipolygon. Courtyards are dropped."""
    if e["type"] == "node":
        return [[(e["lat"], e["lon"])]]
    lines = [e["geometry"]] if e["type"] == "way" else [m["geometry"] for m in e["members"] if m["role"] in ("outer", "outline") and m.get("geometry")]
    lines, rings = [[(p["lat"], p["lon"]) for p in line] for line in lines], []
    while lines:
        ring = lines.pop()
        while ring[0] != ring[-1]:
            i = next((i for i, n in enumerate(lines) if ring[-1] in (n[0], n[-1])), None)
            if i is None:
                break
            n = lines.pop(i)
            ring += (n if n[0] == ring[-1] else n[::-1])[1:]
        rings.append(ring)
    return rings


def extract(cache):
    """Keep only what the build uses."""
    items, seen, stamp = [], set(), ""
    for name, data in download(cache):
        stamp = max(stamp, data["osm3s"]["timestamp_osm_base"])
        for e in data["elements"]:
            t, key = e.get("tags", {}), f"{e['type'][0]}{e['id']}"
            if key in seen or name == "far" and "building" not in t or not ("building" in t or "building:part" in t) and t.get("natural") not in ("tree", "tree_row") \
                    and t.get("leisure") != "garden" and t.get("landuse") != "grass":
                continue
            if t.get("location") == "underground" or t.get("layer", "0").startswith("-"):
                continue
            seen.add(key)
            for i, ring in enumerate(outer(e)):
                items.append(dict(id=key + (f".{i}" if i else ""), far=name == "far", tags={k: t[k] for k in TAGS if k in t},
                                  ring=[[round(a, 6), round(b, 6)] for a, b in ring]))
    head = dict(attribution="© OpenStreetMap contributors", license="ODbL 1.0, https://opendatacommons.org/licenses/odbl/1-0/",
                sourceUrl="https://overpass-api.de/api/interpreter", osmTimestamp=stamp, queries=QUERIES)
    EXTRACT.write_text(json.dumps(head, ensure_ascii=False, indent=1)[:-2] + ',\n "items": [\n'
                       + ",\n".join(json.dumps(i, ensure_ascii=False, separators=(",", ":")) for i in items) + "\n]}\n")


# ---- Plane geometry on lists of (u, v)

def area(p):
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(p, p[1:] + p[:1])) / 2


def inside(q, p):
    hit = False
    for (x, y), (z, w) in zip(p, p[1:] + p[:1]):
        if (y > q[1]) != (w > q[1]) and q[0] < (z - x) * (q[1] - y) / (w - y) + x:
            hit = not hit
    return hit


def bounds(p):
    us, vs = zip(*p)
    return min(us), min(vs), max(us), max(vs)


def samples(p, n=14):
    """Points spread over the inside of a polygon."""
    u0, v0, u1, v1 = bounds(p)
    grid = [(u0 + (u1 - u0) * (i + .5) / n, v0 + (v1 - v0) * (j + .5) / n) for i in range(n) for j in range(n)]
    return [q for q in grid if inside(q, p)] or [(sum(a for a, _ in p) / len(p), sum(b for _, b in p) / len(p))]


def clip(p, axis, limit, side):
    """Keep the part where side * (coordinate - limit) >= 0."""
    out, gap = [], lambda q: side * (q[axis] - limit)
    for a, b in zip(p, p[1:] + p[:1]):
        f, g = gap(a), gap(b)
        if f >= 0:
            out.append(a)
        if f * g < 0:
            t = f / (f - g)
            out.append(tuple(x + (y - x) * t for x, y in zip(a, b)))
    return out


def simplify(p, tolerance):
    """Drop corners that hardly matter, the least important first."""
    p = [q for q, r in zip(p, p[1:] + p[:1]) if q != r]
    while len(p) > 4:
        def off(i):
            (x, y), (a, b), (c, d) = p[i], p[i - 1], p[(i + 1) % len(p)]
            length = ((c - a) ** 2 + (d - b) ** 2) ** .5
            return abs((c - a) * (y - b) - (d - b) * (x - a)) / length if length > 1e-6 else 0
        worst = min(range(len(p)), key=off)
        if off(worst) > tolerance:
            break
        p.pop(worst)
    return p


# ---- The grid. Middle and half width between curbs, in meters, fitted to OpenStreetMap centerlines.

STREETS = {"57": (-562, 9), "56": (-476, 5), "55": (-398, 5), "54": (-318, 5), "53": (-237.5, 5),
           **{n: (CROSS[n], 4.6) for n in ("52", "51", "50", "49", "48")},
           "47": (238, 5), "46": (318, 5), "45": (397, 5), "44": (477, 5)}
AVENUES = {"7": (584, 9), "6": (311, 9), "5": (0, 27 * FT), "madison": (-156, 27 * FT), "park": (-310.7, 17.5), "lexington": (-468, 7.5)}
PLAZA = (123.5, 4.5)  # Rockefeller Plaza, 48th to 51st
MEDIAN = (-314.5, -307)
LINE = ROW_FT / 2 * FT  # building line of the avenue
SIDE = SIDE_ROW_FT / 2 * FT

scenery, numbers, notes = [], Counter(), Counter()


def add(kind, pts, height=0.0, base=0.0, key=None):
    """`pts` are (u, v) or (u, v, z)."""
    if key is None:
        numbers[kind] += 1
        key = f"{kind.replace(':', '-')}-{numbers[kind]}"
    foot = [[round(c, 2) for c in (*to_map(*p[:2]), p[2] if len(p) > 2 else base)] for p in pts]
    scenery.append(dict(id=key, kind=kind, footprint=foot, heightM=round(height, 2)))


def rect(u0, u1, v0, v1):
    return [(u0, v0), (u0, v1), (u1, v1), (u1, v0)]


def around(u, v, half, sides=4):
    turn = pi / sides
    return [(u + half / cos(turn) * cos(turn + 2 * pi * i / sides), v + half / cos(turn) * sin(turn + 2 * pi * i / sides)) for i in range(sides)]


# ---- Buildings

# The renderer picks a wall color from the first corner, and whether a water tank stands on the roof. Starting the
# outline at a suitable corner keeps all parts of one building the same color, and tanks off the landmarks.
SHADES = dict(city=8, brick=6, stone=5, glass=5)


def shade(p):
    x, y = (round(c, 2) for c in to_map(*p))
    return floor(abs(sin(x * 12.9 + y * 78.2) * 43758.5))


def solid(style, p, top, base=0.0, color=0, landmark=True):
    p = p[::-1] if area([to_map(*q) for q in p]) < 0 else list(p)
    n = SHADES[style]

    def fits(q):
        return shade(q) % n == color % n and (not landmark or shade(q) % 10 > 2)
    start = next((i for i, q in enumerate(p) if fits(q)), None)
    if start is None:
        i = max(range(len(p)), key=lambda i: sum((a - b) ** 2 for a, b in zip(p[i - 1], p[i])))
        a, b = p[i - 1], p[i]
        for k in range(1, 40):
            q = tuple(x + (y - x) * k / 40 for x, y in zip(a, b))
            if fits(q):
                p.insert(i, q)
                start = i
                break
    p = p[start or 0:] + p[:start or 0]
    add(f"building:{style}", p, top, base)


def metres(tags, key):
    m = re.match(r"\s*([\d.]+)", tags.get(key, ""))
    return float(m.group(1)) if m else None


CATHEDRAL = "Saint Patrick’s Cathedral"  # shaped by cathedral()
STYLES = {"Saks Fifth Avenue": "stone", "30 Rockefeller Plaza": "stone", "International Building": "stone", "British Empire Building": "stone",
          "La Maison Française": "stone", "One Rockefeller Plaza": "stone", "Olympic Tower": "glass", "Saint Patrick’s Rectory": "stone",
          "Terence Cardinal Cooke - Cathedral Library": "stone", "1270 Avenue of the Americas": "stone", "Radio City Music Hall": "stone",
          "Villard Mansion": "brick", "Cartier": "stone", "75 Rockefeller Plaza": "stone"}


def height(tags):
    h = metres(tags, "height")
    if h is None:
        levels = metres(tags, "building:levels")
        h = levels * 3.6 + 3 if levels else None
    return h


def style(tags, top):
    if tags.get("name") in STYLES:
        return STYLES[tags["name"]]
    material, color = tags.get("building:material"), tags.get("building:colour", "")
    if material == "brick":
        return "brick"
    if material == "glass" or color == "black":
        return "glass"
    if re.fullmatch("#[0-9A-Fa-f]{6}", color):
        r, g, b = (int(color[i:i + 2], 16) for i in (1, 3, 5))
        if r > 1.35 * b and r + g + b < 420:
            return "brick"
        if b >= r or r + g + b < 330:
            return "glass"
        return "stone" if r + g + b > 560 else "city"
    year = int((re.match(r"\d{4}", tags.get("start_date", "")) or [0])[0])
    if year >= 1955 and top > 45 or not year and top > 130:
        return "glass"
    return "stone" if top > 80 else "city"


def off_streets(p):
    """Cut a footprint back to the building lines of the modeled streets."""
    u, v = (sum(c) / len(p) for c in zip(*p))
    before = abs(area(p))
    if min(abs(q[1]) for q in p) < LINE or min(q[1] for q in p) * max(q[1] for q in p) < 0:
        p = clip(p, 1, (LINE + .05) * (1 if v > 0 else -1), 1 if v > 0 else -1)
    for name, at in CROSS.items():
        if p and min(q[0] for q in p) < at + SIDE and max(q[0] for q in p) > at - SIDE:
            s = 1 if u > at else -1
            p = clip(p, 0, at + s * (SIDE + .05), s)
    if not p or abs(area(p)) < before - .5:
        notes["cut back to a building line"] += 1
    return p


def compose(whole, parts):
    """Stack the mapped parts of one building. Each starts on top of what is already under it, so walls never share a plane."""
    tags, ring = whole
    spots = samples(ring)
    cover = sum(any(inside(q, p) for _, p in parts) for q in spots) / len(spots)
    if cover <= .6 or "building:part" in tags:
        parts = [(tags, ring), *parts]
        cover = 0 if cover <= .6 else cover
    known = [(height(t), t, p) for t, p in parts]
    if cover == 0 and known[0][0] is None:
        tallest = max([h for h, _, _ in known if h], default=None)
        if tallest is None:
            notes["height assumed"] += 1
        known[0] = (14 if tallest is None or len(known) > 1 else tallest, tags, ring)
    top = max(h or 0 for h, _, _ in known)
    look, color = style(tags, top), shade(ring[0])
    if tags.get("name") == CATHEDRAL:
        return
    # Wide before narrow at the same height, so copies drop out.
    known = sorted((k for k in known if k[0]), key=lambda k: (k[0], -abs(area(k[2]))))
    placed = []
    for h, t, p in known:
        p = off_streets(p)
        if len(p) < 3 or abs(area(p)) < 5:
            continue
        spots = samples(p)
        under = sorted(max([a for a, _, o in placed if inside(q, o)], default=0) for q in spots)
        floor_ = max(metres(t, "min_height") or 0, under[len(under) // 25])
        if floor_ >= h - .3:
            continue
        roof = metres(t, "roof:height") or 0
        peaked = t.get("roof:shape") in ("pyramidal", "hipped", "dome") and 1 < roof <= h - floor_ + 1
        eave = max(floor_, h - roof) if peaked else h
        p = simplify(p, .35)
        if eave > floor_ + .3:
            solid(look, p, eave, floor_, color, tags.get("name") in STYLES)
        if peaked:
            green = t.get("roof:material") == "copper" or t.get("roof:colour", "").lower() in ("green", "#79a894")
            add(f"pyramid:{'copper' if green else 'stone'}", p, h, eave)
        placed.append((h, floor_, p))


def buildings(items):
    wholes, parts = [], []
    for i in items:
        t = i["tags"]
        if not ("building" in t or "building:part" in t) or len(i["ring"]) < 4 or i["ring"][0] != i["ring"][-1]:
            continue
        if t.get("building") in ("roof", "construction", "shed", "guardhouse", "kiosk") and "building:part" not in t:
            continue
        ring = [from_latlon(*p) for p in i["ring"][:-1]]
        (wholes if "building" in t else parts).append((t, ring, bounds(ring), i["far"]))
    used = set()
    for t, ring, b, far in sorted(wholes, key=lambda w: abs(area(w[1]))):
        if far:
            u, v = (sum(c) / len(ring) for c in zip(*ring))
            h = height(t)
            solid(style(t, h), simplify(ring, 2.5), h, 0, shade(ring[0]), False)
            continue
        mine = []
        for k, (s, p, c, _) in enumerate(parts):
            if k in used or c[0] > b[2] or c[2] < b[0] or c[1] > b[3] or c[3] < b[1]:
                continue
            spots = samples(p, 8)
            if sum(inside(q, ring) for q in spots) > .7 * len(spots):
                mine.append((s, p))
                used.add(k)
        compose((t, ring), mine)
    # Parts whose outline is missing stand on their own.
    for k, (t, p, _, _) in enumerate(parts):
        if k not in used and height(t) and not t.get("min_height"):
            compose(({**t, "building:part": "yes"}, p), [])


def cathedral():
    """St. Patrick's. Outline and spires from OpenStreetMap, the rest shaped after the building: 100.5 m spires,
    a nave as high as the mapped 42 m, lower aisles."""
    mid, stone, color, first = -39.0, "stone", 2, len(scenery)

    def gable(u0, u1, v0, v1, along):
        solid(stone, rect(u0, u1, v0, v1), 32, 18, color)
        for i in range(5):
            cut = (i + .5) * ((v1 - v0) if along == "u" else (u1 - u0)) / 11
            solid(stone, rect(u0, u1, v0 + cut, v1 - cut) if along == "u" else rect(u0 + cut, u1 - cut, v0, v1), 34 + 2 * i, 32 + 2 * i, color)

    ring = next([from_latlon(*p) for p in i["ring"][:-1]] for i in SOURCE["items"] if i["tags"].get("name") == CATHEDRAL)
    solid(stone, simplify(off_streets(ring), .3), 18, 0, color)
    gable(mid - 7.5, mid + 7.5, -107, -32, "v")
    gable(-61, -17, -85.5, -71.5, "u")
    solid(stone, around(mid, -107, 6.4, 8), 28, 18, color)
    add("pyramid:stone", around(mid, -107, 6.4, 8), 38, 28)
    solid(stone, rect(mid - 7.5, mid + 7.5, -32, -24.5), 33, 18, color)
    add("pyramid:stone", rect(mid - 7.5, mid + 7.5, -32, -24.5), 49, 33)
    for u in (-54.0, -24.2):
        v = -28.2
        solid(stone, around(u, v, 3.9), 46, 18, color)
        solid(stone, around(u, v, 3.1, 8), 60, 46, color)
        add("pyramid:stone", around(u, v, 3.1, 8), 100.5, 60)
        for a in (-1, 1):
            for b in (-1, 1):
                add("pyramid:stone", around(u + 3.1 * a, v + 3.1 * b, .8), 56, 46)
    for side in (-1, 1):
        for v in (-38, -45, -52, -59, -66, -92, -99):
            add("pyramid:stone", around(mid + side * 12.5, v, .8), 27, 18)
    for i, s in enumerate(scenery[first:], 1):
        s["id"] = f"cathedral-{i}"


# ---- Ground

def spread(lines):
    """Curb to curb gaps between roads, as (from, to)."""
    lines = sorted(lines)
    return [(a + x, b - y) for (a, x), (b, y) in zip(lines, lines[1:])]


def without(r, holes):
    """A rectangle less some others, as rectangles."""
    out = [r]
    for a0, a1, b0, b1 in holes:
        left = []
        for u0, u1, v0, v1 in out:
            if a0 >= u1 or a1 <= u0 or b0 >= v1 or b1 <= v0:
                left.append((u0, u1, v0, v1))
                continue
            c0, c1 = max(u0, a0), min(u1, a1)
            left += [q for q in ((u0, c0, v0, v1), (c1, u1, v0, v1), (c0, c1, v0, b0), (c0, c1, b1, v1)) if q[1] - q[0] > .01 and q[3] - q[2] > .01]
        out = left
    return out


def ground(items):
    add("land", rect(-5000, 5000, -5000, 5000), key="manhattan")
    beds = []
    for i in items:
        if i["tags"].get("leisure") == "garden" or i["tags"].get("landuse") == "grass":
            u0, v0, u1, v1 = bounds([from_latlon(*p) for p in i["ring"]])
            if CROSS["50"] < u0 < CROSS["49"] and LINE < v0 < PLAZA[0]:
                beds.append((u0, u1, v0, v1))
                add("park", rect(*beds[-1]))
    # Every block is one slab of paving at curb height. Around the pilot it starts at the building line, where the sidewalks end.
    for u0, u1 in spread(STREETS.values()):
        for v0, v1 in spread([*AVENUES.values(), *([PLAZA] if CROSS["51"] < (u0 + u1) / 2 < CROSS["48"] else [])]):
            pieces = [(u0, u1, v0, v1)]
            if ENDS[0] < (u0 + u1) / 2 < ENDS[1] and (v0 == AVENUES["5"][1] or v1 == -AVENUES["5"][1]):
                a = next((CROSS[n] + SIDE for n in CROSS if abs(CROSS[n] - u0) < 6), u0)
                b = next((CROSS[n] - SIDE for n in CROSS if abs(CROSS[n] - u1) < 6), u1)
                pieces = [(a, b, LINE, REACH), (u0, u1, REACH, v1)] if v0 > 0 else [(a, b, -REACH, -LINE), (u0, u1, v0, -REACH)]
            for piece in pieces:
                for r in without(piece, beds):
                    add("pier", rect(*r), .15)

    def road(name, line, half):
        add(f"street:{round(2 * half, 1):g}", line, key=name)
    north, south = -2400, 1700
    half = AVENUES["5"][1]
    road("Fifth Avenue, north", [(ENDS[0], 0), (north, 0)], half)
    road("Fifth Avenue, south", [(ENDS[1], 0), (south, 0)], half)
    for name, top, bottom in (("7", -722, south), ("6", -722, south), ("madison", north, 1190), ("lexington", north, south)):
        road(f"avenue {name}", [(top, AVENUES[name][0]), (bottom, AVENUES[name][0])], AVENUES[name][1])
    for v in (-302.3, -319.2):
        road(f"Park Avenue {v}", [(north, v), (323, v)], 4.9)
    for name, (u, half) in STREETS.items():
        if name in CROSS:
            road(f"{name} west", [(u, REACH), (u, 1100)], half)
            road(f"{name} east", [(u, -REACH), (u, -1150)], half)
        else:
            road(f"{name}", [(u, 1100), (u, -1150)], half)
    road("Rockefeller Plaza", [(CROSS["51"], PLAZA[0]), (CROSS["48"], PLAZA[0])], PLAZA[1])
    for i in range(1, 15):
        road(f"south {i}", [(477 + 79.6 * i, 1100), (477 + 79.6 * i, -1150)], 5)
    for i in range(1, 22):
        road(f"north {i}", [(-562 - 80 * i, 1100 if i < 3 else 0), (-562 - 80 * i, -1150)], 9 if i in (2, 15) else 5)
    for u0, u1 in spread(STREETS.values()):
        add("park", rect(u0 + 4, u1 - 4, *MEDIAN))
    for i in range(6):
        add("park", rect(-736 - 260 * i, -996 - 260 * i, 12, 820))


def details(items):
    rows = [([from_latlon(*p) for p in i["ring"]], i["tags"]["natural"]) for i in items if i["tags"].get("natural") in ("tree", "tree_row")]
    spots = []
    for line, kind in rows:
        if kind == "tree":
            spots.append(line[0])
        else:
            (a, b), (c, d) = line[0], line[-1]
            n = max(1, round(((c - a) ** 2 + (d - b) ** 2) ** .5 / 6))
            spots += [(a + (c - a) * k / n, b + (d - b) * k / n) for k in range(n + 1)]
    kept = []
    for u, v in spots:
        # Street trees of the modeled blocks belong to each layout.
        street = abs(v) < LINE or abs(v) < REACH and any(abs(u - CROSS[n]) < SIDE for n in PILOT)
        if not street and all((u - a) ** 2 + (v - b) ** 2 > 4 for a, b in kept):
            kept.append((u, v))
            add("tree", [(u, v)] * 2, 4.5 if 36 < u < 44 and 25 < v < 75 else 8)
    u0, u1, v0, v1 = 22, 58, 86, 104
    add("landmark:rink", rect(u0, u1, v0, v1), .25, key="The Rink at Rockefeller Center")
    solid("stone", around(40, 108.5, 2), 2, 0, 1)
    add("pyramid:gold", around(40, 108.5, 1.8), 7.5, 2, key="Prometheus")
    solid("stone", around(-38.5, 22, 1.5), 4.6, 0, 1)
    add("pyramid:copper", around(-38.5, 22, 1.6), 13.7, 4.6, key="Atlas")
    for name, u, v, h in (("Rockefeller Center", 40, 40, 44), ("St. Patrick’s Cathedral", -39, -45, 108), ("Saks Fifth Avenue", 41, -45, 76),
                          ("Olympic Tower", -101, -42, 202), ("Central Park", -900, 300, 60)):
        add("place", [(u, v), (u + 1, v)], h, key=name)
    # South of 50th Street, above the roadway, looking north along the avenue. The line of sight stays between the building lines.
    add("camera_home", CAMERA, key="home")


CAMERA = [(76, 2, 34), (-25, -2, 3)]
SOURCE = {}


def build():
    """The file's contents."""
    global scenery, numbers, notes
    scenery, numbers, notes = [], Counter(), Counter()
    SOURCE.update(json.loads(EXTRACT.read_text()))
    ground(SOURCE["items"])
    buildings(SOURCE["items"])
    cathedral()
    details(SOURCE["items"])
    record = dict(
        sourceUrl=SOURCE["sourceUrl"], dateRetrieved="2026-12-13", sourcePeriod=f"OSM extract, base {SOURCE['osmTimestamp']}",
        location="Midtown Manhattan around Fifth Avenue and 50th Street", quality="estimated",
        assumptions=[
            "© OpenStreetMap contributors. ODbL 1.0. https://www.openstreetmap.org/copyright",
            "Footprints, parts and most heights follow OpenStreetMap. Without a height tag: levels x 3.6 m + 3 m, otherwise 14 m.",
            "Buildings reaching into the 100 ft avenue or a 60 ft side street were cut back to the building line.",
            "Wall styles are guesses from color, material and age tags. St. Patrick's is shaped by hand on its mapped outline, with its mapped 100.5 m spires.",
            "Streets and blocks beyond the pilot are an even grid fitted to the mapped centerlines. Atlas, Prometheus and the rink are simple stand-ins. Nothing here affects traffic.",
        ])
    return dict(originLatLon=ORIGIN, metersPerUnit=1, provenance=record, scenery=scenery)


def text():
    data = build()
    items = data.pop("scenery")
    return json.dumps(data, ensure_ascii=False, indent=1)[:-2] + ',\n "scenery": [\n' + ",\n".join(
        json.dumps(i, ensure_ascii=False, separators=(",", ":")) for i in items) + "\n]}\n"


if __name__ == "__main__":
    if len(sys.argv) > 1:
        extract(Path(sys.argv[1]))
    (OUT / "scenery.json").write_text(text())
    print(len(scenery), "items", dict(notes), Counter(s["kind"].split(":")[0] for s in scenery).most_common())
