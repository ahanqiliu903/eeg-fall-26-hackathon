import hashlib
from datetime import datetime
from pathlib import Path

import pytest
from pydantic import ValidationError

from app import demand
from app.contracts import RoadScene, TripRelease


@pytest.fixture
def scene(monkeypatch):
    monkeypatch.setenv("INTERSTATE_DEMAND", "synthetic")
    path = Path(__file__).parents[3] / "packages/contracts/fixtures/scene.json"
    return RoadScene.model_validate_json(path.read_bytes())


def test_same_seed_and_canonical_hash(scene):
    start = datetime.fromisoformat("2026-12-14T07:00:00-05:00")
    plan = demand.freeze(scene, start, 300, 123)
    assert plan == demand.freeze(scene, start, 300, 123)
    assert plan != demand.freeze(scene, start, 300, 124)
    assert len({t.id for t in plan}) == len(plan)
    with pytest.raises(ValidationError):
        plan[0].departSec = 0
    trip = TripRelease(id="v", vehicleClass="truck", departSec=0, fromPortalId="in", toPortalId="out")
    raw = b'{"class":"truck","departSec":0,"fromPortalId":"in","id":"v","toPortalId":"out"}\n'
    assert demand.schedule_hash((trip,)) == hashlib.sha256(raw).hexdigest()


def test_local_peak_and_weekend(scene):
    def count(day, hour):
        instant = datetime(2026, 12, day, hour, tzinfo=demand.NY)
        return len(demand.freeze(scene, instant, 1800, 1))
    assert count(14, 8) > count(12, 8) > count(14, 3)
    assert count(14, 17) > count(14, 12)


def test_no_illegal_trips_or_dropped_hours(scene):
    scene.portals[0].laneIds = ['demo_1']
    scene.lanes[0].allowedClasses = ['passenger']
    start = datetime.fromisoformat("2026-11-01T01:00:00-04:00")
    plan = demand.freeze(scene, start, 7200, 123)
    assert {r.vehicleClass for r in plan} == {'passenger'}
    assert plan[0].departSec < 60 and 7140 < plan[-1].departSec < 7200
    assert abs(len(plan) - demand.WEEKEND[1] * 2) < 30
    with pytest.raises(ValueError):
        demand.freeze(scene, start.replace(tzinfo=None), 60, 1)
