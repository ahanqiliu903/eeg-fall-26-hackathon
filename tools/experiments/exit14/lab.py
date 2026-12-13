"""Run Exit 14 designs on identical frozen trips with the app's own compiler, engine and detector.

Run from anywhere: .venv/bin/python tools/experiments/exit14/lab.py --help
Findings are in data/experiments/exit14/README.md.
"""
import argparse
import json
import os
import sys
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import datetime
from functools import cache
from pathlib import Path
from statistics import mean
from tempfile import gettempdir
from time import monotonic

ROOT = Path(__file__).resolve().parents[3]
sys.path[:0] = [str(ROOT), str(ROOT / "services/sim")]
from app import demand  # noqa: E402
from app.compiler import compile_design  # noqa: E402
from app.contracts import DesignRevision, RoadScene, TestDefinition  # noqa: E402
from app.detection import Detector  # noqa: E402
from app.engine import Engine  # noqa: E402
from app.scenarios import load_scenarios  # noqa: E402

DATA = ROOT / "data/experiments/exit14"
CACHE = Path(os.environ.get("EXIT14_CACHE", Path(gettempdir()) / "exit14-bundles"))
STATES = "requested due unreachable waiting traveling completed removed admitted".split()


@cache
def test():
    return TestDefinition.model_validate_json((DATA / "test.json").read_bytes())


@cache
def scenario():
    return load_scenarios(ROOT / "data/roads")[test().sceneId]


def design(name):
    return DesignRevision.model_validate_json((DATA / f"designs/{name}.json").read_bytes())


def names():
    return sorted(p.stem for p in (DATA / "designs").glob("*.json"))


@cache
def trips(seed, duration):
    # A shorter run gets a prefix of the same schedule, frozen against the original roads.
    start = datetime.fromisoformat(test().startTimeISO)
    return demand.freeze(scenario().scene, start, duration, seed, scenario().profile)


@dataclass
class Run:
    design: DesignRevision
    seed: int
    scene: RoadScene
    start_wall: float = 0  # loading the schedule and network, seconds
    reach_wall: dict = field(default_factory=dict)  # simulated second -> wall seconds from launch
    series: dict = field(default_factory=dict)  # simulated second -> {(origin, destination): Counter}
    queue: dict = field(default_factory=dict)  # simulated second -> {road: slow vehicles}
    waiting: dict = field(default_factory=dict)  # simulated second -> {entrance: trips}
    problems: tuple = ()
    drivers: dict = field(default_factory=dict)  # vehicle id -> type, departure and speed factor

    def group(self, pairs=None, at=None):
        counts = self.series[at or max(self.series)]
        total = Counter()
        for pair in pairs or counts:
            total.update(counts.get(tuple(pair), {}))
        return total

    def objectives(self):
        """(condition, observed, met) at the cutoff."""
        groups = {g.id: [(m.origin, m.destination) for m in g.movements] for g in test().movementGroups}
        out = []
        for c in test().objectives:
            seen = self.group(groups[c.movementGroupId], test().cutoffSec)[c.metric]
            out.append((c, seen, seen >= c.required if c.operator == "gte" else seen <= c.required))
        return out


def simulate(revision, seed=None, end=None, routing="fastest"):
    seed = test().seed if seed is None else seed
    end = end or test().cutoffSec
    bundle = compile_design(revision, cache_dir=CACHE)
    scene = RoadScene.model_validate_json((bundle / "scene.json").read_bytes())
    run, detector = Run(revision, seed, scene), Detector(scene)
    road = {lane.id: lane.segmentId for lane in scene.lanes}
    began = monotonic()
    engine = Engine(scene, bundle / "network.net.xml", trips(seed, end),
                    datetime.fromisoformat(test().startTimeISO), seed, revision.revisionId, routing, strict=False)
    try:
        run.start_wall = monotonic() - began
        with (Path(engine._tmp.name) / "schedule.rou.xml").open() as f:
            for line in f:
                if line.startswith("<vehicle "):
                    v = dict(part.split("=", 1) for part in line[9:].rstrip("/>\n").split())
                    run.drivers[v["id"]] = v["type"], v["depart"], v["speedFactor"]
        for _ in range(0, end, 60):
            for o in engine.step(60):
                detector.observe(o)
                by_pair, slow = defaultdict(Counter), Counter()
                for (origin, destination, _), n in o.movements.items():
                    by_pair[origin, destination].update({s: getattr(n, s) for s in STATES})
                for lane, reading in o.lanes.items():
                    slow[road[lane]] += reading.slow
                run.series[o.sim_sec], run.queue[o.sim_sec], run.waiting[o.sim_sec] = by_pair, slow, o.waiting
            run.reach_wall[engine.sim_sec] = monotonic() - began
        run.problems = detector.history().problems
    finally:
        engine.close()
    return run


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("designs", nargs="*", help="default: all")
    p.add_argument("--seeds", default="42", help="for example 42,43,44,45,46")
    p.add_argument("--end", type=int, help="simulated seconds, default the published cutoff")
    p.add_argument("--routing", default="fastest", choices=["fastest", "adaptive"])
    p.add_argument("--detail", action="store_true", help="movement table, queue history and problems")
    a = p.parse_args()
    seeds = [int(s) for s in a.seeds.split(",")]
    jobs = [(name, seed) for name in a.designs or names() for seed in seeds]
    for seed in seeds:
        trips(seed, a.end or test().cutoffSec)
    with ThreadPoolExecutor(3) as pool:
        runs = list(pool.map(lambda j: simulate(design(j[0]), j[1], a.end, a.routing), jobs))
    original, reference = {}, defaultdict(dict)
    for (name, seed), run in zip(jobs, runs):
        # Cut-off trips are absent. Every other driver must match on all layouts.
        for vid, driver in run.drivers.items():
            if reference[seed].setdefault(vid, driver) != driver:
                raise SystemExit(f"Driver {vid} differs between layouts for seed {seed}")
    print("design".ljust(28) + "seed  " + "".join(f"{c.id[:20]:>22}" for c in test().objectives)
          + f"{'all arrived':>13}{'waiting':>9}{'verdict':>9}{'wall s':>8}")
    for (name, seed), run in zip(jobs, runs):
        results, total = run.objectives(), run.group()
        print(name.ljust(28) + f"{seed:<6}" + "".join(
            f"{f'{seen} / {c.required}' + (' ok' if ok else ' --'):>22}" for c, seen, ok in results)
            + f"{total['completed']:>13}{total['waiting']:>9}"
            + f"{'pass' if all(r[2] for r in results) else 'miss':>9}{max(run.reach_wall.values()):>8.1f}")
    if a.detail:
        for (name, seed), run in zip(jobs, runs):
            print(f"\n{name}, seed {seed}\n" + "movement".ljust(44) + "".join(f"{s:>12}" for s in STATES))
            rows = [(g.id, [(m.origin, m.destination) for m in g.movements]) for g in test().movementGroups]
            rows += [("everyone", None)] + [(f"{o} > {d}", [(o, d)]) for o, d in sorted(run.series[max(run.series)])]
            for label, pairs in rows:
                print(label.ljust(44) + "".join(f"{run.group(pairs)[s]:>12}" for s in STATES))
            print("slow vehicles, average per 5 minutes")
            for t in range(0, max(run.queue), 300):
                total = Counter()
                for s, q in run.queue.items():
                    if t < s <= t + 300:
                        total.update(q)
                print(f"  {t//60:>3} min  " + ", ".join(f"{k} {v/60:.0f}" for k, v in total.most_common(5) if v >= 60))
            for q in run.problems:
                print(f"  {q.kind}: {q.title}. onset {q.onset_sec}, shown {q.opened_sec}, "
                      f"lasted {q.duration_sec}, peak {q.peak}, {q.state}")
    return runs


if __name__ == "__main__":
    main()
