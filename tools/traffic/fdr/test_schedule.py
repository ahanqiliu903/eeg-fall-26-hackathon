from collections import Counter
from datetime import UTC, datetime, timedelta
import json

import pytest

from app import demand
from app.contracts import ProvenanceRecord, RoadScene, TripRelease
from . import build, schedule
from .validate import ROADS

MODEL = schedule.load_model()
# Entry lanes assumed here are the fewest the corridor offers at each portal.
LANES = {"fdr_nb_in": 2, "fdr_sb_in": 3, "brooklyn_bridge_in": 2, "brooklyn_city_in": 1,
         "manhattan_bridge_in": 2, "manhattan_city_in": 2, "williamsburg_bridge_in": 4, "williamsburg_city_in": 3, "pearl_in": 2, "houston_in": 2}


def trips(text, duration, seed=7):
    return list(schedule.iter_releases(datetime.fromisoformat(text), duration, seed))


def test_checked_in_tables_are_current():
    _, _, files = build.build()
    for name, text in files.items():
        assert (schedule.DATA / name).read_text() == text, name


def test_observations_are_complete_and_labeled():
    hours = Counter()
    for r in schedule.rows("matched_observations.csv"):
        hours[r["station"], r["date"]] += 1
        assert (r["quality"] == "observed") == (r["match"] == "matched")
        assert r["source_url"].startswith("https://data.cityofnewyork.us/")
    assert set(hours.values()) == {24}
    for record in json.loads((schedule.DATA / "provenance.json").read_text()).values():
        ref = ProvenanceRecord.model_validate(record)
        assert (ref.sourceUrl is None) == (ref.quality == "synthetic")


def test_daily_flows_match_the_fdr_counts():
    obs = build.observed()
    hours = [build.cordons(MODEL, "weekday", h) for h in range(24)]
    for station in hours[0]:
        assert sum(h[station] for h in hours) == pytest.approx(sum(obs[station, "weekday"]), rel=.06)


def test_volumes_fit_entries_and_budget():
    for day in build.DAYS:
        total = 0
        for hour in range(24):
            for origin, count, pairs in schedule.hourly(MODEL, day, hour):
                assert 0 < count <= (1500 * LANES[origin] if origin in LANES else 1100), (origin, hour)
                assert sum(pairs.values()) == pytest.approx(1)
                assert all(cls == "passenger" for _, cls in pairs)
                total += count
        assert total <= 300_000


def test_every_bridge_exchanges_traffic_with_the_fdr():
    seen = {(t.fromPortalId, t.toPortalId) for t in trips("2026-12-14T08:00:00-05:00", 1800)}
    for bridge in ("brooklyn", "manhattan", "williamsburg"):
        assert {(f"{bridge}_bridge_in", d) for d in ("fdr_nb_out", "fdr_sb_out")} & seen
        assert ("fdr_sb_in", f"{bridge}_bridge_out") in seen


@pytest.mark.parametrize("start", ["2026-12-14T07:30:00-05:00", "2026-03-08T01:30:00-05:00",
                                   "2026-11-01T01:30:00-04:00", "2026-12-11T23:30:00-05:00"])
def test_replay_slices_and_order(start):
    plan = trips(start, 5400)
    assert plan == trips(start, 5400) != trips(start, 5400, 8)
    assert all(isinstance(t, TripRelease) and t.vehicleClass == "passenger" for t in plan)
    order = [(t.departSec, t.id) for t in plan]
    assert order == sorted(order) and len({t.id for t in plan}) == len(plan)
    later = datetime.fromisoformat(start).astimezone(UTC) + timedelta(minutes=30)
    assert [t.model_copy(update={"departSec": t.departSec - 1800}) for t in plan if t.departSec >= 1800] == \
        list(schedule.iter_releases(later, 3600, 7))


def test_every_movement_is_drivable_and_every_portal_used():
    used = {(r["origin"], r["destination"]) for r in MODEL[1]}
    scene = RoadScene.model_validate_json((ROADS / "road_scene.json").read_bytes())
    routes = demand.legal_destinations(scene)
    assert all(dest in routes[origin, "passenger"] for origin, dest in used)
    assert {p for pair in used for p in pair} == {p.id for p in scene.portals}


def test_commute_directions_and_weekend():
    def entries(text):
        return Counter(t.fromPortalId for t in trips(text, 3600))
    morning, evening = entries("2026-12-14T07:00:00-05:00"), entries("2026-12-14T17:00:00-05:00")
    assert morning["manhattan_bridge_in"] > evening["manhattan_bridge_in"]
    assert evening["manhattan_city_in"] > morning["manhattan_city_in"]
    assert morning["fdr_nb_in"] > entries("2026-12-12T07:00:00-05:00")["fdr_nb_in"]


def test_reject_invalid_inputs():
    start = datetime(2026, 12, 14, tzinfo=schedule.NY)
    for args in [(start.replace(tzinfo=None), 1, 42), (start, 86401, 42), (start, .5, 42), (start, 60, -1)]:
        with pytest.raises(ValueError):
            list(schedule.iter_releases(*args))
