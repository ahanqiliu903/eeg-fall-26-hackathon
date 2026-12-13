from collections import Counter
import csv
import json

import pytest

from tools.traffic.fifth.schedule import DATA, Plan, build_schedule, demand_hash, pilot_schedule, vehicle_hour
from tools.fifth.trips import load


def test_retained_dot_bins_make_the_reported_complete_weekday_hours():
    with (DATA / "vehicle-counts.csv").open() as extract:
        rows = list(csv.DictReader(extract))
    assert vehicle_hour(rows, "35846") == [1251, 1097, 1167, 1056, 1060]
    assert vehicle_hour(rows, "127616") == [626, 537]
    assert vehicle_hour(rows, "165394") == [251, 329]


def test_schedule_is_shared_repeatable_ordered_and_has_a_warmup():
    walk = Plan("walk", "walk", "west", "east", "crossing", 24, "crossing")
    bike = Plan("bicycle", "bike", "north", "south", "through", 12)
    bus = {"id": "test-bus", "departSec": 900, "mode": "bus"}

    schedule = build_schedule([walk, bike], [bus])
    assert schedule == build_schedule([bike, walk], [bus])
    assert demand_hash(schedule) == demand_hash(build_schedule([walk, bike], [bus]))
    assert demand_hash(schedule) != demand_hash(build_schedule([walk, bike], [bus], seed=43))
    assert len(schedule) == len({trip["id"] for trip in schedule}) == 46
    assert sum(trip["departSec"] < 900 for trip in schedule) == 9
    assert all(0 <= trip["departSec"] < 4500 for trip in schedule)
    assert bus in schedule


def test_duplicate_request_rejected():
    bus = {"id": "duplicated", "departSec": 900, "mode": "bus"}
    with pytest.raises(ValueError, match="Duplicate request"):
        build_schedule([], [bus, bus])


def test_pilot_reproduces_shared_release_file_and_retains_service():
    expected = pilot_schedule()
    recorded, fingerprint = load(DATA / "trips.json")
    assert recorded == expected
    assert fingerprint == recorded["demandSha256"]
    measured = [trip for trip in recorded["trips"] if trip["departSec"] >= 900]
    assert Counter(trip["mode"] for trip in measured) == {"bus": 128, "car": 2423, "walk": 5099, "bike": 252}
    bus = [trip for trip in measured if trip["mode"] == "bus"]
    assert len({trip["bus"]["route"] for trip in bus}) == 30
    assert any(trip["bus"]["route"] == "M2" and trip["bus"]["stops"][0]["stopId"] == "450123" for trip in bus)
    assert any(trip["bus"]["route"] == "X38" and not trip["bus"]["stops"] for trip in bus)
    service = json.loads((DATA / "bus-service.json").read_text())
    original = {(trip["route"], trip["id"]): {s["id"] for s in trip["stops"]}
                for source in service["feeds"].values() for trip in source["trips"]}
    assert all({s["stopId"] for s in trip["bus"]["stops"] + trip["bus"]["unmodeledStops"]} ==
               original[trip["bus"]["route"], trip["bus"]["tripId"]] for trip in bus)
    assert sum(trip.get("cohort") == "site65" for trip in measured) == 4249
    assert any(trip.get("crossingId") == "50.cross.north" for trip in measured)
