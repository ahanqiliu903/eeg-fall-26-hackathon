"""Deterministic FDR Drive requests. All vehicles are passenger cars."""
import csv
from datetime import UTC, datetime, timedelta
from heapq import merge
import json
from pathlib import Path

from ..schedule import NY, TripRelease, _stream

DATA = Path(__file__).resolve().parents[3] / "data/traffic/fdr_lower_manhattan"


def rows(name):
    with (DATA / name).open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def load_model():
    return json.loads((DATA / "demand_profiles.json").read_text()), rows("od_daily.csv")


def flows(model, day, hour):
    """Vehicles per hour for each origin and destination."""
    config, od = model
    result = {}
    for r in od:
        share = config["profiles"][r["profile"]][day][hour]
        rate = int(r["weekday_veh"]) * share * config["groupScale"][r["group"]]
        pair = r["origin"], r["destination"]
        if pair in result or not rate > 0:
            raise ValueError(f"Invalid or duplicate flow {pair}")
        result[pair] = rate
    return result


def hourly(model, day, hour):
    """Integer requests and P(destination, class | origin) for every origin."""
    totals = {}
    for (origin, dest), rate in flows(model, day, hour).items():
        totals.setdefault(origin, {})[dest, "passenger"] = rate
    for origin, weights in totals.items():
        total = sum(weights.values())
        yield origin, round(total), {pair: w / total for pair, w in weights.items()}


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
