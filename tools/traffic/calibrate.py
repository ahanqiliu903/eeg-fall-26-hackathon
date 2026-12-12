"""Run two incident-free peak hours with the service's actual SUMO engine."""
from collections import Counter
from contextlib import closing
from datetime import datetime, timedelta
import os
from statistics import mean

from traci import constants as tc

from app import demand
from app.contracts import RoadScene
from app.engine import Engine
from .schedule import CLASSES, DATA, NY

ROADS = DATA.parent / "roads"


def run(hour, seed):
    scene = RoadScene.model_validate_json((ROADS / "road_scene.json").read_bytes())
    start = datetime(2026, 12, 14, hour, tzinfo=NY) - timedelta(minutes=10)
    trips = demand.freeze(scene, start, 4200, seed)
    eb = Counter()
    wb = Counter()
    exits = Counter()
    speeds = {"hce_eb_out": [], "hce_wb_in": []}
    with closing(Engine(scene, ROADS / "turnpike14.net.xml", trips, start, seed, "calibration")) as sim:
        sim.step(600)
        initial = sim.snapshot(60, False)
        for tick in range(1, 3601):
            sim.step(1)
            # Read B's existing subscriptions. In incident-free runs vN is trip N.
            movement = sim._conn.simulation.getSubscriptionResults()
            for vid in movement[tc.VAR_DEPARTED_VEHICLES_IDS]:
                trip = trips[int(vid[1:])]
                if trip.fromPortalId == "hce_wb_in":
                    wb[trip.vehicleClass] += 1
            for vid in movement[tc.VAR_ARRIVED_VEHICLES_IDS]:
                trip = trips[int(vid[1:])]
                exits[trip.vehicleClass] += 1
                if trip.toPortalId == "hce_eb_out":
                    eb[trip.vehicleClass] += 1
            if tick % 30 == 0:
                frame = sim.snapshot(60, False)
                for vehicle in frame.vehicles:
                    edge = vehicle.laneId.rsplit("_", 1)[0]
                    if edge in speeds:
                        speeds[edge].append(vehicle.speedMps)
        due = sum(t.departSec >= 600 for t in trips)
        backlog = frame.metrics.backlog
        assert (len(initial.vehicles) + initial.metrics.backlog + due ==
                len(frame.vehicles) + backlog + exits.total())
        print(f"{hour:02}:00 seed {seed} | requested {due}, backlog {initial.metrics.backlog} -> "
              f"{backlog}, active {len(initial.vehicles)} -> {len(frame.vehicles)}")
        for name, counts in [("All exits", exits), ("EB exits", eb), ("WB entries", wb)]:
            print(name, counts.total(), *(counts[c] for c in CLASSES))
        print("EB/WB mph", *(round(mean(values) * 3600 / 1609.344, 1) for values in speeds.values()),
              flush=True)


if __name__ == "__main__":
    os.environ["INTERSTATE_DEMAND"] = "traffic"
    for seed in (42, 43, 44):
        for hour in (7, 17):
            run(hour, seed)
