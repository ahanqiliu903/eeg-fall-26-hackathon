"""Physics acceptance on the crop with the built-in synthetic schedule."""
from contextlib import closing
from datetime import datetime
from pathlib import Path

from app import demand
from app.contracts import RoadScene, SimulationCommand
from app.engine import Engine

ROADS = Path(__file__).resolve().parents[3] / 'data/roads'


def test_exit14_rollover_and_recovery(monkeypatch):
    monkeypatch.setenv("INTERSTATE_DEMAND", "synthetic")
    scene = RoadScene.model_validate_json((ROADS / "road_scene.json").read_bytes())
    lanes = {lane.id: lane for lane in scene.lanes}
    start = datetime(2026, 12, 14, 8, tzinfo=demand.NY)
    releases = demand.freeze(scene, start, 1000, 42)
    target = 's_e_0'

    def run(intervene):
        with closing(Engine(scene, ROADS / "turnpike14.net.xml", releases, start, 42, "s")) as sim:
            def command(kind, **payload):
                sim.apply(SimulationCommand(commandId=kind, scenarioId="s", type=kind,
                                             payload=payload, issuedAt=start.isoformat()))

            def advance(n):
                sim.step(n)
                frame = sim.snapshot(60, False)
                assert all(v.vehicleClass in lanes[v.laneId].allowedClasses for v in frame.vehicles)
                return frame, next(s for s in frame.laneState if s.laneId == target)

            initial, _ = advance(200)
            if intervene:
                command("TRUCK_ROLLOVER", laneId=target, durationSec=7200)
            blocked, queue = advance(240)
            if intervene:
                command("CLEAR")
            recovered, opened = advance(420)
            assert not opened.closed and not recovered.events
            return initial, blocked, queue, opened

    initial, _, free, _ = run(False)
    repeat, _, queue, opened = run(True)
    assert initial == repeat
    assert queue.closed and not free.closed
    assert queue.queued > free.queued + 5
    assert queue.meanSpeedMps < free.meanSpeedMps
    assert opened.queued < queue.queued
    # Completed trips say nothing here. Four minutes is barely one trip, so which
    # run finishes more of them depends on the seed.
