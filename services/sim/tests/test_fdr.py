"""FDR Drive assets on the real engine. Skipped until its manifest exists."""
import subprocess
from contextlib import closing
from datetime import datetime
from os import getpid
from time import monotonic

import pytest
import sumolib
from fastapi.testclient import TestClient

from app import demand
from app.contracts import SimulationCommand, SimulationSnapshot
from app.engine import Engine
from app.main import ROADS, create_app
from app.scenarios import load_scenarios

KEY = "fdr_lower_manhattan"
TARGET_LANE = "nb_f_0"  # Single-lane FDR mainline beneath the Brooklyn Bridge
ORIGIN = {"origin": "http://localhost:5173"}

pytestmark = pytest.mark.skipif(not (ROADS / KEY / "scenario.json").is_file(),
                                reason="FDR road network not built")


@pytest.fixture(autouse=True)
def traffic(monkeypatch):
    monkeypatch.setenv("ALLOWED_ORIGINS", ORIGIN["origin"])
    monkeypatch.setenv("INTERSTATE_DEMAND", "traffic")


@pytest.fixture
def fdr(traffic):
    return load_scenarios(ROADS)[KEY]


def sumo_children():
    out = subprocess.run(["pgrep", "-P", str(getpid()), "sumo"], capture_output=True, text=True)
    return out.stdout.split()


def test_trucks_are_forbidden_in_scene_and_network(fdr):
    assert all("truck" not in lane.allowedClasses for lane in fdr.scene.lanes)
    net = sumolib.net.readNet(str(fdr.network), withInternal=True)
    assert not any(lane.allows("truck") for edge in net.getEdges(withInternal=True) for lane in edge.getLanes())
    start = datetime(2026, 12, 14, 8, tzinfo=demand.NY)
    for provider in ("traffic", "synthetic"):
        with pytest.MonkeyPatch.context() as env:
            env.setenv("INTERSTATE_DEMAND", provider)
            trips = demand.freeze(fdr.scene, start, 600, 42, fdr.profile)
        assert trips and "truck" not in {t.vehicleClass for t in trips}


def test_every_entry_sends_traffic_to_every_exit_used(fdr):
    start = datetime(2026, 12, 14, tzinfo=demand.NY)
    trips = demand.freeze(fdr.scene, start, 86400, 42, fdr.profile)
    portals = {kind: {p.id for p in fdr.scene.portals if p.kind == kind} for kind in ("entry", "exit")}
    assert {t.fromPortalId for t in trips} == portals["entry"]
    assert {t.toPortalId for t in trips} == portals["exit"]


def test_blocked_lane_queues_and_recovers(fdr):
    start = datetime(2026, 12, 14, 8, tzinfo=demand.NY)
    releases = demand.freeze(fdr.scene, start, 1800, 42, fdr.profile)
    lanes = {lane.id: lane for lane in fdr.scene.lanes}

    def run(target):
        with closing(Engine(fdr.scene, fdr.network, releases, start, 42, "s")) as sim:
            def command(kind, **payload):
                sim.apply(SimulationCommand(commandId=kind, scenarioId="s", type=kind,
                                            payload=payload, issuedAt=start.isoformat()))

            def advance(n):
                sim.step(n)
                frame = sim.snapshot(60, False)
                assert all(v.vehicleClass in lanes[v.laneId].allowedClasses for v in frame.vehicles)
                return frame

            frames = [advance(480)]
            if target:
                command("TRUCK_ROLLOVER", laneId=target, durationSec=7200)
            frames.append(advance(300))
            if target:
                command("CLEAR")
            return [*frames, advance(600)]

    initial, baseline, _ = run(None)
    target = TARGET_LANE or max(
        (s for s in initial.laneState if not s.laneId.startswith(":") and lanes[s.laneId].lengthM > 250),
        key=lambda s: s.densityVehPerKm).laneId
    repeat, blocked, recovered = run(target)

    def lane(frame):
        return next(s for s in frame.laneState if s.laneId == target)

    assert initial == repeat
    assert lane(blocked).closed and not lane(baseline).closed
    assert lane(blocked).queued > lane(baseline).queued + 5, target
    assert lane(recovered).queued < lane(blocked).queued
    assert not lane(recovered).closed and not recovered.events
    assert blocked.metrics.completedTrips < baseline.metrics.completedTrips


def test_live_pairs_alternate_between_roads_without_leaks(monkeypatch):
    monkeypatch.setattr(demand, "DEFAULT_DURATION_SEC", 600)
    with TestClient(create_app()) as client:
        assert [s["id"] for s in client.get("/api/scenes").json()][:2] == ["turnpike14", KEY]
        for scene_id in (KEY, "turnpike14", KEY):
            response = client.post("/api/sessions", json=dict(
                sceneId=scene_id, startTimeISO="2026-12-14T08:00:00-05:00", speedTarget=60, seed=12, compare=True))
            assert response.status_code == 201, response.text
            info = response.json()
            assert len(sumo_children()) == 2
            lanes = {lane["id"] for lane in client.get(f"/api/scenes/{scene_id}").json()["lanes"]}
            for key in (info["scenarioId"], info["baselineId"]):
                with client.websocket_connect(f"/ws/sessions/{key}", headers=ORIGIN) as socket:
                    until = monotonic() + 10
                    while monotonic() < until:
                        frame = SimulationSnapshot.model_validate(socket.receive_json())
                        if frame.vehicles:
                            break
                    assert frame.vehicles and {v.laneId for v in frame.vehicles} <= lanes
            assert client.delete(f"/api/sessions/{info['scenarioId']}").status_code == 204
            assert client.app.state.sessions.used == 0
            assert not sumo_children()
