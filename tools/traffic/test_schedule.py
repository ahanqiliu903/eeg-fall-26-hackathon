from collections import Counter
from datetime import UTC, datetime, timedelta
from hashlib import sha256
import json
import sys

import pytest

from app import demand
from app.contracts import RoadScene, TripRelease
from . import schedule
from .validate import validate


@pytest.fixture
def scene(monkeypatch):
    monkeypatch.setenv("INTERSTATE_DEMAND", "traffic")
    path = schedule.DATA.parent / "roads/road_scene.json"
    return RoadScene.model_validate_json(path.read_bytes())


def test_tables_and_legal_routes():
    validate()


def test_service_replay_and_cli_hash(scene, tmp_path, monkeypatch, capsys):
    start = datetime(2026, 12, 14, tzinfo=schedule.NY)
    releases = demand.freeze(scene, start, 86400, 42)
    assert demand.quality() == "estimated"
    assert 0 < len(releases) < demand.MAX_TRIPS
    assert all(isinstance(r, TripRelease) for r in releases)
    path = tmp_path / "trips.jsonl"
    monkeypatch.setattr(sys, "argv", ["schedule", "--date", "2026-12-14", "--seed", "42",
                                     "--output", str(path)])
    schedule.main()
    digest = demand.schedule_hash(releases)
    assert digest in capsys.readouterr().out
    assert sha256(path.read_bytes()).hexdigest() == digest
    with path.open() as stream:
        assert "class" in json.loads(next(stream))


def test_weekday_targets_and_weekend_shape(scene):
    def sample(day, hour):
        start = datetime(2026, 12, day, hour, tzinfo=schedule.NY)
        return demand.freeze(scene, start, 3600, 12)

    for hour, east, west in [(7, 3238, 2600), (17, 3211, 2975)]:
        trips = sample(14, hour)
        assert sum(t.fromPortalId == "hce_wb_in" for t in trips) == west
        assert sum(t.toPortalId == "hce_eb_out" for t in trips) == pytest.approx(east, rel=.05)
        assert len(trips) > len(sample(14, 12)) > len(sample(14, 2))
    assert len(sample(14, 7)) > len(sample(12, 7)) > len(sample(12, 3))
    assert len(sample(12, 13)) > len(sample(12, 7))


@pytest.mark.parametrize(("instant", "next_hour"), [
    ("2026-03-08T01:30:00-05:00", 3), ("2026-11-01T01:30:00-04:00", 1),
    ("2026-12-11T23:30:00-05:00", 0),
])
def test_clock_and_slicing(scene, instant, next_hour):
    start = datetime.fromisoformat(instant)
    trips = demand.freeze(scene, start, 5400, 7)
    second = start.astimezone(UTC) + timedelta(minutes=30)
    subset = demand.freeze(scene, second, 3600, 7)
    assert [t.model_copy(update={"departSec": t.departSec - 1800})
            for t in trips if t.departSec >= 1800] == list(subset)
    assert Counter(t.fromPortalId for t in subset) == {
        o: n for o, n, _ in schedule.hourly(schedule.load_model(), "weekend", next_hour)}
    assert subset != demand.freeze(scene, second, 3600, 8)


def test_manual_scale_is_local():
    model = schedule.load_model()
    portal = "hce_wb_in"
    original = list(schedule.hourly(model, "weekday", 7))
    model[0]["portalScale"][portal] = .5
    scaled = list(schedule.hourly(model, "weekday", 7))
    assert scaled == [(o, n // 2 if o == portal else n, pairs) for o, n, pairs in original]


def test_reject_invalid_inputs():
    start = datetime(2026, 12, 14, tzinfo=schedule.NY)
    for args in [(start.replace(tzinfo=None), 1, 42), (start, 86401, 42),
                 (start, 0.5, 42), (start, 60, -1)]:
        with pytest.raises(ValueError):
            list(schedule.iter_releases(*args))
