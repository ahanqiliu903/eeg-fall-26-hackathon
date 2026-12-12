"""Deterministic Exit 14 requests. Run from the repo root with python -m tools.traffic.schedule."""
import argparse
import csv
from datetime import UTC, date, datetime, time, timedelta
from hashlib import sha256
from heapq import merge
import json
from pathlib import Path
from random import Random
from zoneinfo import ZoneInfo

# Uvicorn and pytest put services/sim on the import path. Support standalone use too.
try:
    from app.contracts import TripRelease
except ModuleNotFoundError as error:
    if error.name != "app":
        raise
    from services.sim.app.contracts import TripRelease

DATA = Path(__file__).resolve().parents[2] / "data/traffic"
NY = ZoneInfo("America/New_York")
CLASSES = ("passenger", "truck", "bus")


def rows(name):
    with (DATA / name).open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def load_model():
    config = json.loads((DATA / "demand_profiles.json").read_text())
    counts = {(r["source_id"], r["direction"], int(r["hour_local"])): int(r["veh_per_hour"])
              for r in rows("observed_counts.csv")}
    flows = {}
    for r in rows("peak_flows.csv"):
        origin, dest = r["origin"], r["destination"]
        mix = config["classShares"][r["mix"]]
        direction = r["adjustment"]
        peaks = []
        for i, hour in enumerate((7, 17)):
            rate = int(r[("am_veh_per_hour", "pm_veh_per_hour")[i]])
            if direction != "through":
                rate *= counts["balanced", direction, hour] / counts["base", direction, hour]
            truck, bus = mix["truck"][i], mix["bus"][i]
            if not (0 <= truck <= 1 and 0 <= bus <= 1 - truck and rate > 0):
                raise ValueError(f"Invalid flow or class shares for {origin} -> {dest}")
            peaks.append((rate, (1 - (truck + bus), truck, bus)))
        flows.setdefault(origin, []).append((dest, peaks))
    return config, flows


def hourly(model, day, hour):
    """Return integer portal requests and joint P(destination, class | origin)."""
    config, flows = model
    scale = config["demandScale"] * config["hourFactors"][day][hour]
    # Blend the two calibrated OD matrices through midday.
    pm = min(1., max(0., (hour - 9) / 6)) if day == "weekday" else .5
    for origin, destinations in flows.items():
        weights = {}
        for dest, ((am_rate, am_mix), (pm_rate, pm_mix)) in destinations:
            for cls, a, b in zip(CLASSES, am_mix, pm_mix):
                weight = (1 - pm) * am_rate * a + pm * pm_rate * b
                if weight:
                    weights[dest, cls] = weight
        total = sum(weights.values())
        count = round(total * scale * config["portalScale"].get(origin, 1))
        if not 0 <= count <= 14400:
            raise ValueError(f"Invalid hourly demand for {origin}")
        yield origin, count, {pair: w / total for pair, w in weights.items()}


def _stream(origin, count, probabilities, seed, stamp, offset, stop):
    if not count:
        return
    rng = Random(f"{seed}/{origin}/{stamp}")
    # One jittered request per slot. Draw the entire hour independently of
    # session boundaries so shorter runs reproduce slices of the same schedule.
    pairs = rng.choices(list(probabilities), weights=probabilities.values(), k=count)
    for index, (dest, cls) in enumerate(pairs):
        second = int((index + rng.uniform(.15, .85)) * 3600 / count)
        if second >= stop:
            break
        if second >= offset:
            yield second, f"{origin}.{stamp}.{index:05}", origin, dest, cls


def iter_releases(start_time: datetime, duration_sec: int, seed: int):
    if start_time.utcoffset() is None:
        raise ValueError("Provide an offset-aware start time")
    if type(duration_sec) is not int or not 0 <= duration_sec <= 86400:
        raise ValueError("Duration must be 0–86400 integer seconds")
    if type(seed) is not int or not 0 <= seed <= 2147483647:
        raise ValueError("Invalid session seed")
    model = load_model()
    start = start_time.astimezone(UTC)
    elapsed = 0
    while elapsed < duration_sec:
        instant = start + timedelta(seconds=elapsed)
        local = instant.astimezone(NY)
        day = "weekday" if local.weekday() < 5 else "weekend"
        stamp = instant.strftime("%Y%m%d%H")
        offset = local.minute * 60 + local.second
        stop = min(3600, offset + duration_sec - elapsed)
        streams = [_stream(origin, count, pairs, seed, stamp, offset, stop)
                   for origin, count, pairs in hourly(model, day, local.hour)]
        for second, key, origin, dest, cls in merge(*streams):
            yield TripRelease(id=key, departSec=elapsed + second - offset, vehicleClass=cls,
                              fromPortalId=origin, toPortalId=dest)
        elapsed += stop - offset


def main():
    parser = argparse.ArgumentParser(description="Export 24 elapsed hours from New York midnight")
    parser.add_argument("--date", type=date.fromisoformat, required=True)
    parser.add_argument("--seed", type=int, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    start = datetime.combine(args.date, time.min, NY)
    digest = sha256()
    count = 0
    with args.output.open("wb") as out:
        for trip in iter_releases(start, 86400, args.seed):
            record = json.dumps(trip.model_dump(by_alias=True), sort_keys=True, separators=(",", ":"))
            line = (record + "\n").encode()
            digest.update(line)
            out.write(line)
            count += 1
    print(f"{count} trips, SHA-256 {digest.hexdigest()}")


if __name__ == "__main__":
    main()
