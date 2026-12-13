"""Exercise two real independent SUMO processes through the HTTP and WS surface."""

from time import monotonic

from fastapi.testclient import TestClient

from app import demand
from app.contracts import RoadScene, SimulationSnapshot
from app.main import create_app
from test_advance import wait_for
from test_api import command, start


def test_real_paired_session(monkeypatch):
    origin = {"origin": "http://localhost:5173"}
    monkeypatch.setenv("ALLOWED_ORIGINS", origin["origin"])
    monkeypatch.setenv("INTERSTATE_DEMAND", "synthetic")
    monkeypatch.setattr(demand, "DEFAULT_DURATION_SEC", 600)
    request = dict(sceneId="turnpike14", startTimeISO="2026-12-14T08:00:00-05:00",
                   speedTarget=60, seed=12, compare=True)
    with TestClient(create_app()) as client:
        scene = RoadScene.model_validate(client.get("/api/scenes/turnpike14").json())
        result = client.post("/api/sessions", json=request)
        assert result.status_code == 201, result.text
        scenario = result.json()
        key, control = scenario["scenarioId"], scenario["baselineId"]
        path = f"/api/sessions/{key}"

        def apply(uid, kind, **payload):
            cmd = dict(commandId=uid, scenarioId=key, issuedAt=request["startTimeISO"],
                       type=kind, payload=payload)
            response = client.post(path + "/command", json=cmd)
            assert response.status_code == 200, response.text
            return response.json()["appliedAtSimSec"]

        with client.websocket_connect(f"/ws/sessions/{key}", headers=origin) as socket:
            until = monotonic() + 8
            while monotonic() < until:
                frame = SimulationSnapshot.model_validate(socket.receive_json())
                if frame.vehicles:
                    break
            assert frame.vehicles
        at = apply("pause", "SET_SPEED", speedTarget=0)
        lanes = {lane.id: lane for lane in scene.lanes}
        target = next(i for i, lane in lanes.items() if not i.startswith(":")
                      and "truck" in lane.allowedClasses and lane.lengthM > 200)
        assert apply("closure", "TRUCK_ROLLOVER", laneId=target, durationSec=120) == at

        def latest(sid):
            with client.websocket_connect(f"/ws/sessions/{sid}", headers=origin) as socket:
                return SimulationSnapshot.model_validate(socket.receive_json())

        edited, baseline = latest(key), latest(control)
        assert edited.simSec == baseline.simSec == at
        assert edited.events[0].affectedLaneIds == [target] and not baseline.events
        assert edited.vehicles == baseline.vehicles
        assert edited.metrics == baseline.metrics
        assert apply("clear", "CLEAR") == at
        assert not latest(key).events
        assert client.delete(path).status_code == 204
        assert client.app.state.sessions.used == 0


def test_lane_traffic_reports_current_sumo_vehicles_and_next_lanes(monkeypatch, tmp_path):
    monkeypatch.setenv("INTERSTATE_BUNDLE_CACHE", str(tmp_path / "bundles"))
    monkeypatch.setenv("INTERSTATE_DEMAND", "traffic")
    with TestClient(create_app()) as client:
        info = start(client, testId="exit14-northbound-shortcut", speedTarget=0)
        key = info["scenarioId"]
        path = f"/api/sessions/{key}/lane-traffic"
        lane = "plaza_wb_2"
        assert client.get(path, params={"laneId": "missing"}).status_code == 404
        empty = client.get(path, params={"laneId": lane}).json()
        assert empty["vehicles"] == 0 and not empty["destinations"] and not empty["nextLanes"]

        assert command(client, key, "ADVANCE_TO", {"simSec": 1020}).status_code == 200
        frame = wait_for(client, key, 1020).frames[key]
        response = client.get(path, params={"laneId": lane})
        assert response.status_code == 200, response.text
        reading = response.json()
        assert reading["laneId"] == lane
        assert (reading["simSec"], reading["simTimeISO"]) == (frame.simSec, frame.simTimeISO)
        assert reading["vehicles"] == sum(vehicle.laneId == lane for vehicle in frame.vehicles) > 0
        assert sum(row["vehicles"] for row in reading["destinations"]) == reading["vehicles"]
        assert 0 < sum(row["vehicles"] for row in reading["nextLanes"]) <= reading["vehicles"]
        assert {row["laneId"] for row in reading["nextLanes"]} <= {state.laneId for state in frame.laneState}
