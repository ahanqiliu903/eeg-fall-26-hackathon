"""Compile outputs consumed by both the map renderer and the simulation engine."""

from xml.etree.ElementTree import Element

from ..contracts import Lane, Portal, RoadScene, RoadSegment

CLASSES = ("passenger", "truck", "bus")


def shape_points(shape: str) -> list[list[float]]:
    points = []
    for item in shape.split():
        x, y, *z = map(float, item.split(","))
        points.append([x, y, z[0] if z else 0.0])
    return points


def lane_classes(lane: Element) -> list[str]:
    allowed = set(lane.get("allow", "all").split())
    disallowed = set(lane.get("disallow", "").split())
    return [cls for cls in CLASSES if ("all" in allowed or cls in allowed)
            and cls not in disallowed and "all" not in disallowed]


def export_scene(net: Element, base: RoadScene, scene_version: str, labels: dict[str, str],
                 portal_edges: dict[str, str | None]) -> tuple[RoadScene, dict[str, list[str]]]:
    next_lanes: dict[str, list[str]] = {}
    for link in net.findall("connection"):
        src = f'{link.attrib["from"]}_{link.attrib["fromLane"]}'
        target = link.get("via") or f'{link.attrib["to"]}_{link.attrib["toLane"]}'
        turns = next_lanes.setdefault(src, [])
        if target not in turns:
            turns.append(target)

    lanes = []
    segments = []
    edge_lanes = {}
    for edge in net.findall("edge"):
        road_id = edge.attrib["id"]
        internal = road_id.startswith(":")
        ids = []
        for source in edge.findall("lane"):
            lane_id = source.attrib["id"]
            points = shape_points(source.attrib["shape"])
            ids.append(lane_id)
            lanes.append(Lane(
                id=lane_id,
                segmentId=road_id,
                centerline=points,
                widthM=float(source.get("width", "3.2")),
                lengthM=float(source.attrib["length"]),
                speedLimitMps=float(source.attrib["speed"]),
                allowedClasses=lane_classes(source),
                nextLaneIds=next_lanes.get(lane_id, []),
                surface="asphalt",
                bridge=max(p[2] for p in points) >= 5,
            ))
        edge_lanes[road_id] = ids
        segments.append(RoadSegment(
            id=road_id, name="Generated junction" if internal else labels[road_id], laneIds=ids,
        ))
    ids = {lane.id for lane in lanes}
    if any(target not in ids for lane in lanes for target in lane.nextLaneIds):
        raise ValueError("SUMO connection refers to a missing lane")
    portal_map = {key: edge_lanes[edge] if edge is not None else []
                  for key, edge in portal_edges.items()}
    portals = [Portal(id=p.id, kind=p.kind, laneIds=portal_map[p.id])
               for p in base.portals if portal_map[p.id]]
    return RoadScene(
        version=scene_version, originLatLon=base.originLatLon, metersPerUnit=1,
        roadSegments=segments, lanes=lanes, portals=portals, scenery=base.scenery,
    ), portal_map
