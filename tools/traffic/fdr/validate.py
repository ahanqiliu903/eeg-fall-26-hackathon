"""Run FDR peak hours in SUMO. PYTHONPATH=services/sim python -m tools.traffic.fdr.validate [--seeds 42 43]

Prints requests, admissions and source backlog per entry, completed trips per exit,
the slowest edges, and the measured link speed for context.
"""
import argparse
from collections import Counter, defaultdict
from contextlib import closing
from datetime import datetime, timedelta
import os
from pathlib import Path
from statistics import mean

from traci import constants as tc

from app import demand
from app.contracts import RoadScene
from app.engine import Engine
from .schedule import NY, rows

PROFILE = "fdr_lower_manhattan"
ROADS = Path(__file__).resolve().parents[3] / "data/roads" / PROFILE
WARMUP = 1200


def run(scene, hour, seed):
    start = datetime(2026, 12, 14, hour, tzinfo=NY) - timedelta(seconds=WARMUP)
    trips = demand.freeze(scene, start, WARMUP + 3600, seed, PROFILE)
    entries, exits, edges = Counter(), Counter(), defaultdict(list)
    with closing(Engine(scene, ROADS / "fdr.net.xml", trips, start, seed, "validation")) as sim:
        sim.step(WARMUP)
        initial = sim.snapshot(60, False)
        for tick in range(1, 3601):
            sim.step(1)
            moved = sim._conn.simulation.getSubscriptionResults()
            entries.update(trips[int(v[1:])].fromPortalId for v in moved[tc.VAR_DEPARTED_VEHICLES_IDS])
            exits.update(trips[int(v[1:])].toPortalId for v in moved[tc.VAR_ARRIVED_VEHICLES_IDS])
            if tick % 60 == 0:
                frame = sim.snapshot(60, False)
                for v in frame.vehicles:
                    edges[v.laneId.rsplit("_", 1)[0]].append(v.speedMps)
    due = Counter(t.fromPortalId for t in trips if t.departSec >= WARMUP)
    late = initial.metrics.backlog, frame.metrics.backlog
    assert (len(initial.vehicles) + late[0] + due.total()
            == len(frame.vehicles) + late[1] + exits.total()), "Vehicles not conserved"
    print(f"\n{hour:02}:00 seed {seed} | requested {due.total()}, backlog {late[0]} -> {late[1]}, "
          f"active {len(initial.vehicles)} -> {len(frame.vehicles)}, completed {exits.total()}, "
          f"mean trip {frame.metrics.meanTripSec or 0:.0f} s")
    for p in sorted(due):
        short = due[p] - entries[p]
        print(f"  entry {p:24}{due[p]:6} requested{entries[p]:6} admitted" + (f"  short {short}" if short > 5 else ""))
    for p in sorted(p.id for p in scene.portals if p.kind == "exit"):
        print(f"  exit  {p:24}{exits[p]:6}")
    slow = sorted(((mean(v) * 2.23694, len(v) // 60, k) for k, v in edges.items() if len(v) >= 120))[:8]
    print("  slowest busy edges:", ", ".join(f"{k} {s:.0f} mph ({n} veh)" for s, n, k in slow))
    speeds = {r["direction"]: r["mean_mph"] for r in rows("link_speeds.csv") if int(r["hour_local"]) == hour}
    print("  measured 2026-12-08 link speed mph, context only:", speeds)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--seeds", type=int, nargs="+", default=[42])
    parser.add_argument("--hours", type=int, nargs="+", default=[7, 8, 17])
    args = parser.parse_args()
    os.environ["INTERSTATE_DEMAND"] = "traffic"
    road = RoadScene.model_validate_json((ROADS / "road_scene.json").read_bytes())
    for seed in args.seeds:
        for hour in args.hours:
            run(road, hour, seed)
