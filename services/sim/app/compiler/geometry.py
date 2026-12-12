"""Polyline geometry in the authored east, north, elevation coordinate frame."""

from itertools import pairwise
from math import ceil, comb, dist, hypot
from xml.etree.ElementTree import Element


def stations(points: list[list[float]]) -> list[float]:
    result = [0.0]
    for start, end in pairwise(points):
        result.append(result[-1] + dist(start[:2], end[:2]))
    return result


def split(points: list[list[float]], distance: float) -> tuple[list[list[float]], list[list[float]]]:
    measures = stations(points)
    if not 0.001 < distance < measures[-1] - 0.001:
        raise ValueError("Split does not lie in the road interior")
    for i, stop in enumerate(measures[1:], 1):
        if abs(stop - distance) < 1e-6:
            return points[:i + 1], points[i:]
        if distance < stop:
            ratio = (distance - measures[i - 1]) / (stop - measures[i - 1])
            point = [a + (b - a) * ratio for a, b in zip(points[i - 1], points[i])]
            return [*points[:i], point], [point, *points[i:]]
    raise ValueError("Unable to locate split")


def at(points: list[list[float]], distance: float) -> list[float]:
    return split(points, distance)[0][-1]


def project_station(points: list[list[float]], target: list[float]) -> float:
    """Project a published lane point back onto its editable edge centerline."""
    best = (float("inf"), 0.0)
    traveled = 0.0
    for a, b in pairwise(points):
        dx, dy = b[0] - a[0], b[1] - a[1]
        length = hypot(dx, dy)
        if length == 0:
            continue
        x, y = target[0] - a[0], target[1] - a[1]
        t = min(1, max(0, (x * dx + y * dy) / length ** 2))
        best = min(best, (hypot(x - dx * t, y - dy * t), traveled + t * length))
        traveled += length
    return best[1]


def shape_string(points: list[list[float]]) -> str:
    return " ".join(",".join(f"{v:.4f}" for v in p) for p in points)


def node_point(node: Element) -> list[float]:
    return [float(node.get(axis, "0")) for axis in ("x", "y", "z")]


def sample(control: list[list[float]], shape: str) -> list[list[float]]:
    # Straight retains piecewise-line control points. A curved edit uses a
    # quadratic or cubic Bezier, with one endpoint on each connected road.
    if shape == "straight" or len(control) == 2:
        return control[:]
    if len(control) > 4:
        raise ValueError("Curves take two, three or four control points")
    steps = max(8, min(128, ceil(stations(control)[-1] / 5)))
    degree = len(control) - 1
    points = []
    for i in range(steps + 1):
        t = i / steps
        weights = [comb(degree, k) * t ** k * (1 - t) ** (degree - k) for k in range(degree + 1)]
        points.append([sum(weight * p[axis] for weight, p in zip(weights, control)) for axis in range(3)])
    return points


def offset(points: list[list[float]], distance: float) -> list[list[float]]:
    """Offset the center of a widened road to preserve the intended side."""
    directions = []
    for a, b in pairwise(points):
        dx, dy = b[0] - a[0], b[1] - a[1]
        length = hypot(dx, dy)
        directions.append((-dy / length, dx / length) if length else (0.0, 0.0))
    result = []
    for i, (x, y, z) in enumerate(points):
        ax, ay = directions[max(i - 1, 0)]
        bx, by = directions[min(i, len(directions) - 1)]
        # Scale the averaged normal to keep perpendicular width at bends.
        divisor = max(0.5, 1 + ax * bx + ay * by)
        result.append([x + distance * (ax + bx) / divisor, y + distance * (ay + by) / divisor, z])
    return result


def crossing(a: list[float], b: list[float], c: list[float],
             d: list[float]) -> tuple[list[float], float] | None:
    """Interior plan-view intersection and vertical separation, if any."""
    x, y = b[0] - a[0], b[1] - a[1]
    u, v = d[0] - c[0], d[1] - c[1]
    det = x * v - y * u
    if abs(det) < 1e-9:
        return None
    f = ((c[0] - a[0]) * v - (c[1] - a[1]) * u) / det
    g = ((c[0] - a[0]) * y - (c[1] - a[1]) * x) / det
    if 1e-6 < f < 1 - 1e-6 and 1e-6 < g < 1 - 1e-6:
        z = a[2] + f * (b[2] - a[2])
        return [a[0] + f * x, a[1] + f * y, z], abs(z - c[2] - g * (d[2] - c[2]))
    return None


def low_clearance(lanes, changed, check_time):
    """Check crossings involving changed carriageways in the accepted scene."""
    from collections import defaultdict
    from math import floor

    def cells(a, b):
        for x in range(floor(min(a[0], b[0]) / 40), floor(max(a[0], b[0]) / 40) + 1):
            for y in range(floor(min(a[1], b[1]) / 40), floor(max(a[1], b[1]) / 40) + 1):
                yield x, y

    # Compare external lanes. The internal paths at authored junctions can
    # intentionally cross on the same surface and are governed by SUMO.
    grid = defaultdict(list)
    external = [lane for lane in lanes if not lane.segmentId.startswith(":")]
    for lane in external:
        check_time()
        for a, b in pairwise(lane.centerline):
            segment = (lane.id, a, b)
            for cell in cells(a, b):
                grid[cell].append(segment)
    for lane in external:
        if lane.segmentId not in changed:
            continue
        for a, b in pairwise(lane.centerline):
            check_time()
            for cell in cells(a, b):
                for lane_id, c, d in grid[cell]:
                    if lane_id == lane.id:
                        continue
                    hit = crossing(a, b, c, d)
                    if hit and hit[1] < 5:
                        return lane.segmentId, lane_id, *hit
    return None
