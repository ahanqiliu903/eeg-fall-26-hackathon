"""Apply an authored revision to isolated NETCONVERT plain XML inputs."""

from copy import deepcopy
from dataclasses import dataclass, field
from itertools import pairwise
from math import dist, hypot
import re
from xml.etree import ElementTree as ET

from ..contracts import AddRoad, AttachRoad, DeleteRoad, DesignRevision, MidRoadTarget, ReshapeRoad, SetConnection, SetRoad
from .errors import CompileError, issue
from .geometry import at, node_point, offset, project_station, sample, shape_string, split, stations
from .scene import shape_points

SAFE_ROAD_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,95}")
MIN_SPLIT_M = 10
MAX_SNAP_M = 40
MAX_GRADE = 0.15


@dataclass
class Piece:
    edge: ET.Element
    first_m: float
    last_m: float

    @property
    def id(self) -> str:
        return self.edge.attrib["id"]

    @property
    def lane_count(self) -> int:
        return int(self.edge.attrib["numLanes"])

    @property
    def points(self) -> list[list[float]]:
        return shape_points(self.edge.attrib["shape"])

    def set_shape(self, points: list[list[float]]) -> None:
        self.edge.set("shape", shape_string(points))


@dataclass
class Road:
    title: str
    pieces: list[Piece]
    reference: list[list[float]]
    authored: bool = False
    attached: set[str] = field(default_factory=set)


class EditableNetwork:
    def __init__(self, design, scene, nodes, edges, connections):
        self.design: DesignRevision = design
        self.nodes = {n.attrib["id"]: n for n in nodes}
        self.links = [link for link in connections]
        self.portals = {p.id: p.kind for p in scene.portals}
        base_lanes = {lane.id: lane for lane in scene.lanes}
        self.roads = {}
        for edge in edges:
            road_id = edge.attrib["id"]
            segment = next(s for s in scene.roadSegments if s.id == road_id)
            # The browser picks stations on published lane 0. Distances stay
            # in that domain across splitting and changes to lane width.
            reference = base_lanes[segment.laneIds[0]].centerline
            self.roads[road_id] = Road(segment.name, [Piece(edge, 0, stations(reference)[-1])], reference)
        self.used_ids = set(self.nodes) | set(self.roads)
        self.used_ids.update(edit.roadId for edit in design.edits if isinstance(edit, AddRoad))
        self.index = 0
        self.changed_geometry = set()
        self.diagnostics = []

    def fail(self, code, message, road_id=None, location=None):
        raise CompileError([issue(self.design, code, message, road_id=road_id, location=location)])

    def new_id(self, kind):
        while True:
            self.index += 1
            candidate = f"p2-{kind}-{self.index}"
            if candidate not in self.used_ids:
                self.used_ids.add(candidate)
                return candidate

    def new_node(self, point, kind="priority"):
        key = self.new_id("node")
        self.nodes[key] = ET.Element("node", id=key, type=kind, radius="4",
                                     **dict(zip(("x", "y", "z"), map(str, point))))
        return key

    def shape(self, edit):
        points = edit.controlPoints
        if any(abs(v) > 10000 for point in points for v in point):
            self.fail("ROAD_OUT_OF_BOUNDS", "Draw within the local construction area.", edit.roadId)
        try:
            return sample(points, edit.shape)
        except ValueError as exc:
            self.fail("INVALID_ROAD_SHAPE", str(exc), edit.roadId)

    def validate_shape(self, road_id, points):
        length = 0.0
        for a, b in pairwise(points):
            run = dist(a[:2], b[:2])
            length += run
            if run < 0.001 or abs(a[2] - b[2]) > MAX_GRADE * run:
                self.fail("INVALID_ROAD_GRADE", "Road grade must stay below 15% with a distinct horizontal path.",
                          road_id, a)
        if length < 10:
            self.fail("ROAD_TOO_SHORT", "Draw a road at least 10 meters long.", road_id, points[0])
        return length

    def add_road(self, edit):
        if SAFE_ROAD_ID.fullmatch(edit.roadId) is None:
            self.fail("INVALID_ROAD_ID", "Road IDs begin with a letter or number and use letters, digits, dots, underscores or dashes.", edit.roadId)
        points = self.shape(edit)
        length = self.validate_shape(edit.roadId, points)
        edge = ET.Element("edge", {
            "id": edit.roadId, "from": self.new_node(points[0]), "to": self.new_node(points[-1]),
            "numLanes": str(edit.laneCount), "speed": str(edit.speedLimitMps), "width": "3.5",
            "spreadType": "center", "allow": " ".join(edit.allowedClasses), "priority": "2",
            "shape": shape_string(points),
        })
        self.roads[edit.roadId] = Road(edit.roadId, [Piece(edge, 0, length)], points, authored=True)
        self.changed_geometry.add(edit.roadId)

    def split_at(self, road_id, station):
        road = self.roads[road_id]
        for i, piece in enumerate(road.pieces):
            if abs(station - piece.first_m) < 0.01 and i > 0:
                return road.pieces[i - 1], piece
            if piece.first_m + MIN_SPLIT_M <= station <= piece.last_m - MIN_SPLIT_M:
                break
        else:
            self.fail("INVALID_SPLIT", "Choose a point at least 10 m from a road end or another junction.", road_id)
        line = piece.points
        distance = project_station(line, at(road.reference, station))
        if not 1 < distance < stations(line)[-1] - 1:
            self.fail("INVALID_SPLIT", "The split is too close to the editable road's endpoint.", road_id)
        front, back = split(line, distance)
        node = self.new_node(front[-1])
        keep_downstream_id = self.portals.get(road_id) == "exit" and piece.id == road_id
        other_id = self.new_id("edge")
        left = Piece(ET.Element("edge", dict(piece.edge.attrib)), piece.first_m, station)
        right = Piece(ET.Element("edge", dict(piece.edge.attrib)), station, piece.last_m)
        left.edge.attrib.update(id=other_id if keep_downstream_id else piece.id, to=node)
        right.edge.attrib.update({"id": piece.id if keep_downstream_id else other_id, "from": node})
        left.set_shape(front)
        right.set_shape(back)
        for link in self.links:
            if link.get("from") == piece.id:
                link.set("from", right.id)
            if link.get("to") == piece.id:
                link.set("to", left.id)
        road.pieces[i:i + 1] = [left, right]
        for lane in range(piece.lane_count):
            self.link(left, lane, right, lane)
        if piece.id in self.changed_geometry:
            self.changed_geometry.add(other_id)
        return left, right

    def link(self, source, src_lane, target, dst_lane):
        attrs = {"from": source.id, "fromLane": str(src_lane), "to": target.id, "toLane": str(dst_lane)}
        if not set(source.edge.attrib["allow"].split()).intersection(target.edge.attrib["allow"].split()):
            self.fail("INCOMPATIBLE_CLASSES", "These lanes have no vehicle class in common.", source.id)
        if not any(all(link.get(k) == v for k, v in attrs.items()) for link in self.links):
            self.links.append(ET.Element("connection", attrs))

    def resize(self, piece, count, side):
        added = count - piece.lane_count
        if not added:
            return
        width = float(piece.edge.attrib["width"])
        if side != "center":
            piece.set_shape(offset(piece.points, added * width / 2 * (1 if side == "left" else -1)))
        shift = {"left": 0, "center": added // 2, "right": added}[side]
        for link in self.links[:]:
            for key, lane in (("from", "fromLane"), ("to", "toLane")):
                if link.get(key) == piece.id:
                    index = int(link.attrib[lane]) + shift
                    if not 0 <= index < count:
                        self.links.remove(link)
                        break
                    link.set(lane, str(index))
        piece.edge.set("numLanes", str(count))

    def attach(self, edit: AttachRoad):
        road = self.roads[edit.roadId]
        target = self.roads[edit.targetRoadId]
        start = edit.endpoint == "start"
        piece = road.pieces[0 if start else -1]
        source_end = "from" if start else "to"
        if not road.authored or road is target or edit.endpoint in road.attached:
            self.fail("INVALID_ATTACHMENT", "Choose an unattached endpoint on a new road.", edit.roadId)

        if isinstance(edit.target, MidRoadTarget):
            left, right = self.split_at(edit.targetRoadId, edit.target.distanceM)
            receiving = left if start else right
        else:
            if edit.target.endpoint != ("end" if start else "start"):
                self.fail("ATTACHMENT_DIRECTION", "Roads must meet in the direction of travel.", edit.targetRoadId)
            if self.portals.get(edit.targetRoadId) == ("exit" if start else "entry"):
                self.fail("PROTECTED_PORTAL", "Attach inside the map boundary.", edit.targetRoadId)
            receiving = target.pieces[-1 if start else 0]

        node_id = receiving.edge.attrib["to" if start else "from"]
        points = piece.points
        end_index = 0 if start else -1
        point = node_point(self.nodes[node_id])
        if dist(points[end_index][:2], point[:2]) > MAX_SNAP_M or abs(points[end_index][2] - point[2]) > 3:
            self.fail("ATTACHMENT_TOO_FAR", "Move the endpoint closer to the selected road and elevation.",
                      edit.roadId, point)
        # Move the adjacent sampled points with the snapped endpoint so the
        # original tangent and slope are kept through the local adjustment.
        order = points if start else points[::-1]
        distances = stations(order)
        correction = [a - b for a, b in zip(point, order[0])]
        blend = max(1, min(distances[-1], 4 * hypot(*correction[:2]) + 15))
        adjusted = [[value + delta * max(0, 1 - x / blend) for value, delta in zip(p, correction)]
                    for p, x in zip(order, distances)]
        piece.set_shape(adjusted if start else adjusted[::-1])
        piece.edge.set(source_end, node_id)
        road.attached.add(edit.endpoint)
        if self.nodes[node_id].get("type") == "dead_end":
            self.nodes[node_id].set("type", "priority")

        pairs = [(j.roadLane, j.targetLane) for j in edit.laneJoins]
        if any(a >= piece.lane_count or b >= receiving.lane_count for a, b in pairs):
            self.fail("UNKNOWN_LANE", "An attachment lane is outside the carriageway's lane range.", edit.roadId, point)
        if edit.join == "own_lane":
            if start or not isinstance(edit.target, MidRoadTarget) or len(pairs) != 1:
                self.fail("INVALID_OWN_LANE", "Use a single-lane merge into the middle of the receiving road.",
                          edit.roadId, point)
            src, adjacent = pairs[0]
            count = receiving.lane_count
            if adjacent not in (0, count - 1) or count >= 12:
                self.fail("INVALID_OWN_LANE", "Choose an outside lane where the road can widen.", edit.targetRoadId, point)
            right_side = adjacent == 0
            if count == 1:
                ahead = receiving.points[1]
                approach = piece.points[-2]
                right_side = ((ahead[0] - point[0]) * (approach[1] - point[1]) -
                              (ahead[1] - point[1]) * (approach[0] - point[0])) <= 0
            self.resize(receiving, count + 1, "right" if right_side else "left")
            self.changed_geometry.add(receiving.id)
            pairs = [(src, 0 if right_side else count)]
        for a, b in pairs:
            if start:
                self.link(receiving, b, piece, a)
            else:
                self.link(piece, a, receiving, b)
        self.changed_geometry.add(piece.id)

    def delete(self, edit):
        removed = {p.id for p in self.roads.pop(edit.roadId).pieces}
        self.links = [link for link in self.links if link.get("from") not in removed and link.get("to") not in removed]

    def set_road(self, edit):
        road = self.roads[edit.roadId]
        old_count = road.pieces[0].lane_count
        added_lanes = []
        for piece in road.pieces:
            if edit.laneCount is not None:
                # Preserve dedicated receiving lanes when editing the logical
                # road. Its downstream pieces retain the same additional lanes.
                count = piece.lane_count + edit.laneCount - old_count
                if not 1 <= count <= 12:
                    self.fail("INVALID_LANE_COUNT", "The lane change exceeds the supported road width after widening.",
                              edit.roadId)
                delta = count - piece.lane_count
                shift = {"left": 0, "center": delta // 2, "right": delta}[edit.wideningSide]
                added_lanes.append([i for i in range(count) if not shift <= i < shift + piece.lane_count])
                self.resize(piece, count, edit.wideningSide)
                if delta:
                    self.changed_geometry.add(piece.id)
            if edit.speedLimitMps is not None:
                piece.edge.set("speed", str(edit.speedLimitMps))
            if edit.allowedClasses is not None:
                piece.edge.set("allow", " ".join(edit.allowedClasses))
        for (front, upstream), (back, downstream) in pairwise(zip(road.pieces, added_lanes)):
            for a, b in zip(upstream, downstream):
                self.link(front, a, back, b)

    def reshape(self, edit):
        road = self.roads[edit.roadId]
        if len(road.pieces) != 1:
            self.fail("RESHAPE_SPLIT_ROAD", "Undo the split before reshaping the road.", edit.roadId)
        piece = road.pieces[0]
        points = self.shape(edit)
        points[0] = node_point(self.nodes[piece.edge.attrib["from"]])
        points[-1] = node_point(self.nodes[piece.edge.attrib["to"]])
        piece.last_m = self.validate_shape(edit.roadId, points)
        piece.set_shape(points)
        road.reference = points
        self.changed_geometry.add(piece.id)

    def set_connection(self, edit):
        source = self.roads[edit.fromLane.roadId]
        target = self.roads[edit.toLane.roadId]
        pairs = [(a, b) for a in source.pieces for b in target.pieces
                 if a.edge.get("to") == b.edge.get("from")]
        if len(pairs) != 1:
            self.fail("AMBIGUOUS_JUNCTION", "Choose lanes on roads that meet at one directed junction.",
                      edit.fromLane.roadId)
        src, dst = pairs[0]
        a, b = edit.fromLane.laneIndex, edit.toLane.laneIndex
        if a >= src.lane_count or b >= dst.lane_count:
            self.fail("UNKNOWN_LANE", "An explicit connection lane no longer exists.", edit.fromLane.roadId)
        if edit.action == "add":
            self.link(src, a, dst, b)
        else:
            self.links = [link for link in self.links if
                          (link.get("from"), link.get("fromLane"), link.get("to"), link.get("toLane"))
                          != (src.id, str(a), dst.id, str(b))]

    def apply(self):
        for edit in self.design.edits:
            match edit:
                case AddRoad():
                    self.add_road(edit)
                case AttachRoad():
                    self.attach(edit)
                case DeleteRoad():
                    self.delete(edit)
                case SetRoad():
                    self.set_road(edit)
                case ReshapeRoad():
                    self.reshape(edit)
                case SetConnection():
                    self.set_connection(edit)
        if not self.roads:
            self.fail("EMPTY_NETWORK", "Leave at least one road in the design.")
        for road_id, road in self.roads.items():
            if road.authored:
                for piece in road.pieces:
                    self.validate_shape(road_id, piece.points)
        self.drop_incompatible_turns()

    def drop_incompatible_turns(self):
        classes = {piece.id: set(piece.edge.attrib["allow"].split())
                   for road in self.roads.values() for piece in road.pieces}
        owners = {piece.id: key for key, road in self.roads.items() for piece in road.pieces}
        disabled = set()
        for link in self.links[:]:
            source, target = link.attrib["from"], link.attrib["to"]
            if classes[source].isdisjoint(classes[target]):
                self.links.remove(link)
                disabled.add((owners[source], owners[target]))
        for source, target in sorted(disabled):
            self.diagnostics.append(issue(
                self.design, "TURN_CLASSES_CHANGED", f"The turn into {target} now has no permitted vehicle classes.",
                road_id=source, severity="warning",
            ))

    def trees(self):
        nodes, edges, turns = [ET.Element(tag) for tag in ("nodes", "edges", "connections")]
        used = set()
        for road in self.roads.values():
            for piece in road.pieces:
                edges.append(piece.edge)
                used.update((piece.edge.attrib["from"], piece.edge.attrib["to"]))
        nodes.extend(node for key, node in self.nodes.items() if key in used)
        turns.extend(self.links)
        with_turns = {link.attrib["from"] for link in self.links}
        starts = {edge.attrib["from"] for edge in edges}
        # Suppress SUMO-generated movements where all explicit turns were
        # removed or a newly drawn road was left unattached.
        for edge in edges:
            if edge.get("to") in starts and edge.attrib["id"] not in with_turns:
                ET.SubElement(turns, "connection", {"from": edge.attrib["id"]})
        return nodes, edges, turns

    def portal_edges(self):
        return {
            key: self.roads[key].pieces[0 if kind == "entry" else -1].id if key in self.roads else None
            for key, kind in self.portals.items()
        }
