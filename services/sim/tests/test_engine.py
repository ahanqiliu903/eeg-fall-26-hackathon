"""Run with .venv/bin/pytest -q services/sim/tests/test_engine.py."""
import subprocess
from contextlib import ExitStack, closing
from datetime import datetime
from pathlib import Path

import pytest
import sumolib

from app.contracts import Lane, Portal, RoadScene, RoadSegment, SimulationCommand, TripRelease
from app.engine import Engine, FLEET

START = "2026-12-12T00:00:00-05:00"


@pytest.fixture(scope="module")
def strip(tmp_path_factory):
    fixtures = Path(__file__).parent / "fixtures"
    net_path = tmp_path_factory.mktemp("strip") / "strip.net.xml"
    subprocess.run([sumolib.checkBinary("netconvert"), "-n", fixtures/"strip.nod.xml", "-e",
                    fixtures/"strip.edg.xml", "--no-internal-links", "-o", net_path], check=True)
    net = sumolib.net.readNet(str(net_path))
    lanes = []
    segments = []
    for edge in net.getEdges():
        ids = [l.getID() for l in edge.getLanes()]
        segments.append(RoadSegment(id=edge.getID(), name=edge.getID(), laneIds=ids))
        for lane in edge.getLanes():
            lanes.append(Lane(id=lane.getID(), segmentId=edge.getID(), surface="asphalt",
                              centerline=[list(p) for p in lane.getShape3D()],
                              widthM=lane.getWidth(), lengthM=lane.getLength(), speedLimitMps=lane.getSpeed(),
                              allowedClasses=[cls for cls in FLEET if lane.allows(cls)],
                              nextLaneIds=[c.getToLane().getID() for c in lane.getOutgoing()], bridge=False))
    scene = RoadScene(version="test", originLatLon=[0., 0.], metersPerUnit=1, roadSegments=segments,
                      lanes=lanes, portals=[
                          Portal(id="a", kind="entry", laneIds=["approach_0", "approach_1"]),
                          Portal(id="b", kind="exit", laneIds=["depart_0", "depart_1"])], scenery=[])
    return scene, net_path


def command(kind, key="event", **kwargs):
    return SimulationCommand(commandId=key, scenarioId="test", issuedAt=START, type=kind, payload=kwargs)


def engine(strip, start=START, period=1, count=600, seed=42):
    schedule = tuple(TripRelease(id=str(i), departSec=i*period,
                                 vehicleClass={2:"truck", 6:"bus"}.get(i % 18, "passenger"),
                                 fromPortalId="a", toPortalId="b") for i in range(count))
    return Engine(*strip, schedule, datetime.fromisoformat(start), seed, "test")


def test_determinism_permissions_and_window(strip):
    with ExitStack() as stack:
        a, b = [stack.enter_context(closing(engine(strip))) for _ in range(2)]
        for dt in (50, 100, 150):
            a.step(dt)
            b.step(dt)
            frame = a.snapshot(60, False)
            assert frame == b.snapshot(60, False)
            assert {v.vehicleClass for v in frame.vehicles} == set(FLEET)
            assert all(v.vehicleClass == "passenger" or v.laneId.endswith("_0") for v in frame.vehicles)
            assert all(abs(v.yaw) < 1e-6 and 0 <= v.x <= 1800 for v in frame.vehicles)
            m = frame.metrics
            assert len(frame.vehicles) + m.exits == m.entries
            assert m.entries + m.backlog == frame.simSec
            if frame.simSec < 300:
                assert m.throughputVehPerHour is None
        assert m.throughputVehPerHour == m.exits * 12 > 0
        assert m.meanTripSec > 50
        assert m.completedTrips == m.exits
        a.step(900)
        m = a.snapshot(60, False).metrics
        assert m.windowSec == 300 and m.entries == m.exits == m.backlog == 0
        assert m.meanTripSec is m.meanDelaySec is m.meanSpeedMps is None


def test_obstruction_queue_and_recovery(strip):
    with closing(engine(strip)) as sim:
        sim.step(80)
        sim.apply(command("TRUCK_ROLLOVER", laneId="depart_0", durationSec=300))
        sim.step(150)
        blocked = sim.snapshot(60, False)
        assert blocked.events[0].type == "TRUCK_ROLLOVER"
        assert {l.laneId for l in blocked.laneState if l.closed} == {"depart_0"}
        assert sum(l.queued for l in blocked.laneState) > 5
        assert blocked.metrics.maxQueueVeh > 5
        sim.apply(command("CLEAR", eventId="event"))
        sim.step(200)
        clear = sim.snapshot(60, False)
        assert not clear.events and not any(l.closed for l in clear.laneState)
        assert clear.metrics.meanSpeedMps > blocked.metrics.meanSpeedMps
        assert sum(l.queued for l in clear.laneState) < sum(l.queued for l in blocked.laneState)


def test_full_closure_backlog_expiry_and_conservation(strip):
    with closing(engine(strip, count=300)) as sim:
        sim.apply(command("AIRCRAFT_OBSTRUCTION", laneId="approach_0", durationSec=250))
        sim.step(249)
        frame = sim.snapshot(60, False)
        assert frame.events[0].fictional
        assert len(frame.events[0].affectedLaneIds) == 2
        assert frame.metrics.backlog > 0
        assert len(frame.vehicles) + frame.metrics.backlog == 249
        assert frame.metrics.exits == 0
        sim.step(1)
        assert sim.snapshot(60, False).events == []
        sim.step(50)
        early = sim.snapshot(60, False).metrics.exits
        sim.step(300)
        frame = sim.snapshot(60, False)
        assert early + frame.metrics.exits + len(frame.vehicles) + frame.metrics.backlog == 300
        assert frame.metrics.backlog == 0


def test_brake_and_clock(strip):
    with closing(engine(strip, start="2026-03-08T01:59:00-05:00", period=2)) as sim:
        sim.step(60)
        frame = sim.snapshot(1, False)
        assert frame.simTimeISO == "2026-03-08T03:00:00-04:00"
        target = next(v for v in frame.vehicles if v.x < 800 and v.speedMps > 20)
        sim.apply(command("HARD_BRAKE", vehicleId=target.id, durationSec=4))
        sim.step(3)
        slowed = next(v for v in sim.snapshot(1, False).vehicles if v.id == target.id)
        assert slowed.speedMps < target.speedMps - 3
        assert slowed.speedMps >= target.speedMps - 3 * 4.95 - .001
        sim.step(1)
        assert sim.snapshot(1, False).events == []
        with pytest.raises(ValueError):
            sim.apply(command("HARD_BRAKE", vehicleId="unknown", durationSec=2))


def test_clear_before_insertion_and_close(strip):
    sim = engine(strip)
    proc = sim._proc
    with closing(sim):
        sim.apply(command("LANE_CLOSURE", laneId="approach_0", durationSec=300))
        with pytest.raises(ValueError):
            sim.apply(command("FALLEN_TREE", key="tree", laneId="approach_0", durationSec=20))
        sim.apply(command("CLEAR"))
        sim.apply(command("FALLEN_TREE", key="tree", laneId="approach_0", durationSec=20))
        sim.step(25)
        assert not sim.snapshot(0, False).events
    assert proc.poll() is not None
    sim.close()


def test_braking_propagates_and_replays(strip):
    # Followers may also escape into the next lane, which hides the wave. With this
    # seed the platoon stays together.
    with ExitStack() as stack:
        baseline, braking, replay = [stack.enter_context(closing(engine(strip, seed=46))) for _ in range(3)]
        for sim in (baseline, braking, replay):
            sim.step(60)
        platoon = sorted((v for v in baseline.snapshot(60, False).vehicles if v.laneId == "approach_0"),
                         key=lambda v: -v.x)
        target, first, second = platoon[2:5]
        for sim in (braking, replay):
            sim.apply(command("HARD_BRAKE", vehicleId=target.id, durationSec=5))
        losses = []
        for _ in range(6):
            baseline.step(1)
            braking.step(1)
            ref = {v.id: v.speedMps for v in baseline.snapshot(60, False).vehicles}
            actual = {v.id: v.speedMps for v in braking.snapshot(60, False).vehicles}
            losses.append([ref[v.id] - actual[v.id] for v in (target, first, second)])
        assert losses[0][0] > 2 and losses[0][1:] == [0, 0]
        assert losses[1][1] > 2 and losses[1][2] == 0
        assert losses[4][2] > 5
        replay.step(6)
        assert braking.snapshot(60, False) == replay.snapshot(60, False)
