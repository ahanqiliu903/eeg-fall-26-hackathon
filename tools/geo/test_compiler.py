"""Exercise real NETCONVERT builds and the scene used by the traffic engine."""

from copy import deepcopy
import json
from math import dist
from pathlib import Path
from time import perf_counter

import pytest
import sumolib

from app.compiler import CompileError, compile_design
from app.compiler.geometry import at
from app.contracts import CompiledBundleReference, RoadScene

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "packages/contracts/fixtures"
ROADS = ROOT / "data/roads"


def design(name="design-unchanged", **changes):
    return json.loads((FIXTURES / f"{name}.json").read_text()) | changes


def read_bundle(folder):
    return (
        CompiledBundleReference.model_validate_json((folder / "report.json").read_bytes()),
        RoadScene.model_validate_json((folder / "scene.json").read_bytes()),
        sumolib.net.readNet(str(folder / "network.net.xml"), withInternal=True),
    )


@pytest.mark.parametrize(("scene", "network"), [
    (ROADS / "road_scene.json", ROADS / "turnpike14.net.xml"),
    (ROADS / "fdr_lower_manhattan/road_scene.json", ROADS / "fdr_lower_manhattan/fdr.net.xml"),
])
def test_unchanged_build_keeps_base_files_and_cache(tmp_path, scene, network):
    scene_bytes, network_bytes = scene.read_bytes(), network.read_bytes()
    base = RoadScene.model_validate_json(scene_bytes)
    manifest = json.loads((scene.parent / "scenario.json").read_text())
    revision = design(baseSceneId=manifest["id"], baseSceneVersion=base.version)
    folder = compile_design(revision, cache_dir=tmp_path)
    assert (folder / "network.net.xml").read_bytes() == network_bytes == network.read_bytes()
    assert (folder / "scene.json").read_bytes() == scene_bytes == scene.read_bytes()
    mtime = (folder / "report.json").stat().st_mtime_ns
    assert compile_design(revision, cache_dir=tmp_path) == folder
    assert (folder / "report.json").stat().st_mtime_ns == mtime
    mapping = json.loads((folder / "mapping.json").read_text())
    assert "OpenStreetMap" in mapping["attribution"]
    assert mapping["provenance"]


def test_midroad_ramp_compiles_matching_geometry_and_lane_turns(tmp_path):
    draft = design("design-ramp")
    begin = perf_counter()
    folder = compile_design(draft, cache_dir=tmp_path)
    print(f"Cold Exit 14 ramp compilation {perf_counter() - begin:.3f}s")
    report, scene, net = read_bundle(folder)
    expected_lanes = {lane.getID(): lane for edge in net.getEdges(withInternal=True) for lane in edge.getLanes()}
    assert report.bundleId == folder.name
    assert report.revisionId == draft["revisionId"]
    assert report.sceneVersion == scene.version
    assert set(expected_lanes) == {lane.id for lane in scene.lanes}
    for lane in scene.lanes:
        actual = expected_lanes[lane.id]
        assert lane.centerline == [list(point) for point in actual.getShape3D()]
        assert set(lane.nextLaneIds) == {
            link.getViaLaneID() or link.getToLane().getID() for link in actual.getOutgoing()
        }
        assert set(lane.allowedClasses) == {cls for cls in ("passenger", "truck", "bus") if actual.allows(cls)}

    ramp = net.getEdge(draft["edits"][0]["roadId"])
    origin = net.getEdge(report.splitLineage["n_e"][0])
    upstream, exit_id = report.splitLineage["hce_eb_out"]
    exit_edge = net.getEdge(exit_id)
    assert exit_id == "hce_eb_out"
    assert report.portalMap["hce_eb_out"] == [lane.getID() for lane in exit_edge.getLanes()]
    assert len(exit_edge.getLanes()) == 3
    assert ramp in origin.getOutgoing()
    assert [link.getToLane().getIndex() for link in ramp.getOutgoing()[exit_edge]] == [0]
    # The old through turns shift to lanes 1 and 2, and do not compete for the new lane.
    assert [link.getToLane().getIndex() for link in net.getEdge(upstream).getOutgoing()[exit_edge]] == [1, 2]
    assert net.getEdge(report.splitLineage["n_e"][1]) in origin.getOutgoing()

    base = RoadScene.model_validate_json((ROADS / "road_scene.json").read_bytes())
    clicked = at(next(l.centerline for l in base.lanes if l.id == "n_e_0"), draft["edits"][1]["target"]["distanceM"])
    assert dist(clicked, ramp.getFromNode().getCoord3D()) < 2.0


def test_delete_retains_boundary_identity(tmp_path):
    folder = compile_design(design(edits=[{"type": "deleteRoad", "roadId": "hce_eb_out"}]), cache_dir=tmp_path)
    report, scene, net = read_bundle(folder)
    assert report.portalMap["hce_eb_out"] == []
    assert "hce_eb_out" not in report.roadLaneMap
    assert "hce_eb_out" not in {p.id for p in scene.portals}
    assert not net.hasEdge("hce_eb_out")


def test_change_road_and_explicit_lane_connection(tmp_path):
    edits = [
        {"type": "setRoad", "roadId": "hce_eb_out", "laneCount": 3, "wideningSide": "right",
         "speedLimitMps": 18, "allowedClasses": ["passenger"]},
        {"type": "setConnection", "from": {"roadId": "n_e", "laneIndex": 0},
         "to": {"roadId": "hce_eb_out", "laneIndex": 1}, "action": "remove"},
        {"type": "setConnection", "from": {"roadId": "n_e", "laneIndex": 0},
         "to": {"roadId": "hce_eb_out", "laneIndex": 0}, "action": "add"},
    ]
    _, _, net = read_bundle(compile_design(design(edits=edits), cache_dir=tmp_path))
    exit_road = net.getEdge("hce_eb_out")
    assert len(exit_road.getLanes()) == 3
    assert all(lane.getSpeed() == 18 and lane.allows("passenger") and not lane.allows("truck")
               for lane in exit_road.getLanes())
    assert {(turn.getFromLane().getIndex(), turn.getToLane().getIndex())
            for turn in net.getEdge("n_e").getOutgoing()[exit_road]} == {(0, 0), (1, 1)}


def test_crossing_clearance_does_not_create_a_junction(tmp_path):
    crossing = {"type": "addRoad", "roadId": "crossing", "shape": "straight", "controlPoints": [
        [800.0, -460.0, 7.0], [800.0, -260.0, 7.0],
    ], "laneCount": 1, "speedLimitMps": 15, "allowedClasses": ["passenger"]}
    with pytest.raises(CompileError) as failed:
        compile_design(design(edits=[crossing]), cache_dir=tmp_path)
    problem = failed.value.diagnostics[0]
    assert problem.code == "CROSSING_CLEARANCE"
    assert problem.roadId == "crossing" and problem.location[0] == 800
    assert list(tmp_path.iterdir()) == []

    raised = deepcopy(crossing)
    for p in raised["controlPoints"]:
        p[2] = 20.0
    _, _, net = read_bundle(compile_design(design(edits=[raised]), cache_dir=tmp_path))
    assert not net.getEdge("crossing").getOutgoing()
    assert net.getEdge("crossing") not in net.getEdge("hce_eb_out").getOutgoing()


def test_invalid_reference_and_timeout_publish_nothing(tmp_path):
    draft = design("design-invalid-reference")
    with pytest.raises(CompileError) as invalid:
        compile_design(draft, cache_dir=tmp_path)
    problem = invalid.value.diagnostics[0]
    assert (problem.code, problem.roadId, problem.revisionId) == ("UNKNOWN_ROAD", "missing-carriageway", draft["revisionId"])
    with pytest.raises(CompileError) as timed_out:
        compile_design(design(), cache_dir=tmp_path, timeout_sec=0)
    assert timed_out.value.diagnostics[0].code == "COMPILE_TIMEOUT"
    assert list(tmp_path.iterdir()) == []


def test_class_change_severs_incompatible_turn(tmp_path):
    edits = [{"type": "setRoad", "roadId": "n_e", "allowedClasses": ["truck"]}]
    report, _, net = read_bundle(compile_design(design(edits=edits), cache_dir=tmp_path))
    assert net.getEdge("n_e") not in net.getEdge("ni_e").getOutgoing()
    assert net.getEdge("n_e") in net.getEdge("no_e").getOutgoing()
    assert any(warning.code == "TURN_CLASSES_CHANGED" and warning.roadId == "ni_e"
               for warning in report.diagnostics)


def test_endpoint_attachment_keeps_original_junction_turn(tmp_path):
    draft = design("design-ramp")
    draft["edits"][0]["controlPoints"][:2] = [[269.56, -90.35, 14.0], [292.0, -127.0, 13.4]]
    draft["edits"][1]["target"] = {"kind": "endpoint", "endpoint": "end"}
    report, _, net = read_bundle(compile_design(draft, cache_dir=tmp_path))
    assert "n_e" not in report.splitLineage
    outgoing = net.getEdge("n_e").getOutgoing()
    assert net.getEdge("east-ramp") in outgoing
    assert net.getEdge(report.splitLineage["hce_eb_out"][0]) in outgoing
