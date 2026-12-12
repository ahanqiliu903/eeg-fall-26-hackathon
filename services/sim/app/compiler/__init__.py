"""Compile a revision into an immutable local bundle for a fresh SUMO session."""

import errno
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory, gettempdir
from threading import BoundedSemaphore
from time import monotonic
from xml.etree import ElementTree as ET

from ..contracts import CompiledBundleReference, DesignRevision, RoadScene, validate_design_references
from ..scenarios import Manifest  # Loads the shared tools path through app.demand.
from tools.geo.build import NETCONVERT_OPTIONS, plain_network
from .errors import CompileError, issue
from .geometry import low_clearance
from .network import EditableNetwork
from .scene import export_scene, lane_classes

__all__ = ["CompileError", "bundle_cache_dir", "compile_design"]

ROADS = Path(__file__).resolve().parents[4] / "data" / "roads"
NETCONVERT_VERSION = "1.29.0"
FORMAT = "interstate-compiler-v4"
BUNDLE_FILES = ("network.net.xml", "scene.json", "mapping.json", "report.json")
_compilers = BoundedSemaphore(2)


def bundle_cache_dir() -> Path:
    return Path(os.getenv("INTERSTATE_BUNDLE_CACHE") or Path(gettempdir()) / "interstate-bundles")


def _json(value) -> bytes:
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def _load_base(design):
    for manifest_path in (ROADS / "scenario.json", *sorted(ROADS.glob("*/scenario.json"))):
        manifest = Manifest.model_validate_json(manifest_path.read_bytes())
        if manifest.id == design.baseSceneId:
            folder = manifest_path.parent
            network_data = (folder / manifest.network).read_bytes()
            scene_data = (folder / manifest.roadScene).read_bytes()
            provenance = (folder / manifest.provenance).read_bytes()
            scene = RoadScene.model_validate_json(scene_data)
            if scene.version != design.baseSceneVersion:
                raise CompileError([issue(design, "BASE_VERSION_MISMATCH",
                                          f"Use the current base scene version {scene.version}.")])
            return network_data, scene_data, provenance, scene
    raise CompileError([issue(design, "UNKNOWN_SCENE", "The base scene is unavailable.")])


def _remaining(deadline):
    remaining = deadline - monotonic()
    if remaining <= 0:
        raise TimeoutError
    return remaining


def _run_compiler(design, source, workdir, deadline):
    exe = Path(sys.executable).parent / "netconvert"
    binary = str(exe) if exe.is_file() else "netconvert"
    version = subprocess.run([binary, "--version"], capture_output=True, text=True,
                             timeout=_remaining(deadline), check=True).stdout
    if not re.search(rf"^Eclipse SUMO netconvert {re.escape(NETCONVERT_VERSION)}$", version, re.M):
        raise CompileError([issue(design, "COMPILER_VERSION", f"Use SUMO {NETCONVERT_VERSION} to compile a design.")])
    for tree in source:
        ET.ElementTree(tree).write(workdir / tree.tag, encoding="utf-8")
    result = subprocess.run([binary, "-n", "nodes", "-e", "edges", "-x", "connections",
                             *NETCONVERT_OPTIONS, "-o", "compiled.xml"],
                            cwd=workdir, capture_output=True, text=True, timeout=_remaining(deadline))
    messages = [line.strip() for line in result.stderr.splitlines() if line.strip()]
    if result.returncode:
        errors = [line for line in messages if line.startswith("Error:")]
        raise CompileError([issue(design, "NETCONVERT_ERROR", line)
                            for line in (errors or messages or ["SUMO could not compile the road design."])[:32]])
    diagnostics = [issue(design, "NETCONVERT_WARNING", line, severity="warning")
                   for line in messages[:128]]
    # ElementTree drops NETCONVERT's timestamped comment.
    return ET.parse(workdir / "compiled.xml").getroot(), diagnostics


def _validate_network(design, editor, net):
    expected = {piece.id: (key, piece) for key, road in editor.roads.items() for piece in road.pieces}
    actual = {edge.attrib["id"]: edge for edge in net.findall("edge") if not edge.attrib["id"].startswith(":")}
    if actual.keys() != expected.keys():
        difference = sorted(expected.keys() ^ actual.keys())
        road_id = expected[difference[0]][0] if difference[0] in expected else difference[0]
        raise CompileError([issue(design, "UNEXPECTED_ROAD", "SUMO changed the requested set of roads.", road_id=road_id)])
    for key, (road_id, piece) in expected.items():
        edge = actual[key]
        lanes = edge.findall("lane")
        if (len(lanes) != piece.lane_count or edge.get("from") != piece.edge.get("from") or
                edge.get("to") != piece.edge.get("to") or
                any(set(lane_classes(lane)) != set(piece.edge.attrib["allow"].split()) or
                    abs(float(lane.attrib["speed"]) - float(piece.edge.attrib["speed"])) > 0.006 for lane in lanes)):
            raise CompileError([issue(design, "UNEXPECTED_ROAD_PROPERTIES",
                                      "SUMO changed the requested road lanes, endpoints, speed or classes.", road_id=road_id)])

    def key(link):
        return tuple(link.attrib[name] for name in ("from", "fromLane", "to", "toLane"))

    expected_links = {key(link) for link in editor.links}
    actual_links = {key(link) for link in net.findall("connection") if link.get("from") in actual}
    if actual_links != expected_links:
        src, a, dst, b = sorted(actual_links ^ expected_links)[0]
        raise CompileError([issue(design, "UNEXPECTED_CONNECTION", f"SUMO changed the turn {src}:{a} → {dst}:{b}.",
                                  road_id=expected[src][0])])


def _build(design, base, source, cache, bundle_id, deadline):
    network_data, scene_data, provenance, scene = base
    with TemporaryDirectory(prefix=".build-", dir=cache) as temporary:
        working = Path(temporary)
        bundle = working / "bundle"
        bundle.mkdir()
        if source:
            editor = EditableNetwork(design, scene, *source)
            editor.apply()
            net, diagnostics = _run_compiler(design, editor.trees(), working, deadline)
            _validate_network(design, editor, net)
            diagnostics = [*editor.diagnostics, *diagnostics][:512]
            if design.edits:
                network_data = ET.tostring(net, encoding="utf-8", xml_declaration=True)
                logical_roads = {piece.id: key for key, road in editor.roads.items() for piece in road.pieces}
                labels = {edge: editor.roads[key].title for edge, key in logical_roads.items()}
                try:
                    scene, portal_map = export_scene(net, scene, f"build-{bundle_id[:24]}", labels, editor.portal_edges())
                except ValueError as exc:
                    raise CompileError([issue(design, "INVALID_COMPILED_SCENE",
                                              "The compiled scene must retain usable lanes and at least two mapped portals.")]) from exc
                conflict = low_clearance(scene.lanes, editor.changed_geometry, lambda: _remaining(deadline))
                if conflict:
                    edge, other_lane, location, separation = conflict
                    raise CompileError([issue(
                        design, "CROSSING_CLEARANCE",
                        f"Crossing with {other_lane} has {separation:.1f} m clearance. Raise or move one road to leave 5 m.",
                        road_id=logical_roads[edge], location=location,
                    )])
                scene_data = _json(scene.model_dump(mode="json"))
                road_lane_map = lane_mapping(scene, editor)
                split_lineage = {key: [piece.id for piece in road.pieces]
                                 for key, road in editor.roads.items() if len(road.pieces) > 1}
            else:
                if ET.tostring(net) != ET.tostring(ET.fromstring(network_data)):
                    raise CompileError([issue(design, "BASE_ROUND_TRIP_MISMATCH",
                                              "Rebuilding from source changed the pinned base network.")])
                portal_map, road_lane_map, split_lineage = unchanged_mapping(scene)
        else:
            portal_map, road_lane_map, split_lineage = unchanged_mapping(scene)
            diagnostics = []

        report = CompiledBundleReference(
            bundleId=bundle_id, designId=design.designId, revisionId=design.revisionId, sceneVersion=scene.version,
            portalMap=portal_map, roadLaneMap=road_lane_map, splitLineage=split_lineage,
            compilerVersion=NETCONVERT_VERSION, compilerOptions=list(NETCONVERT_OPTIONS) if source else [],
            diagnostics=diagnostics,
        ).model_dump(mode="json")
        mapping = {key: report[key] for key in ("portalMap", "roadLaneMap", "splitLineage")}
        mapping.update(compilerFormat=FORMAT, attribution="© OpenStreetMap contributors", license="https://opendatacommons.org/licenses/odbl/1-0/",
                       provenance=json.loads(provenance))
        for name, data in zip(BUNDLE_FILES, (network_data, scene_data, _json(mapping), _json(report))):
            (bundle / name).write_bytes(data)
        _remaining(deadline)
        destination = cache / bundle_id
        try:
            bundle.rename(destination)
        except OSError as exc:
            # Another process may have published the same complete bundle.
            if exc.errno not in (errno.ENOTEMPTY, errno.EEXIST) or not _complete(destination):
                raise
        return destination


def lane_mapping(scene, editor):
    edge_lanes = {segment.id: segment.laneIds for segment in scene.roadSegments}
    return {key: [lane for piece in road.pieces for lane in edge_lanes[piece.id]]
            for key, road in editor.roads.items()}


def unchanged_mapping(scene):
    return ({p.id: p.laneIds for p in scene.portals},
            {segment.id: segment.laneIds for segment in scene.roadSegments if not segment.id.startswith(":")},
            {})


def _complete(folder):
    return all((folder / name).is_file() for name in BUNDLE_FILES)


def compile_design(design: DesignRevision | dict, *, cache_dir: Path | None = None,
                   timeout_sec: float = 10) -> Path:
    """Return the verified content-addressed bundle folder or raise CompileError."""
    design = DesignRevision.model_validate(design)
    deadline = monotonic() + timeout_sec
    try:
        base = _load_base(design)
        roads = [segment.id for segment in base[-1].roadSegments if not segment.id.startswith(":")]
        errors = validate_design_references(design, roads)
        if errors:
            raise CompileError(errors)
        is_exit14 = design.baseSceneId == "turnpike14"
        if not is_exit14 and design.edits:
            raise CompileError([issue(design, "READ_ONLY_SCENE", "Construction is available on Exit 14.")])
        source = plain_network() if is_exit14 else None
        digest = hashlib.sha256()
        inputs = [FORMAT.encode(), NETCONVERT_VERSION.encode(), _json(NETCONVERT_OPTIONS),
                  _json(design.model_dump(mode="json")), *base[:3]]
        if source:
            inputs.extend(ET.tostring(tree) for tree in source)
        for data in inputs:
            digest.update(len(data).to_bytes(8, "big"))
            digest.update(data)
        bundle_id = digest.hexdigest()
        cache = Path(cache_dir) if cache_dir is not None else bundle_cache_dir()
        cache.mkdir(mode=0o700, parents=True, exist_ok=True)
        destination = cache / bundle_id
        if _complete(destination):
            return destination
        if not _compilers.acquire(timeout=_remaining(deadline)):
            raise TimeoutError
        try:
            if _complete(destination):
                return destination
            return _build(design, base, source, cache, bundle_id, deadline)
        finally:
            _compilers.release()
    except (TimeoutError, subprocess.TimeoutExpired) as exc:
        raise CompileError([issue(design, "COMPILE_TIMEOUT", "The road design exceeded the compile time limit.")]) from exc
    except (OSError, subprocess.CalledProcessError) as exc:
        raise CompileError([issue(design, "COMPILER_UNAVAILABLE", "The compiler or bundle cache is unavailable.")]) from exc
