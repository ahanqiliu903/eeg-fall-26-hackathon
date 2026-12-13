"""Exercise the transport independently of TraCI performance."""

import json
from datetime import UTC, timedelta
from pathlib import Path
from time import monotonic, sleep

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app import sessions
from app.contracts import SimulationSnapshot
from app.main import create_app

FIXTURES = Path(__file__).resolve().parents[3] / "packages/contracts/fixtures"
SAMPLE = json.loads((FIXTURES / "frames.json").read_text())[0]
START = dict(sceneId="turnpike14", startTimeISO="2026-12-12T00:00:00-05:00", seed=42, speedTarget=0)
ORIGIN = {"origin": "http://localhost:5173"}


class ClockEngine:
    def __init__(self, scene, network, releases, start, seed, scenario, *options):
        self.start, self.scenario, self.releases = start, scenario, releases
        self.closed = False
        self.sim_sec = 0
        self.actions = []

    def step(self, seconds):
        self.sim_sec += seconds

    def close(self):
        self.closed = True

    def apply(self, command):
        if getattr(command.payload, "laneId", "") == "invalid":
            raise ValueError("secret details")
        self.actions.append(command)

    def snapshot(self, speed, behind):
        now = self.start.astimezone(UTC) + timedelta(seconds=self.sim_sec)
        return SimulationSnapshot.model_validate(dict(
            SAMPLE, scenarioId=self.scenario, simSec=self.sim_sec, speedTarget=speed,
            catchingUp=behind, simTimeISO=now.astimezone(self.start.tzinfo).isoformat(),
        ))


def write_scenario(folder, key, **changes):
    """A complete scenario folder around the shared fixture scene."""
    folder.mkdir(parents=True, exist_ok=True)
    scene = json.loads((FIXTURES / "scene.json").read_text())
    (folder / "road_scene.json").write_text(json.dumps({**scene, "version": key + "-v1"}))
    (folder / "net.xml").write_text("<net/>")
    (folder / "sources.json").write_text("{}")
    (folder / "scenario.json").write_text(json.dumps(dict(
        id=key, displayName=key + " road", region="Test", roadScene="road_scene.json", network="net.xml",
        demandProfileId=key, provenance="sources.json") | changes))
    return folder


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("ALLOWED_ORIGINS", ORIGIN["origin"])
    monkeypatch.setattr(sessions, "Engine", ClockEngine)
    monkeypatch.setattr(sessions.demand, "freeze", lambda *args: ())
    monkeypatch.setattr(sessions.demand, "quality", lambda *args: "synthetic")
    with TestClient(create_app(write_scenario(tmp_path / "roads", "turnpike14"))) as browser:
        yield browser
    assert not browser.app.state.sessions.by_id


def start(client, **data):
    r = client.post("/api/sessions", json={**START, **data})
    assert r.status_code == 201
    return r.json()


def command(client, key, kind, payload, uid="cmd"):
    return client.post(f"/api/sessions/{key}/command", json={
        "commandId": uid, "scenarioId": key, "issuedAt": START["startTimeISO"],
        "type": kind, "payload": payload,
    })


def test_scene_access_and_body_limits(client):
    assert client.get("/health").json()["status"] == "ok"
    r = client.get("/api/scenes", headers=ORIGIN)
    assert r.headers["access-control-allow-origin"] == ORIGIN["origin"]
    assert r.json()[0]["version"] == client.get("/api/scenes/turnpike14").json()["version"]
    assert r.json()[0]["quality"] == "synthetic"
    assert client.get("/api/scenes/other").status_code == 404
    assert client.post("/api/sessions", json=START, headers={"origin":"https://other.invalid"}).status_code == 403
    assert client.post("/api/sessions", json={"extra": "x"*8192}).status_code == 413
    r = client.post("/api/sessions", json={**START, "seed": "do-not-echo"})
    assert r.status_code == 422 and "do-not-echo" not in r.text
    assert client.get("/api/sessions/unknown/metrics").status_code == 404


def test_reconnect_heartbeat_and_explicit_cleanup(client):
    sid = start(client)["scenarioId"]
    endpoint = f"/ws/sessions/{sid}"
    for headers in ({}, {"origin":"https://wrong.invalid"}):
        with pytest.raises(WebSocketDisconnect), client.websocket_connect(endpoint, headers=headers):
            pass
    with client.websocket_connect(endpoint, headers=ORIGIN) as socket:
        frame = socket.receive_json()
        assert frame == socket.receive_json()
    with client.websocket_connect(endpoint, headers=ORIGIN) as socket:
        assert frame == socket.receive_json()
    assert frame["metrics"] == client.get(f"/api/sessions/{sid}/metrics").json()
    engine = client.app.state.sessions.get(sid).engines[sid]
    assert client.delete(f"/api/sessions/{sid}").status_code == 204
    assert engine.closed
    assert client.get(f"/api/sessions/{sid}/metrics").status_code == 404


def test_inactivity_expires_abandoned_session(client, monkeypatch):
    monkeypatch.setattr(sessions, "RECONNECT_SEC", .05)
    sid = start(client)["scenarioId"]
    until = monotonic() + 2
    while client.app.state.sessions.used and monotonic() < until:
        sleep(.02)
    assert not client.app.state.sessions.used
    assert client.get(f"/api/sessions/{sid}/metrics").status_code == 404


def test_paired_clock_and_idempotent_interventions(client):
    info = start(client, compare=True, startTimeISO="2026-03-08T01:59:59-05:00")
    sid, baseline = info["scenarioId"], info["baselineId"]
    assert len(info["odScheduleHash"]) == 64
    session = client.app.state.sessions.get(sid)
    engine, control = session.engines.values()
    assert engine.releases is control.releases
    assert command(client, sid, "SET_SPEED", {"speedTarget":60}).status_code == 200
    with client.websocket_connect(f"/ws/sessions/{sid}", headers=ORIGIN) as socket:
        socket.receive_json()
        frame = socket.receive_json()
        assert frame["simSec"] >= 1 and frame["simTimeISO"].endswith("-04:00")
    pause = command(client, sid, "SET_SPEED", {"speedTarget":0}, "pause")
    assert pause.status_code == 200
    assert engine.sim_sec == control.sim_sec == pause.json()["appliedAtSimSec"]
    with client.websocket_connect(f"/ws/sessions/{baseline}", headers=ORIGIN) as socket:
        assert socket.receive_json()["simSec"] == engine.sim_sec
    payload = {"laneId":"demo_0", "durationSec":120}
    for _ in range(2):
        assert command(client, sid, "TRUCK_ROLLOVER", payload, "roll").status_code == 200
    assert command(client, sid, "FALLEN_TREE", payload, "roll").status_code == 409
    assert command(client, baseline, "LANE_CLOSURE", payload).status_code == 409
    invalid = command(client, sid, "LANE_CLOSURE", {**payload, "laneId":"invalid"}, "bad")
    assert invalid.status_code == 422 and "secret" not in invalid.text
    assert len(engine.actions) == 1 and not control.actions
    assert client.delete(f"/api/sessions/{sid}").status_code == 204
    assert engine.closed and control.closed


def test_no_capacity_leak_on_partial_startup_failure(client, monkeypatch):
    started = []

    def fail_second(*args):
        if started:
            raise RuntimeError("private path")
        started.append(ClockEngine(*args))
        return started[0]

    monkeypatch.setattr(sessions, "Engine", fail_second)
    response = client.post("/api/sessions", json={**START, "compare":True})
    assert response.status_code == 503 and "private path" not in response.text
    assert started[0].closed
    assert client.app.state.sessions.used == 0


def test_process_and_command_limits(client, monkeypatch):
    monkeypatch.setattr(sessions, "MAX_ENGINES", 1)
    sid = start(client)["scenarioId"]
    assert client.post("/api/sessions", json=START).status_code == 503
    for i in range(20):
        assert command(client, sid, "CLEAR", {}, str(i)).status_code == 200
    assert command(client, sid, "CLEAR", {}, "extra").status_code == 429


def test_arbitrary_slider_rate_applies_to_both_universes(client):
    info = start(client, compare=True)
    key = info['scenarioId']
    response = command(client, key, 'SET_SPEED', {'speedTarget': 37}, 'slider')
    assert response.status_code == 200
    pair = client.app.state.sessions.get(key)
    assert pair.speed == 37
    assert all(frame.speedTarget == 37 for frame in pair.frames.values())
    assert command(client, key, 'SET_SPEED', {'speedTarget': 121}, 'invalid-speed').status_code == 422
    assert pair.speed == 37


def test_traffic_information_is_read_only_and_frozen_with_session(client, monkeypatch):
    road = '/api/scenes/turnpike14/traffic-info'
    initial = client.get(road)
    assert initial.status_code == 200
    assert len(initial.json()['weekdayHourlyVehPerHour']) == 24
    key = start(client)['scenarioId']
    endpoint = f'/api/sessions/{key}/traffic-info'
    before = client.get(endpoint).json()
    monkeypatch.setattr(sessions.demand, 'WEEKDAY', (999,) * 24)
    assert client.get(road).json()['weekdayHourlyVehPerHour'] != before['weekdayHourlyVehPerHour']
    assert client.get(endpoint).json() == before
    assert client.post(endpoint, json={}).status_code == 405
    assert client.get('/api/scenes/unknown/traffic-info').status_code == 404
    assert client.get('/api/sessions/unknown/traffic-info').status_code == 404
    assert client.delete(f'/api/sessions/{key}').status_code == 204
    assert client.get(endpoint).status_code == 404
