"""Every due trip is in one place, and the counts agree with SUMO's own."""
from contextlib import closing
from datetime import datetime

import pytest

from app import demand
from app.contracts import TripRelease
from app.engine import Engine
from app.observations import CADENCE_SEC, SLOW_MPS
from test_engine import command, engine, strip  # noqa: F401


def total(observation, name):
    return sum(getattr(count, name) for count in observation.movements.values())


def check(sim, seen):
    frame = sim.snapshot(1, False)
    assert seen.sim_sec == sim.sim_sec == frame.simSec
    assert total(seen, "due") == sum(t.departSec < seen.sim_sec for t in sim._releases)
    assert total(seen, "requested") == len(sim._releases)
    assert total(seen, "traveling") == len(frame.vehicles) == sum(r.vehicles for r in seen.lanes.values())
    assert total(seen, "waiting") == frame.metrics.backlog == sum(seen.waiting.values())
    assert total(seen, "admitted") == sum(total(seen, n) for n in ("traveling", "completed", "removed"))
    halting = {s.laneId: s.queued for s in frame.laneState if s.queued}
    assert halting == {k: r.halting for k, r in seen.lanes.items() if r.halting}
    for lane_id, reading in seen.lanes.items():
        cars = [v for v in frame.vehicles if v.laneId == lane_id]
        slow = [sim._conn.vehicle.getLanePosition(sim._active[v.id]) for v in cars if v.speedMps < SLOW_MPS]
        assert reading.vehicles == len(cars) and reading.slow == len(slow) >= reading.halting
        assert reading.tail_m == (min(slow) if slow else None)
        assert reading.mean_speed == pytest.approx(sum(v.speedMps for v in cars) / len(cars))
    return frame


def test_counts_reconcile_through_a_blockage(strip):  # noqa: F811
    with closing(engine(strip, count=200)) as sim:
        check(sim, sim.observe())
        sim.step(60)
        sim.apply(command("AIRCRAFT_OBSTRUCTION", laneId="approach_0", durationSec=200))
        held = queued = 0
        for _ in range(120):
            [seen] = sim.step(CADENCE_SEC)
            check(sim, seen)
            held = max(held, total(seen, "waiting"))
            queued = max(queued, *(r.slow for r in seen.lanes.values()), 0)
        assert held > 10 and queued > 5
        assert total(seen, "completed") == 200 and not seen.lanes


def test_every_five_seconds_whatever_the_batch(strip):  # noqa: F811
    with closing(engine(strip)) as one, closing(engine(strip)) as two:
        whole = one.step(120)
        parts = [o for n in (1, 3, 7, 24, 24, 24, 2, 35) for o in two.step(n)]
        assert [o.sim_sec for o in whole] == list(range(5, 121, 5))
        assert whole == parts


def test_dropped_vehicle_is_counted_once(strip):  # noqa: F811
    with closing(engine(strip, count=100)) as sim:
        sim.step(30)
        sim._conn.vehicle.remove(next(iter(sim._active.values())))
        sim.snapshot(1, False)
        seen = sim.step(5)[-1]
        assert total(seen, "removed") == 1
        check(sim, seen)
        assert total(sim.step(400)[-1], "completed") == 99


def test_counts_are_per_origin_destination_and_class(strip):  # noqa: F811
    trips = tuple(TripRelease(id=str(i), departSec=i, vehicleClass=c, fromPortalId="a", toPortalId="b")
                  for i, c in enumerate(["passenger", "truck", "passenger", "bus"]))
    with closing(Engine(*strip, trips, datetime(2026, 12, 14, tzinfo=demand.NY), 1, "s")) as sim:
        assert set(sim.routes.values()) == {("approach", "depart")}
        [seen] = sim.step(5)
        assert {k: c.admitted for k, c in seen.movements.items()} == {
            ("a", "b", "passenger"): 2, ("a", "b", "truck"): 1, ("a", "b", "bus"): 1}
