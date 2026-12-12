"""Run from the repository root with .venv/bin/python services/sim/benchmark.py."""
import argparse
from contextlib import closing
from datetime import datetime
from pathlib import Path
from statistics import mean
import subprocess
from tempfile import TemporaryDirectory
from time import perf_counter

import sumolib

from app.contracts import RoadScene, TripRelease
from app.demand import NY, freeze
from app.engine import Engine

START = datetime(2026, 12, 14, 8, tzinfo=NY)
ROOT = Path(__file__).resolve().parents[2]


def measure(engine):
    counts = []
    begin = perf_counter()
    for _ in range(30):
        engine.step(6)
        frame = engine.snapshot(60, False)
        frame.model_dump_json()
        counts.append(len(frame.vehicles))
    elapsed = perf_counter() - begin
    print(f"{mean(counts):.1f} active ({min(counts)}–{max(counts)}), "
          f"{elapsed:.3f}s wall for 180s, {180/elapsed:.1f}×, "
          f"{frame.metrics.backlog} waiting at portals", flush=True)
    return counts


def load_test(directory):
    # A long straight test road keeps every admitted car moving throughout
    # the measurement period. No insertion or trip completion in timed loop.
    nodes = directory / "bench.nod.xml"
    edges = directory / "bench.edg.xml"
    net = directory / "bench.net.xml"
    nodes.write_text('<nodes><node id="a" x="0" y="0"/><node id="b" x="24000" y="0"/></nodes>')
    edges.write_text('<edges><edge id="load" from="a" to="b" numLanes="12" speed="30"/></edges>')
    subprocess.run([sumolib.checkBinary('netconvert'), '-n', nodes, '-e', edges, '-o', net], check=True)
    ids = [f'load_{i}' for i in range(12)]
    scene = RoadScene.model_validate(dict(
        version="bench", originLatLon=[0,0], metersPerUnit=1, scenery=[],
        roadSegments=[dict(id="load", name="Test strip", laneIds=ids)],
        lanes=[dict(id=lid, segmentId="load", centerline=[[0, i*3.2, 0],[24000, i*3.2, 0]],
                    widthM=3.2, lengthM=24000, speedLimitMps=30, surface="asphalt",
                    allowedClasses=["passenger","bus","truck"], nextLaneIds=[], bridge=False)
               for i,lid in enumerate(ids)],
        portals=[dict(id=k, kind=k, laneIds=ids) for k in ["entry","exit"]]))
    for target in (300,600,1000):
        plan = tuple(TripRelease(id=str(i), departSec=i//4, vehicleClass="passenger",
                                 fromPortalId="entry", toPortalId="exit") for i in range(target))
        with closing(Engine(scene, net, plan, START, 42, "bench")) as engine:
            engine.step(350)
            assert set(measure(engine)) == {target}, "Unexpected load; check SUMO admission"


def rush():
    roads = ROOT / "data/roads"
    scene = RoadScene.model_validate_json((roads / "road_scene.json").read_bytes())
    plan = freeze(scene, START, 600, 42)
    with closing(Engine(scene, roads / "turnpike14.net.xml", plan, START, 42, "rush")) as engine:
        engine.step(300)
        print("Exit 14 Monday 08:05", flush=True)
        measure(engine)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--case", choices=["all", "load", "rush"], default="all")
    case = parser.parse_args().case
    if case != "rush":
        with TemporaryDirectory() as tmp:
            load_test(Path(tmp))
    if case != "load":
        rush()
