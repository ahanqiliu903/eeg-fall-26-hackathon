"""Different roads, same travelers. The second road comes from the real compiler."""
from contextlib import closing
from datetime import datetime
import json
from pathlib import Path
import re

import pytest

from app import demand
from app.compiler import compile_design
from app.engine import Engine
from app.main import ROADS
from app.scenarios import load_bundle, load_scenarios

FIXTURES = Path(__file__).resolve().parents[3] / "packages/contracts/fixtures"
START = datetime(2026, 12, 14, 7, 30, tzinfo=demand.NY)


def design(name="design-ramp", **changes):
    return json.loads((FIXTURES / f"{name}.json").read_text()) | changes


def severed():
    """Deletes the road that carries one exit portal."""
    return design("design-unchanged", revisionId="severed", edits=[{"type": "deleteRoad", "roadId": "hce_eb_out"}])


@pytest.fixture(scope="module")
def base():
    return load_scenarios(ROADS)["turnpike14"]


@pytest.fixture(scope="module")
def roads(tmp_path_factory):
    cache = tmp_path_factory.mktemp("bundles")
    return {name: load_bundle(compile_design(d, cache_dir=cache))
            for name, d in {"ramp": design(), "severed": severed()}.items()}


@pytest.fixture(scope="module")
def trips(base):
    return demand.freeze(base.scene, START, 600, 42, base.profile)


def engine(bundle, trips, routing="fastest", strict=False):
    return closing(Engine(bundle.scene, bundle.network, trips, START, 42, "s", routing, strict))


def drivers(sim):
    """What each traveler drives, from the file that SUMO reads."""
    text = (Path(sim._tmp.name) / "schedule.rou.xml").read_text()
    return {i: (kind, depart, float(factor)) for i, kind, depart, factor in re.findall(
        r'<vehicle id="(\w+)" route="\w+" type="(\w+)" depart="(\d+)" speedFactor="([\d.]+)"', text)}


def total(observation, name):
    return sum(getattr(count, name) for count in observation.movements.values())


def test_every_layout_gets_the_same_travelers(base, roads, trips):
    with engine(base, trips, strict=True) as one, engine(roads["ramp"], trips) as two, \
            engine(roads["severed"], trips) as three:
        assert roads["ramp"].scene.version != base.scene.version
        a, b, c = map(drivers, (one, two, three))
        assert len(a) == len(trips) and a == b
        assert 0 < len(c) < len(a) and c.items() <= a.items()
        seen = {}
        for sim in (one, two, three):
            last = sim.step(100)[-1]
            assert total(last, "requested") == len(trips)
            assert total(last, "due") == sum(t.departSec < 100 for t in trips)
            # SUMO must drive with the given factor and not draw one of its own.
            vehicle = sim._conn.vehicle
            for vid in vehicle.getIDList():
                factor = vehicle.getSpeedFactor(vid)
                assert factor == pytest.approx(a[vid][2]) == seen.setdefault(vid, factor)
                assert vehicle.getTypeID(vid) == a[vid][0]
        assert len(seen) > 300
        assert len({round(f, 4) for f in seen.values()}) > 200


def test_deleted_exit_keeps_its_trips_on_the_books(base, roads, trips):
    lost = {i for i, t in enumerate(trips) if t.toPortalId == "hce_eb_out"}
    with pytest.raises(ValueError, match="No legal route"):
        Engine(roads["severed"].scene, roads["severed"].network, trips, START, 42, "s")
    with engine(roads["severed"], trips) as sim:
        assert {k[1] for k, edges in sim.routes.items() if not edges} == {"hce_eb_out"}
        assert not lost & {int(vid[1:]) for vid in drivers(sim)}
        for seen in sim.step(600):
            assert total(seen, "unreachable") == sum(trips[i].departSec < seen.sim_sec for i in lost)
        assert total(seen, "unreachable") == len(lost) > 100
        # Lost trips are reported as such, not as drivers waiting at an entrance.
        assert sum(seen.waiting.values()) == total(seen, "waiting") == sim.snapshot(1, False).metrics.backlog


def test_adaptive_routing_repeats_and_spares_obstructions(base, trips):
    from app.contracts import SimulationCommand

    def run():
        with engine(base, trips, "adaptive", True) as sim:
            sim.step(100)
            sim.apply(SimulationCommand(commandId="x", scenarioId="s", type="TRUCK_ROLLOVER",
                                        payload=dict(laneId="s_e_0", durationSec=400), issuedAt=START.isoformat()))
            sim.step(200)
            devices = [sim._conn.vehicle.getParameter(v, "has.rerouting.device")
                       for v in (sim._blocks["s_e_0"], next(iter(sim._active.values())))]
            return devices, sim.snapshot(1, False)

    (devices, frame), again = run(), run()
    assert devices == ["false", "true"]
    assert (devices, frame) == again
    with pytest.raises(ValueError, match="routing"):
        Engine(base.scene, base.network, trips, START, 42, "s", "guess")


def test_bundle_files_stay_inside_their_folder(roads, tmp_path):
    source = roads["ramp"].network.parent
    copy = tmp_path / source.name
    copy.mkdir()
    with pytest.raises(RuntimeError, match="missing"):
        load_bundle(copy)
    for name in ("scene.json", "report.json"):
        (copy / name).write_bytes((source / name).read_bytes())
    (copy / "network.net.xml").symlink_to(source / "network.net.xml")
    with pytest.raises(RuntimeError, match="outside"):
        load_bundle(copy)
    with pytest.raises(RuntimeError, match="name"):
        load_bundle(tmp_path / "..")
    renamed = tmp_path / ("0" * 64)
    copy.rename(renamed)
    (renamed / "network.net.xml").unlink()
    (renamed / "network.net.xml").write_bytes((source / "network.net.xml").read_bytes())
    with pytest.raises(RuntimeError, match="another bundle"):
        load_bundle(renamed)
