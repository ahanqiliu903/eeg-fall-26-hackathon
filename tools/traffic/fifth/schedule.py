"""Generate the one input schedule for the two Fifth Avenue pilot layouts."""

import argparse
from collections import Counter, defaultdict
import csv
from dataclasses import dataclass
from datetime import date
import json
from pathlib import Path
from random import Random
from statistics import mean, median

from tools.fifth.trips import check, digest as demand_hash

ROOT = Path(__file__).resolve().parents[3]
DATA = ROOT / "data/traffic/fifth_avenue"
ROAD = ROOT / "data/roads/fifth_avenue"
SEED = 42
START_SEC = 16 * 3600 + 45 * 60
MEASURE_SEC = 17 * 3600
END_SEC = 18 * 3600
BUS_DWELL_SEC = 20
MTA_APPROACHES = {
    "avenue-southbound": ("fifth_n", "fifth_s"),
    "49th-westbound": ("49_e", "49_w"),
    "50th-eastbound": ("50_w", "50_e"),
}
THROUGH_EXITS = dict(MTA_APPROACHES.values()) | {"51_e": "51_w"}
# Scheduled calls present in the retained public feed and absent from the current network.
# Preserve each call separately as unmodeled. Remove IDs here as the network supplies them.
PENDING_STOPS = frozenset({"450046", "450122", "402189", "402171"})


@dataclass(frozen=True)
class Plan:
    id: str
    mode: str
    origin: str
    destination: str
    cohort: str
    requested_per_hour: int
    crossing: str | None = None


def vehicle_hour(rows: list[dict], segment_id: str) -> list[int]:
    """Keep complete weekday hours. An incomplete hour cannot become a lower total."""
    days = defaultdict(dict)
    for row in rows:
        if row["segmentid"] != segment_id or int(row["hh"]) != 17:
            continue
        day = date(int(row["yr"]), int(row["m"]), int(row["d"]))
        if day.weekday() >= 5:
            continue
        minute = int(row["mm"])
        if minute in days[day]:
            raise ValueError(f"Repeated count at {segment_id} on {day} at :{minute:02}")
        days[day][minute] = int(row["vol"])
    return [sum(bins.values()) for _, bins in sorted(days.items()) if set(bins) == {0, 15, 30, 45}]


def service_seconds(clock: str) -> int:
    hours, minutes, seconds = map(int, clock.split(":"))
    return hours * 3600 + minutes * 60 + seconds - START_SEC


def bus_requests(service: dict, modeled_stops: set[str]) -> list[dict]:
    trips = []
    for feed, source in service["feeds"].items():
        for bus in source["trips"]:
            direction = bus["movement"]
            start, end = MTA_APPROACHES[direction]
            served, unmodeled = [], []
            for stop in bus["stops"]:
                stop_id = stop["id"]
                visit = {
                    "stopId": stop_id,
                    "scheduledArrivalSec": service_seconds(stop["arrival"]),
                    "scheduledDepartureSec": service_seconds(stop["departure"]),
                }
                if stop_id in modeled_stops:
                    served.append({**visit, "dwellSec": BUS_DWELL_SEC})
                elif stop_id in PENDING_STOPS:
                    unmodeled.append(visit)
                else:
                    raise ValueError(f"No network feature for GTFS stop {stop_id}")
            depart = bus["entryTime"] - START_SEC
            stops_at_50th = [s for s in served + unmodeled if s["stopId"] in {"450123", "402171"}]
            # Without a local scheduled call at 50th, the only retained timing is estimated portal entry.
            reference = stops_at_50th[0]["scheduledArrivalSec"] if stops_at_50th else depart
            trips.append({
                "id": f"bus.{len(trips) + 1:04d}", "mode": "bus", "departSec": depart,
                "fromPortalId": start, "toPortalId": end, "sourceId": f"mta-{feed}",
                "bus": {
                    "route": bus["route"], "tripId": bus["id"], "direction": direction,
                    "serviceDate": service["serviceDate"], "scheduledSec": reference,
                    "scheduleReference": "50th-stop" if stops_at_50th else "boundary-entry-estimate",
                    "stops": served, "unmodeledStops": unmodeled,
                },
            })
    return trips


def release_times(count: int, start: int, end: int, rng: Random) -> list[int]:
    if count < 0 or end <= start:
        raise ValueError("The release count and period are invalid")
    if count == 0:
        return []
    interval = (end - start) / count
    return [start + int((index + rng.random()) * interval) for index in range(count)]


def build_schedule(plans: list[Plan], buses: list[dict], seed: int = SEED) -> list[dict]:
    if len({plan.id for plan in plans}) != len(plans):
        raise ValueError("Trip plans require unique IDs")
    rng = Random(seed)
    trips = list(buses)
    for plan in sorted(plans, key=lambda plan: plan.id):
        if plan.mode not in {"walk", "bike", "car"} or plan.origin == plan.destination:
            raise ValueError(f"Invalid plan {plan.id}")
        count = plan.requested_per_hour
        desired = release_times(round(count / 4), START_SEC, MEASURE_SEC, rng)
        desired += release_times(count, MEASURE_SEC, END_SEC, rng)
        for index, local_sec in enumerate(desired, 1):
            trip = {
                "id": f"{plan.id}.{index:05d}",
                "mode": plan.mode,
                "departSec": local_sec - START_SEC,
                "fromPortalId": plan.origin,
                "toPortalId": plan.destination,
                "cohort": plan.cohort,
            }
            if plan.crossing:
                trip["crossingId"] = plan.crossing
            trips.append(trip)
    ids = Counter(trip["id"] for trip in trips)
    if len(ids) != len(trips):
        raise ValueError("Duplicate request IDs")
    if any(not 0 <= trip["departSec"] < END_SEC - START_SEC for trip in trips):
        raise ValueError("Release outside the modeled period")
    return sorted(trips, key=lambda trip: (trip["departSec"], trip["id"]))


def allocate(count: int, paths: list[tuple[str, str]]) -> list[tuple[str, str, int]]:
    quota, remainder = divmod(count, len(paths))
    return [(start, end, quota + (index < remainder)) for index, (start, end) in enumerate(paths)]


def walk_plans(site65: int) -> list[Plan]:
    through = [("walk_fifth_nw", "walk_fifth_sw"), ("walk_fifth_ne", "walk_fifth_se")]
    cross = [("walk_50_wn", "walk_50_en")]
    local = [
        ("walk_fifth_sw", "door_channel_gardens"), ("walk_fifth_se", "door_saks"),
        ("walk_50_en", "door_cathedral"), ("walk_50_wn", "door_atlas_court"),
    ]
    plans = []
    # The absent side, directional, local, and cross-avenue splits are modeled assumptions.
    for cohort, hourly, links, crossing in (
        ("site65", site65, through, None),
        ("50th-crossing", round(site65 / 10), cross, "50.cross.north"),
        ("midblock-access", round(site65 / 10), local, None),
    ):
        directed = links + [(end, start) for start, end in links]
        for i, (start, end, count) in enumerate(allocate(hourly, directed)):
            plans.append(Plan(f"walk.{cohort}.{i}", "walk", start, end, cohort, count, crossing))
    return plans


def car_plans(counts: dict[str, int], legal: dict[str, list], buses: list[dict]) -> list[Plan]:
    approach_bus_totals = Counter(t["fromPortalId"] for t in buses if t["departSec"] >= MEASURE_SEC - START_SEC)
    plans = []
    for origin, volume in counts.items():
        through = THROUGH_EXITS[origin]
        turns = sorted({m["toPortalId"] for m in legal["movements"]
                        if m["fromPortalId"] == origin and m["toPortalId"] != through and "car" in m["modes"]})
        cars = volume - approach_bus_totals[origin]
        if cars < 0:
            raise ValueError(f"More buses than the all-vehicle estimate at {origin}")
        turn_total = round(cars / 10) if turns else 0
        plans.append(Plan(f"car.{origin}.through", "car", origin, through, "through", cars - turn_total))
        if turns:
            for start, stop, count in allocate(turn_total, [(origin, stop) for stop in turns]):
                plans.append(Plan(f"car.{origin}.{stop}", "car", start, stop, "turn", count))
    return plans


def pilot_schedule() -> dict:
    service = json.loads((DATA / "bus-service.json").read_text())
    features = json.loads((ROAD / "features.json").read_text())
    movements = json.loads((ROAD / "movements.json").read_text())
    with (DATA / "vehicle-counts.csv").open() as source:
        rows = list(csv.DictReader(source))
    buses = bus_requests(service, {s["id"] for s in features["stops"]})
    westbound = round(mean(vehicle_hour(rows, "127616")))
    counts = {
        "fifth_n": round(median(vehicle_hour(rows, "35846"))),
        "49_e": westbound,
        "50_w": round(mean(vehicle_hour(rows, "165394"))),
        "51_e": westbound,
    }
    plans = walk_plans(12747 // 3)
    plans.append(Plan("bike.fifth.through", "bike", "fifth_n", "fifth_s", "through", round(1800 * .14)))
    plans.extend(car_plans(counts, movements, buses))
    trips = build_schedule(plans, buses)
    schedule = {
        "format": 1, "basis": "estimated", "seed": SEED,
        "clockStartISO": service["serviceDate"] + "T16:45:00-04:00",
        "warmupSec": MEASURE_SEC - START_SEC, "measuredSec": [MEASURE_SEC - START_SEC, END_SEC - START_SEC],
        "trips": trips, "demandSha256": demand_hash(trips),
    }
    if errors := check(schedule):
        raise ValueError("\n".join(errors))
    return schedule


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=DATA / "trips.json")
    args = parser.parse_args()
    schedule = pilot_schedule()
    args.output.write_text(json.dumps(schedule, indent=2) + "\n")
    print(schedule["demandSha256"])


if __name__ == "__main__":
    main()
