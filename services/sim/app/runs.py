"""Published tests, and what the observations of one engine add up to.

This is the only place where the detector and the objectives meet the simulation.
"""

from collections import Counter, OrderedDict
from dataclasses import replace
from hashlib import sha256
import json
from pathlib import Path

from .compiler import compile_design
from .contracts import (MovementCounts, MovementTotals, RoadScene, RunReport,
                        TestDefinition, TrafficAlert)
from .detection import Detector
from .objective import build_report, progress
from .observations import CADENCE_SEC, Observation
from .scenarios import Bundle, Scenario, load_bundle

MAX_TEST_BYTES = 262_144
MAX_RECORDED_SEC = 7200  # longer tests keep their report but not every observation


def load_tests(folder: Path, scenarios: dict[str, Scenario]) -> dict[str, TestDefinition]:
    """Every experiments/*/test.json. Invalid ones stop startup."""
    tests = {}
    for path in sorted(folder.glob("*/test.json")):
        if path.stat().st_size > MAX_TEST_BYTES:
            raise RuntimeError(f"{path.parent.name}: test too large")
        test = TestDefinition.model_validate_json(path.read_bytes())
        if test.id in tests or test.sceneId not in scenarios:
            raise RuntimeError(f"{path.parent.name}: duplicate test or unknown scene")
        portals = {(p.id, p.kind) for p in scenarios[test.sceneId].scene.portals}
        if any((m.origin, "entry") not in portals or (m.destination, "exit") not in portals
               for group in test.movementGroups for m in group.movements):
            raise RuntimeError(f"{path.parent.name}: unknown portal")
        if any(t % CADENCE_SEC for t in (test.warmupSec, test.measureSec, test.cutoffSec)):
            raise RuntimeError(f"{path.parent.name}: times must be multiples of {CADENCE_SEC} seconds")
        tests[test.id] = test
    return tests


def original(scenario: Scenario) -> Scenario:
    """The shipped road with the bundle reference that its reports and alerts name."""
    folder = compile_design(dict(formatVersion=1, designId="original", revisionId="original",
                                 parentRevisionId=None, baseSceneId=scenario.id,
                                 baseSceneVersion=scenario.scene.version, edits=[]))
    return replace(scenario, reference=load_bundle(folder, scenario.profile).reference)


def run_key(bundle_id: str, schedule_hash: str, seed: int, routing: str, start_iso: str, cutoff_sec: int) -> str:
    """Identifies everything that determines an undisturbed run."""
    return sha256(json.dumps([bundle_id, schedule_hash, seed, routing, start_iso, cutoff_sec]).encode()).hexdigest()


class Run:
    """Receives every observation of one engine, in order and whatever the playback speed."""

    def __init__(self, bundle: Bundle, base: RoadScene, test: TestDefinition | None):
        self.bundle, self.test = bundle.reference, test
        self.observations: list[Observation] = []
        self.latest: Observation | None = None
        self.detector = Detector(bundle.scene, base=base)
        self._window = [None, None]  # observations at both ends of the measurement
        self._fields = None

    def observe(self, observation: Observation):
        self.latest, self._fields = observation, None
        if self.test and self.test.cutoffSec <= MAX_RECORDED_SEC:
            self.observations.append(observation)
        self.detector.observe(observation)
        if self.test:
            if observation.sim_sec == self.test.warmupSec:
                self._window[0] = observation
            if observation.sim_sec == self.test.warmupSec + self.test.measureSec:
                self._window[1] = observation

    def alerts(self) -> list[TrafficAlert]:
        return self.detector.alerts(self.bundle.bundleId)

    def _movements(self) -> list[MovementCounts]:
        pairs = {}
        for (origin, destination, _), count in self.latest.movements.items():
            total = pairs.setdefault((origin, destination), Counter())
            for name in MovementTotals.model_fields:
                total[name] += getattr(count, name)
        return [MovementCounts(origin=o, destination=d, **total) for (o, d), total in sorted(pairs.items())]

    def fields(self) -> dict:
        """What a snapshot adds for an experiment. Rebuilt once per observation."""
        if self._fields is None:
            alerts = self.alerts()
            self._fields = {"movements": self._movements(), "alerts": alerts}
            if self.test:
                self._fields["objectiveProgress"] = progress(self.test, self.latest, alerts, *self._window)
        return self._fields

    def report(self, schedule_hash: str) -> RunReport:
        return build_report(self.test, self.bundle, schedule_hash, self.latest, self.alerts(), *self._window)


class Finished:
    """The latest completed, undisturbed runs, by run key. Owned by the API event loop."""

    def __init__(self, limit: int = 4):
        self.limit = limit
        self.runs: OrderedDict[str, Run] = OrderedDict()

    def put(self, key: str, run: Run):
        self.runs[key] = run
        self.runs.move_to_end(key)
        while len(self.runs) > self.limit:
            self.runs.popitem(last=False)

    def get(self, key: str, test: TestDefinition) -> Run | None:
        run = self.runs.get(key)
        if run is None or run.test != test:
            return None
        self.runs.move_to_end(key)
        return run
