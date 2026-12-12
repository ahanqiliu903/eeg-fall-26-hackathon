"""Static, non-routable context. Runway axes follow OSM, other footprints are illustrative."""

from math import atan2, cos, sin, hypot
from random import Random

RUNWAYS = ((5789285, 514833230), (514833227, 514833226, 5825012), (514833232, 5789289))


def build_scenery(source, project):
    nodes = source["nodes"]
    ways = {w["id"]: w["nodes"] for w in source["ways"]}
    output = []

    def add(kind, points, height=0):
        output.append(
            dict(
                id=f"{kind}-{len(output)}",
                kind=kind,
                footprint=[[round(x, 2), round(y, 2), 0] for x, y in points],
                heightM=height,
            )
        )

    def box(kind, x, y, width, depth, theta, height=0):
        u, v = cos(theta), sin(theta)
        add(
            kind,
            [
                (x + dx * u - dy * v, y + dx * v + dy * u)
                for dx, dy in [
                    (-width / 2, -depth / 2),
                    (width / 2, -depth / 2),
                    (width / 2, depth / 2),
                    (-width / 2, depth / 2),
                ]
            ],
            height,
        )

    add("airport", [(-3350, -2700), (-1970, -3200), (-1430, -2240), (-420, -345), (-2610, -215)])
    for parts in RUNWAYS:
        a, b = ways[parts[0]][0], ways[parts[-1]][-1]
        x, y = project(*nodes[str(a)])
        u, v = project(*nodes[str(b)])
        t = atan2(-(u - x), v - y)
        box("runway", (x + u) / 2, (y + v) / 2, 46, hypot(u - x, v - y), t)
        box(
            "taxiway",
            (x + u) / 2 - 90 * cos(t),
            (y + v) / 2 - 90 * sin(t),
            23,
            hypot(u - x, v - y) * 0.94,
            t,
        )

    # Terminal and cargo masses west of the parallels.
    for i in range(3):
        x, y = -2030 - i * 220, -860 - i * 475
        box("terminal", x, y, 90, 310, -0.44, 20)
        for k in [-1, 0, 1]:
            u, v = x + 110 + k * 50, y - 40 + k * 110
            box("terminal", u, v, 190, 27, -0.44, 13)
            for sign in (-1, 1):
                box(
                    "aircraft",
                    u + 65 + sign * 18,
                    v - 28 + sign * 37,
                    41,
                    40,
                    -0.44 + sign * 1.57,
                    10,
                )
    box("control_tower", -1980, -1220, 18, 18, 0, 64)
    add("port", [(60, -1950), (1675, -1950), (1530, -720), (850, -505), (125, -405)])
    add(
        "water",
        [
            (1550, -2190),
            (3750, -2190),
            (3750, 1270),
            (2270, 1340),
            (2140, 240),
            (1710, 30),
            (1480, -685),
            (1590, -1230),
        ],
    )
    add("rail", [(-55, -2160), (-20, -1170), (115, -495), (525, -160), (765, 390), (1300, 1010)])
    rand = Random(14)
    for x in range(225, 1440, 90):
        for y in range(-1850, -700, 62):
            if rand.random() < 0.68:
                box("container_stack", x, y, 66, 19, 0.03, rand.choice([2.6, 5.2, 7.8]))
    for x in range(-1700, 0, 140):
        for y in range(680, 1350, 130):
            kind = rand.choice(["warehouse", "building"])
            box(
                kind,
                x + rand.randint(-20, 20),
                y,
                rand.randint(30, 90),
                rand.randint(25, 65),
                -0.15,
                rand.randint(6, 24),
            )
    return output
