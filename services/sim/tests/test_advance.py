"""Experiments end to end: bundles, tests, accelerated advance and reports over the real API."""
import json
from shutil import copytree, ignore_patterns
from time import monotonic, sleep

import pytest
from fastapi.testclient import TestClient

from app import sessions
from app.contracts import RunReport, SimulationSnapshot
from app.main import ROADS, create_app
from test_api import ORIGIN, ClockEngine, command, start, write_scenario
from test_bundles import design, severed

TEST = dict(id="short", version="1", sceneId="turnpike14", startTimeISO="2026-12-14T07:30:00-05:00", seed=42,
            warmupSec=0, measureSec=300, cutoffSec=300, routingPolicy="fastest",
            movementGroups=[dict(id="bay", movements=[dict(origin="i78_eb_express_in", destination="hce_eb_out")])],
            objectives=[dict(id="arrive", movementGroupId="bay", metric="completed", operator="gte", required=1),
                        dict(id="routes", movementGroupId="bay", metric="unreachable", operator="lte", required=0)])


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("ALLOWED_ORIGINS", ORIGIN["origin"])
    monkeypatch.setenv("INTERSTATE_BUNDLE_CACHE", str(tmp_path / "bundles"))
    roads = tmp_path / "data/roads"
    copytree(ROADS.parent, roads.parent, ignore=ignore_patterns("experiments", "source", "screenshots", "scenery.json"))
    (roads.parent / "experiments/short").mkdir(parents=True)
    (roads.parent / "experiments/short/test.json").write_text(json.dumps(TEST))
    with TestClient(create_app(roads)) as browser:
        yield browser


def compiled(client, body):
    response = client.post("/api/designs/compile", json=body)
    assert response.status_code == 200, response.text
    return response.json()


def wait_for(client, key, sim_sec):
    until = monotonic() + 60
    while monotonic() < until:
        session = client.app.state.sessions.get(key)
        if session.sim_sec >= sim_sec and session.target is None:
            return session
        sleep(.02)
    raise AssertionError("The simulation did not get there")


def latest(client, key):
    with client.websocket_connect(f"/ws/sessions/{key}", headers=ORIGIN) as socket:
        return socket.receive_json()


def test_ramp_against_the_original_over_http(client):
    assert client.get("/api/tests").json() == [TEST]
    ramp = compiled(client, design())
    scene = client.get(f"/api/bundles/{ramp['bundleId']}/scene").json()
    assert scene["version"] == ramp["sceneVersion"]

    request = dict(compare=True, testId="short", bundleId=ramp["bundleId"], seed=7)
    info = start(client, **request)
    key, control = info["scenarioId"], info["baselineId"]
    assert (info["bundleId"], info["sceneVersion"]) == (ramp["bundleId"], ramp["sceneVersion"])
    original = client.get("/api/scenes/turnpike14").json()["version"]
    assert info["referenceSceneVersion"] == original != ramp["sceneVersion"]
    assert info["referenceBundleId"] != ramp["bundleId"]

    assert command(client, key, "ADVANCE_TO", {"simSec": 301}, "far").status_code == 422
    assert command(client, key, "ADVANCE_TO", {"simSec": 120}, "go").status_code == 200
    session = wait_for(client, key, 120)
    assert {e.sim_sec for e in session.engines.values()} == {120} and not session.speed
    assert command(client, key, "ADVANCE_TO", {"simSec": 60}, "back").status_code == 422
    halfway = RunReport.model_validate(client.get(f"/api/sessions/{key}/report").json())
    assert (halfway.status, halfway.simSec, halfway.seed) == ("partial", 120, 42)
    assert {r.state for r in halfway.objectiveResults} == {"pending"}
    assert client.get(f"/api/sessions/{control}/report?final=true").status_code == 404

    assert command(client, key, "ADVANCE_TO", {"simSec": 300}, "end").status_code == 200
    wait_for(client, key, 300)
    reports = {k: RunReport.model_validate(client.get(f"/api/sessions/{k}/report").json()) for k in (key, control)}
    frames = {k: SimulationSnapshot.model_validate(latest(client, k)) for k in (key, control)}
    for k, bundle in ((key, info["bundleId"]), (control, info["referenceBundleId"])):
        report, frame = reports[k], frames[k]
        assert (report.status, report.bundle.bundleId, report.simSec) == ("complete", bundle, 300)
        assert report.movements == frame.movements and report.objectiveResults == frame.objectiveProgress
        assert {r.state for r in report.objectiveResults} <= {"met", "missed"}
        assert len(frame.vehicles) == report.totals.traveling
    one, two = reports.values()
    assert one.scheduleHash == two.scheduleHash and one.totals.requested == two.totals.requested
    lanes = {lane["id"] for lane in scene["lanes"]}
    assert {v.laneId for v in frames[key].vehicles} <= lanes

    # A retest starts before the old pair is dropped, and finds the reference result waiting.
    again = start(client, **request)
    assert client.delete(f"/api/sessions/{key}").status_code == 204
    kept = client.get(f"/api/sessions/{again['baselineId']}/report?final=true")
    assert RunReport.model_validate(kept.json()) == two
    assert client.delete(f"/api/sessions/{again['scenarioId']}").status_code == 204


def test_cut_off_destination_is_an_alert_before_anyone_drives(client):
    bundle = compiled(client, severed())["bundleId"]
    info = start(client, testId="short", bundleId=bundle)
    frame = latest(client, info["scenarioId"])
    assert frame["simSec"] == 0 and "referenceBundleId" not in info
    lost = [a for a in frame["alerts"] if a["kind"] == "unreachable"]
    assert lost and {a["movement"]["destination"] for a in lost} == {"hce_eb_out"}
    command(client, info["scenarioId"], "ADVANCE_TO", {"simSec": 300})
    wait_for(client, info["scenarioId"], 300)
    report = client.get(f"/api/sessions/{info['scenarioId']}/report").json()
    assert report["totals"]["unreachable"] > 50
    assert {r["id"]: r["state"] for r in report["objectiveResults"]} == {"arrive": "missed", "routes": "missed"}


def test_advance_sees_exactly_what_normal_playback_sees(client):
    bundle = compiled(client, design())["bundleId"]

    def history(*steps):
        info = start(client, compare=True, testId="short", bundleId=bundle)
        for i, (kind, payload, until) in enumerate(steps):
            assert command(client, info["scenarioId"], kind, payload, str(i)).status_code == 200
            session = wait_for(client, info["scenarioId"], until)
        runs = [r.observations for r in session.runs.values()]
        reports = [client.get(f"/api/sessions/{k}/report").json() for k in session.runs]
        assert client.delete(f"/api/sessions/{info['scenarioId']}").status_code == 204
        return runs, reports

    fast = history(("ADVANCE_TO", {"simSec": 300}, 300))
    slow = history(("SET_SPEED", {"speedTarget": 37}, 60), ("ADVANCE_TO", {"simSec": 101}, 101),
                   ("SET_SPEED", {"speedTarget": 60}, 300))
    assert [o.sim_sec for o in fast[0][0]] == list(range(0, 301, 5))
    assert fast == slow


def test_unknown_or_unfit_references(client):
    body = dict(sceneId="turnpike14", startTimeISO=TEST["startTimeISO"], seed=1, speedTarget=0)

    def status(**extra):
        return client.post("/api/sessions", json=body | extra).status_code

    assert status(bundleId="a" * 64) == status(testId="nope") == 404
    assert status(bundleId="../roads") == 422
    assert status(testId="short", sceneId="fdr_lower_manhattan") == 422
    bundle = compiled(client, design())["bundleId"]
    assert status(referenceBundleId=bundle) == 422
    assert status(bundleId=bundle, sceneId="fdr_lower_manhattan") == 422
    assert client.get(f"/api/bundles/{'b' * 64}/scene").status_code == 404
    assert client.get("/api/bundles/..%2Froads/scene").status_code in (404, 422)
    assert not client.app.state.sessions.used


def test_compile_errors_and_body_limits(client):
    response = client.post("/api/designs/compile", json=design("design-invalid-reference"))
    assert response.status_code == 422
    [problem] = response.json()["diagnostics"]
    assert problem["code"] == "UNKNOWN_ROAD" and problem["revisionId"] == "ramp-invalid-right-2"
    padding = {"extra": "x" * 20_000}
    assert client.post("/api/designs/compile", json=design() | padding).status_code == 422
    assert client.post("/api/sessions", json=padding).status_code == 413
    assert client.post("/api/designs/compile", json={"extra": "x" * 262_144}).status_code == 413


# The clock and capacity rules, without SUMO.

@pytest.fixture
def clocks(tmp_path, monkeypatch):
    monkeypatch.setenv("ALLOWED_ORIGINS", ORIGIN["origin"])
    monkeypatch.setattr(sessions, "Engine", ClockEngine)
    monkeypatch.setattr(sessions.demand, "freeze", lambda *args: ())
    monkeypatch.setattr(sessions.demand, "quality", lambda *args: "synthetic")
    with TestClient(create_app(write_scenario(tmp_path / "roads", "turnpike14"))) as browser:
        yield browser


def test_speed_command_ends_an_advance(clocks, monkeypatch):
    step = ClockEngine.step
    monkeypatch.setattr(ClockEngine, "step", lambda self, n: (sleep(n / 200), step(self, n)))
    info = start(clocks, compare=True)
    key = info["scenarioId"]
    assert command(clocks, key, "ADVANCE_TO", {"simSec": 80_000}, "go").status_code == 200
    sleep(.5)
    began = monotonic()
    frame = latest(clocks, key)
    assert frame["catchingUp"] and 0 < frame["simSec"] < 80_000
    stop = command(clocks, key, "SET_SPEED", {"speedTarget": 0}, "stop")
    assert stop.status_code == 200 and monotonic() - began < 1.5
    sleep(.3)
    session = clocks.app.state.sessions.get(key)
    assert {e.sim_sec for e in session.engines.values()} == {stop.json()["appliedAtSimSec"]}
    assert not latest(clocks, key)["catchingUp"]


def test_rapid_retest_always_finds_room(clocks, monkeypatch):
    registry = clocks.app.state.sessions
    key = start(clocks, compare=True)["scenarioId"]
    for _ in range(5):
        new = start(clocks, compare=True)["scenarioId"]  # the old pair is still there
        assert registry.used == 4
        assert clocks.delete(f"/api/sessions/{key}").status_code == 204
        key = new
    # An abandoned pair makes way. One that was used just now does not.
    start(clocks, compare=True)
    monkeypatch.setattr(sessions, "CAPACITY_WAIT_SEC", .2)
    body = dict(sceneId="turnpike14", startTimeISO=TEST["startTimeISO"], seed=1, speedTarget=0, compare=True)
    assert clocks.post("/api/sessions", json=body).status_code == 503
    monkeypatch.setattr(sessions, "IDLE_SEC", .1)
    sleep(.2)
    assert clocks.post("/api/sessions", json=body).status_code == 201
    assert registry.used == 4
