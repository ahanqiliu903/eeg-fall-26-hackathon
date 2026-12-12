"""Audit traffic inputs and rebuild or check the derived probability tables."""
import argparse
from collections import Counter
import csv
from datetime import datetime
from io import StringIO
import json
from math import isclose, isfinite
from urllib.parse import urlparse

from app import demand
from app.contracts import ProvenanceRecord, RoadScene
from .schedule import CLASSES, DATA, NY, hourly, iter_releases, load_model, rows


def check_sources():
    sources = {r["source_id"]: r for r in rows("sources.csv")}
    for r in sources.values():
        url = urlparse(r["source_url"])
        assert all(r.values()) and url.scheme == "https" and url.hostname in {"www.njta.gov", "nj.gov"}
    for name, record in json.loads((DATA / "provenance.json").read_text()).items():
        ref = ProvenanceRecord.model_validate(record)
        if ref.quality == "synthetic":
            assert ref.sourceUrl is None
        elif name in sources:
            assert str(ref.sourceUrl) == sources[name]["source_url"]
            assert ref.quality == sources[name]["quality"]
    counts = {}
    for r in rows("observed_counts.csv"):
        source = sources[r["source_id"]]
        assert source["unit"] == "veh/h" and source["year"] == r["year"]
        assert source["quality"] == r["quality"] and int(r["veh_per_hour"]) > 0
        key = r["source_id"], r["direction"], int(r["hour_local"])
        assert key not in counts
        counts[key] = int(r["veh_per_hour"])
    assert set(counts) == {(s, d, h) for s in ("toll", "base", "balanced")
                           for d in ("EB", "WB") for h in (7, 17)}
    return counts


def tables(scene):
    counts = check_sources()
    model = load_model()
    config, flows = model
    assert config["sceneVersion"] == scene.version and config["timezone"] == NY.key
    assert config["quality"] == "estimated"
    lanes = {p.id: len(p.laneIds) for p in scene.portals if p.kind == "entry"}
    assert flows.keys() == lanes.keys() and config["portalScale"].keys() <= flows.keys()
    for scale in [config["demandScale"], *config["portalScale"].values()]:
        assert isfinite(scale) and scale > 0
    routes = demand.legal_destinations(scene)
    seen = set()
    base = Counter()
    for r in rows("peak_flows.csv"):
        origin, dest = r["origin"], r["destination"]
        assert (origin, dest) not in seen
        seen.add((origin, dest))
        assert r["adjustment"] in ("EB", "WB", "through")
        if origin == "hce_wb_in" or dest == "hce_eb_out":
            direction = "EB" if dest == "hce_eb_out" else "WB"
            assert r["adjustment"] == direction
            for h, period in [(7, "am"), (17, "pm")]:
                base["base", direction, h] += int(r[period + "_veh_per_hour"])
    assert all(counts[k] == value for k, value in base.items())

    portals, od = StringIO(), StringIO()
    entries = csv.writer(portals, lineterminator="\n")
    pairs = csv.writer(od, lineterminator="\n")
    entries.writerow(["day", "hour_local", "origin", "veh_per_hour", "p_entry", "p_hour_given_origin",
                      *CLASSES, "quality"])
    pairs.writerow(["day", "hour_local", "origin", "destination", "expected_veh_per_hour",
                    "p_destination_given_origin", *CLASSES, "quality"])
    for day in ("weekday", "weekend"):
        factors = config["hourFactors"][day]
        assert len(factors) == 24 and all(0 < f <= 1 for f in factors)
        hours = [list(hourly(model, day, h)) for h in range(24)]
        totals = Counter()
        for hour in hours:
            for origin, n, _ in hour:
                totals[origin] += n
        assert totals.total() <= demand.MAX_TRIPS
        normalized = Counter()
        for h, hour in enumerate(hours):
            volume = sum(n for _, n, _ in hour)
            for origin, n, joint in hour:
                assert 0 < n <= 1800 * lanes[origin], (origin, h, n)
                assert isclose(sum(joint.values()), 1)
                by_dest = {}
                mix = Counter()
                for (dest, cls), p in joint.items():
                    assert 0 < p <= 1 and dest in routes[origin, cls], (origin, dest, cls)
                    by_dest.setdefault(dest, Counter())[cls] = p
                    mix[cls] += p
                normalized[origin] += n / totals[origin]
                entries.writerow([day, h, origin, n, round(n / volume, 10), round(n / totals[origin], 10),
                                  *(round(mix[c], 10) for c in CLASSES), "estimated"])
                for dest, weights in by_dest.items():
                    prob = weights.total()
                    pairs.writerow([day, h, origin, dest, round(n * prob, 8), round(prob, 10),
                                    *(round(weights[c] / prob, 10) for c in CLASSES), "estimated"])
        assert all(isclose(value, 1) for value in normalized.values())
    return {"portal_demand.csv": portals.getvalue(), "od_flows.csv": od.getvalue()}


def validate(write=False):
    scene = RoadScene.model_validate_json((DATA.parent / "roads/road_scene.json").read_bytes())
    for name, contents in tables(scene).items():
        if write:
            (DATA / name).write_text(contents)
        else:
            assert (DATA / name).read_text() == contents, f"Stale {name}, regenerate with --write"


def check_spacing():
    # Inspect actual integer-second arrivals, including hour boundaries.
    for day, kind in [(14, "weekday"), (12, "weekend")]:
        start = datetime(2026, 12, day, tzinfo=NY)
        expected = {(int(r["hour_local"]), r["origin"]): int(r["veh_per_hour"])
                    for r in rows("portal_demand.csv") if r["day"] == kind}
        actual = Counter()
        previous = {}
        for trip in iter_releases(start, 86400, 42):
            origin, t = trip.fromPortalId, trip.departSec
            key = t // 3600, origin
            actual[key] += 1
            if origin in previous:
                last = previous[origin]
                gap = 3600 / expected[key]
                prior = 3600 / expected[last // 3600, origin]
                assert .15 * (gap + prior) - 1 <= t - last <= .85 * (gap + prior) + 1
            previous[origin] = t
        assert actual == expected
        print(kind, actual.total(), "requests across", len(previous), "entries")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true", help="regenerate derived CSVs")
    validate(parser.parse_args().write)
    check_spacing()
