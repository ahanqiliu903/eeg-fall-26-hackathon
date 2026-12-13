"""Fifth Avenue's two layouts on the real engine, alone and as a pair behind the API."""
from collections import Counter
from contextlib import ExitStack, closing
import json
from math import pi
from shutil import copytree, ignore_patterns
from time import monotonic, sleep
from xml.etree import ElementTree as ET

import pytest
from fastapi.testclient import TestClient

from app import demand
from app.contracts import SimulationCommand, SimulationSnapshot, TrafficProfileInfo
from app.main import ROADS, create_app
from app.scenarios import load_scenarios
from app.street import MEASURED_SEC, StreetEngine, load_trips
from test_api import ORIGIN, command, start
from tools.fifth import signals
from tools.fifth.export import PUBLIC
from tools.fifth.network import OUT

KEY = "fifth_avenue"
LAYOUTS = ("existing", "proposal")
WHEN = "2026-10-20T16:45:00-04:00"
NEW_FIELDS = {"walkers", "cyclists", "signals", "modes"}
LANE, SHARED = "A51_1", "A51_2"  # A bus lane, and one that cars use on both streets


@pytest.fixture(scope="module")
def street():
    return load_scenarios(ROADS)[KEY]


@pytest.fixture(scope="module")
def demanded():
    return load_trips()


@pytest.fixture
def launch(street, demanded):
    with ExitStack() as stack:
        def go(layout, seed=42):
            bundle = street.layouts[layout]
            return stack.enter_context(closing(StreetEngine(
                bundle.scene, bundle.network, demanded[0], demanded[1], seed, "s", layout)))
        yield go


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("ALLOWED_ORIGINS", ORIGIN["origin"])
    with TestClient(create_app()) as browser:
        browser.app.state.sessions.starts.limit = 100
        yield browser
    assert not browser.app.state.sessions.used


def order(kind, key="event", **payload):
    return SimulationCommand(commandId=key, scenarioId="s", issuedAt=WHEN, type=kind, payload=payload)


def open_street(client, **data):
    return start(client, **{"sceneId": KEY, "startTimeISO": WHEN, **data})


def advance(client, key, sim_sec, uid):
    assert command(client, key, "ADVANCE_TO", {"simSec": sim_sec}, uid).status_code == 200
    until = monotonic() + 60
    session = client.app.state.sessions.get(key)
    while (session.sim_sec < sim_sec or session.target is not None) and monotonic() < until:
        sleep(.01)
    assert session.sim_sec == sim_sec
    return session


def lane(frame, key):
    return next(s for s in frame.laneState if s.laneId == key)


def test_scenes_match_their_networks_and_heads(street, launch):
    assert [b.layout for b in street.layouts.values()] == list(LAYOUTS)
    assert street.scene.version != street.proposal.scene.version
    for layout, bundle in street.layouts.items():
        heads = {s.id for s in bundle.scene.scenery if s.kind.startswith("signal:")}
        assert {s.id for s in launch(layout).snapshot(0, False).signals} == heads


@pytest.mark.parametrize("layout", LAYOUTS)
def test_layout_steps_and_shows_everyone(street, demanded, launch, layout):
    engine = launch(layout)
    lanes = {l.id: l for l in street.layouts[layout].scene.lanes}
    modes = {t["id"]: t["mode"] for t in demanded[0]}
    net = ET.parse(OUT / f"{layout}.net.xml")
    links = {n: signals.program(net, n) for n in signals.PILOT}
    first = engine.snapshot(0, False)
    assert first.walkers == first.cyclists == first.vehicles == []
    assert {m.mode for m in first.modes} == {"walk", "bike", "bus", "car"}
    assert all(m.requested == m.arrived == m.waitingToEnter == 0 and m.meanTripSec is None for m in first.modes)
    engine.step(MEASURED_SEC)
    assert all(m.requested == m.arrived == 0 for m in engine.snapshot(0, False).modes)
    seen = set()
    for _ in range(12):
        engine.step(31)
        frame = engine.snapshot(60, False)
        text = frame.model_dump_json()
        assert SimulationSnapshot.model_validate_json(text) == frame
        assert len(frame.walkers) > 100
        for vehicle in frame.vehicles:
            mode = modes[vehicle.id]
            assert vehicle.vehicleClass == {"car": "passenger", "bus": "bus"}[mode]
            assert vehicle.vehicleClass in lanes[vehicle.laneId].allowedClasses
            assert vehicle.lengthM == {"car": 4.6, "bus": 12.2}[mode]
        assert all(modes[c.id] == "bike" for c in frame.cyclists)
        assert all(modes[w[0]] == "walk" for w in frame.walkers)
        for key, x, y, yaw in frame.walkers:
            assert max(abs(x), abs(y)) < 220 and -2 * pi < yaw < 2 * pi
            assert (round(x, 2), round(y, 2), round(yaw, 2)) == (x, y, yaw)
        seen |= {modes[v.id] for v in frame.vehicles} | ({"bike"} if frame.cyclists else set())
        # The reading belongs to the beginning of SUMO's last half second.
        now = engine.sim_sec - .5
        states = {s.id: s.state for s in frame.signals}
        for head, (name, link) in engine._heads.items():
            assert states[head] == links[name][int(now - signals.offset(name)) % signals.CYCLE][link]
        waiting = sum(m.waitingToEnter for m in frame.modes if m.mode in ("car", "bus"))
        assert frame.metrics.backlog >= waiting
    assert seen == {"car", "bus", "bike"}
    for mode in frame.modes:
        asked = [t for t in demanded[0] if t["mode"] == mode.mode and MEASURED_SEC <= t["departSec"] < engine.sim_sec]
        assert mode.requested == len(asked) >= mode.arrived + mode.waitingToEnter
        assert (mode.meanTripSec is None) == (not mode.arrived)
        assert mode.meanCrossingWaitSec is None or mode.mode == "walk"


def test_incidents_block_and_clear(launch):
    engine = launch("existing")
    engine.step(1200)
    for i, kind in enumerate(("LANE_CLOSURE", "TRUCK_ROLLOVER", "FALLEN_TREE")):
        engine.apply(order(kind, kind, laneId=f"A51_{i + 1}", durationSec=900))  # A51_1 takes buses only
    with pytest.raises(ValueError):
        engine.apply(order("LANE_CLOSURE", "again", laneId=LANE, durationSec=10))
    for lane_id in ("S51o_2", "W51w_0", ":50_2_0", "A50_5"):
        with pytest.raises(ValueError):
            engine.apply(order("LANE_CLOSURE", "bad", laneId=lane_id, durationSec=10))
    engine.step(700)  # Longer than simulate.py waits before it moves a stuck vehicle.
    frame = engine.snapshot(60, False)
    assert {s.laneId for s in frame.laneState if s.closed} == {LANE, SHARED, "A51_3"} == set(engine._stopped)
    assert not any(v.id.startswith("barrier") for v in frame.vehicles)
    engine.apply(order("CLEAR"))
    # An aircraft takes the whole roadway, but not the parking lanes, which are scenery.
    engine.apply(order("AIRCRAFT_OBSTRUCTION", "plane", laneId="S50i_1", durationSec=20))
    assert engine.snapshot(60, False).events[0].affectedLaneIds == ["S50i_1", "S50i_2"]
    engine.step(20)
    frame = engine.snapshot(60, False)
    assert not frame.events and not any(s.closed for s in frame.laneState)
    car = next(v for v in frame.vehicles if v.vehicleClass == "passenger" and v.speedMps > 8)
    engine.apply(order("HARD_BRAKE", "brake", vehicleId=car.id, durationSec=3))
    engine.step(2)
    slowed = next(v for v in engine.snapshot(60, False).vehicles if v.id == car.id)
    assert slowed.speedMps < car.speedMps - 3
    with pytest.raises(ValueError):
        engine.apply(order("HARD_BRAKE", "walker", vehicleId=frame.walkers[0][0], durationSec=3))


def test_catalog_scenes_and_profile(client, street, demanded, monkeypatch):
    listed = {s["id"]: s for s in client.get("/api/scenes").json()}
    entry = listed[KEY]
    assert entry["layouts"] == list(LAYOUTS) and entry["quality"] == "estimated"
    assert entry["window"] == dict(startTimeISO=WHEN, durationSec=5400, openSec=1200)
    url = f"/api/scenes/{KEY}"
    assert client.get(url).json()["version"] == entry["version"] == street.scene.version
    assert client.get(url + "?layout=existing").json()["version"] == entry["version"]
    assert client.get(url + "?layout=proposal").json()["version"] == street.proposal.scene.version
    assert client.get(url + "?layout=other").status_code == 422
    for key in listed.keys() - {KEY}:
        assert not {"layouts", "window"} & listed[key].keys()
        assert client.get(f"/api/scenes/{key}?layout=existing").status_code == 422
    info = TrafficProfileInfo.model_validate(client.get(url + "/traffic-info").json())
    asked = Counter(t["mode"] for t in demanded[0] if t["departSec"] >= MEASURED_SEC)
    assert info.weekdayHourlyVehPerHour[17] == asked["car"] + asked["bus"]
    assert sum(info.weekdayHourlyVehPerHour) == info.weekdayHourlyVehPerHour[17] and not any(info.weekendHourlyVehPerHour)
    assert info.basis == "illustrative" and all(e.retrievedWith is None for e in info.evidence)
    assert any("shown as zero" in a for a in info.assumptions)
    monkeypatch.setenv("INTERSTATE_DEMAND", "synthetic")  # There is no synthetic version of this evening.
    assert demand.quality(KEY) == "estimated"
    releases = demand.freeze(street.scene, demanded[1], 5400, 1, KEY)
    assert Counter(r.vehicleClass for r in releases) == {"passenger": 3027, "bus": 161}


@pytest.mark.parametrize("changes", [
    {"startTimeISO": "2026-10-20T17:00:00-04:00"}, {"bundleId": "0" * 64}, {"compare": True, "referenceBundleId": "0" * 64},
    {"testId": "exit14-truck-route"}, {"layout": "other"}, {"sceneId": "turnpike14", "layout": "existing"},
])
def test_refused_requests(client, changes):
    body = dict(sceneId=KEY, startTimeISO=WHEN, seed=1, speedTarget=0) | changes
    assert client.post("/api/sessions", json=body).status_code == 422


def test_single_run_picks_the_street(client, street, demanded):
    for asked, layout in ((None, "existing"), ("existing", "existing"), ("proposal", "proposal")):
        # The same instant in another zone is the same start.
        info = open_street(client, startTimeISO="2026-10-20T20:45:00Z", **({"layout": asked} if asked else {}))
        assert (info["layout"], info["sceneVersion"]) == (layout, street.layouts[layout].scene.version)
        assert info["odScheduleHash"] == demanded[2] and info["demandQuality"] == "estimated"
        assert not {"baselineId", "referenceSceneVersion", "bundleId"} & info.keys()
        session = client.app.state.sessions.get(info["scenarioId"])
        assert session.duration == 5400 and session.traffic_info.profileId == KEY
        assert command(client, info["scenarioId"], "ADVANCE_TO", {"simSec": 5401}).status_code == 422
        assert client.delete(f"/api/sessions/{info['scenarioId']}").status_code == 204


def test_pair_runs_both_streets_with_the_same_incidents(client, street, demanded):
    info = open_street(client, compare=True, layout="existing", seed=42)
    key, control = info["scenarioId"], info["baselineId"]
    assert (info["layout"], info["sceneVersion"]) == ("proposal", street.proposal.scene.version)
    assert info["referenceSceneVersion"] == street.scene.version
    assert info["odScheduleHash"] == demanded[2] and "bundleId" not in info
    session = advance(client, key, 1200, "open")
    main, other = session.engines[key], session.engines[control]
    assert (main._layout, other._layout) == ("proposal", "existing")
    assert main._trips == other._trips and main._releases == other._releases

    def act(kind, uid, **payload):
        return command(client, key, kind, payload, uid).status_code

    def frames():
        assert session.frames.keys() == {key, control}
        assert len({f.simSec for f in session.frames.values()}) == 1
        for sid, frame in session.frames.items():
            assert frame.scenarioId == sid
            with client.websocket_connect(f"/ws/sessions/{sid}", headers=ORIGIN) as socket:
                assert NEW_FIELDS <= socket.receive_json().keys()
        return [session.frames[key], session.frames[control]]

    requested = [[m.requested for m in f.modes] for f in frames()]
    assert requested[0] == requested[1]

    # Only the existing street has a fourth lane, and a lane can be closed once. Neither street keeps a refused event.
    assert act("LANE_CLOSURE", "fourth", laneId="A51_3", durationSec=900) == 422
    assert all(not f.events for f in frames())
    other.apply(order("LANE_CLOSURE", "odd", laneId=SHARED, durationSec=900).model_copy(update={"scenarioId": control}))
    assert act("LANE_CLOSURE", "half", laneId=SHARED, durationSec=900) == 422
    assert not main._events and not main._blocks
    assert act("CLEAR", "wipe-odd", eventId="odd") == 200
    assert not other._events

    assert act("LANE_CLOSURE", "shut", laneId=SHARED, durationSec=900) == 200
    assert act("LANE_CLOSURE", "bus", laneId=LANE, durationSec=900) == 200
    for frame in frames():
        assert [e.affectedLaneIds for e in frame.events] == [[SHARED], [LANE]]
        assert lane(frame, SHARED).closed and lane(frame, LANE).closed
    advance(client, key, 1500, "wait")
    for engine in (main, other):
        rows = [r for r in engine._read_vehicles(0x56) if r[1] == SHARED]
        barrier = next(at for vid, _, at in rows if vid.startswith("barrier"))
        assert not [vid for vid, _, at in rows if at > barrier], "nobody passes a closed lane"
    # Cars have no other lane in the proposal.
    cars = next(m for m in session.frames[key].modes if m.mode == "car")
    assert cars.waitingToEnter > next(m for m in session.frames[control].modes if m.mode == "car").waitingToEnter
    assert act("CLEAR", "one", eventId="shut") == 200
    assert all([e.id for e in f.events] == ["bus"] for f in frames())
    assert act("CLEAR", "gone", eventId="shut") == 422
    assert act("CLEAR", "all") == 200
    assert all(not f.events and not any(s.closed for s in f.laneState) for f in frames())

    on = [set(e._active) for e in (main, other)]
    both, alone = sorted(on[0] & on[1])[0], sorted(on[0] ^ on[1])[0]
    assert act("HARD_BRAKE", "both", vehicleId=both, durationSec=5) == 200
    assert act("HARD_BRAKE", "alone", vehicleId=alone, durationSec=5) == 200
    assert act("HARD_BRAKE", "nobody", vehicleId="car.gone", durationSec=5) == 422
    assert sorted(len(f.events) for f in frames()) == [1, 2]
    assert act("CLEAR", "release", eventId="alone") == 200
    assert all([e.vehicleId for e in f.events] == [both] for f in frames())
    advance(client, key, 1700, "flow")
    flowing = next(m for m in session.frames[key].modes if m.mode == "car")
    assert flowing.arrived > cars.arrived
    assert client.delete(f"/api/sessions/{key}").status_code == 204


def test_other_roads_stay_as_they_were(client):
    info = start(client, sceneId="fdr_lower_manhattan", startTimeISO="2026-12-14T08:00:00-05:00", compare=True)
    assert not {"layout", "referenceSceneVersion"} & info.keys()
    key, control = info["scenarioId"], info["baselineId"]
    session = advance(client, key, 60, "go")
    target = next(l.laneId for l in session.frames[key].laneState if l.laneId == "nb_f_0")
    assert command(client, key, "LANE_CLOSURE", {"laneId": target, "durationSec": 60}, "shut").status_code == 200
    assert session.frames[key].events and not session.frames[control].events
    assert all(not NEW_FIELDS & json.loads(f.model_dump_json()).keys() for f in session.frames.values())
    assert client.delete(f"/api/sessions/{key}").status_code == 204


def test_full_run_repeats_the_published_pair(client, demanded):
    """With the published seed the live streets are the recorded ones, so means agree to the rounding.

    The published car means cover only cars that finished on both streets. The proposal's finishers are all among
    them. The existing street's extra 237 cars move its mean by about 2 s, hence its wider tolerance.
    """
    published = json.loads((PUBLIC / "pilot/manifest.json").read_text())
    assert published["seed"] == 42 and published["layouts"]["existing"]["demandSha256"] == demanded[2]
    results = {r["id"]: r for r in published["results"]}
    info = open_street(client, compare=True, seed=42)
    session = advance(client, info["scenarioId"], 5400, "end")
    for layout, key in (("proposal", info["scenarioId"]), ("existing", info["baselineId"])):
        frame = session.frames[key]
        modes = {m.mode: m for m in frame.modes}
        ledger = {row["mode"]: row for row in published["layouts"][layout]["ledger"]}
        for mode, name in (("walk", "walk.trip_time"), ("bus", "bus.trip_time"), ("bike", "bike.trip_time.mean"), ("car", "car.trip_time")):
            m, recorded = modes[mode], results[name][layout]
            assert m.arrived == recorded["n"], (layout, mode)
            assert m.waitingToEnter == ledger[mode]["waitingToEnter"]
            slack = 2 if (mode, layout) == ("car", "existing") else .1
            assert m.meanTripSec == pytest.approx(recorded["value"], abs=slack), (layout, mode)
        assert modes["walk"].meanCrossingWaitSec == pytest.approx(results["walk.crossing_wait.mean"][layout]["value"], abs=.1)
        assert len(frame.vehicles) == ledger["car"]["active"] and not frame.walkers
        assert frame.metrics.backlog == ledger["car"]["waitingToEnter"]
    assert not session.speed
    assert client.delete(f"/api/sessions/{info['scenarioId']}").status_code == 204


@pytest.mark.parametrize("changes", [
    {"window": None}, {"proposal": None}, {"proposal": {"roadScene": "proposal.scene.json", "network": "../../../x.xml"}},
    {"proposal": {"roadScene": "gone.json", "network": "proposal.net.xml"}},
    {"proposal": {"roadScene": "existing.scene.json", "network": "proposal.net.xml"}},
    {"proposal": {"roadScene": "proposal.scene.json", "network": "proposal.net.xml", "extra": 1}},
    {"window": {"startTimeISO": WHEN, "durationSec": 60, "openSec": 60}},
])
def test_bad_street_manifest_stops_startup(tmp_path, changes):
    roads = tmp_path / "data/street"
    copytree(ROADS / KEY, roads, ignore=ignore_patterns("source"))
    assert list(load_scenarios(roads)) == [KEY]
    path = roads / "scenario.json"
    manifest = json.loads(path.read_text()) | changes
    path.write_text(json.dumps({k: v for k, v in manifest.items() if v is not None}))
    with pytest.raises((RuntimeError, ValueError)):
        load_scenarios(roads)
