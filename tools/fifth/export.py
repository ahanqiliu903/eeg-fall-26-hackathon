"""Compare the two layouts and write the files the browser plays.

    uv run python -m tools.fifth.export sample
    uv run python -m tools.fifth.export pilot [--film-start 1800]
"""

import argparse
from collections import defaultdict
import hashlib
import json
from pathlib import Path
import statistics

from . import demo_trips, signals, trips as trip_file
from .features import ASSUMPTIONS, features, layout_file
from .network import ROOT, stop_line
from .simulate import TYPES, ledger, simulate
from .street import CROSS, LAYOUTS, to_map

PUBLIC = ROOT / "apps/web/public/fifth"
TRIPS = ROOT / "data/traffic/fifth_avenue/trips.json"
CHECKS = ROOT / "docs/fifth/CHECKS.md"
VERSION = "fifth-export-3"
PAIR = tuple(LAYOUTS)
VIEW = "50"
# Registered in docs/fifth/CHECKS.md before any real result existed.
CROSSING = "50.cross.north"
THROUGH = ("fifth_n", "fifth_s")
OPENING = 300  # seconds into the measured hour, 5:05 p.m.


def delta(values):
    return [values[0], *(b - a for a, b in zip(values, values[1:]))]


def unwrap(angles):
    """Turn by the short way round, so playback never spins."""
    out = [angles[0]]
    for a in angles[1:]:
        out.append(out[-1] + (a - out[-1] + 180) % 360 - 180)
    return out


def replay(run, trips, demand, film):
    start, stop = film
    layout = run["layout"]
    file, heads = layout_file(layout)
    watch = run["watch"]
    lights = {}
    for key, (name, link) in heads.items():
        changes = []
        for t in range(int(stop - start)):
            state = watch.aspect(name, link, start + t)
            if not changes or changes[-1][1] != state:
                changes.append([t, state])
        lights[key] = changes
    by_id = {t["id"]: t for t in trips}
    actors = []
    for key, frames in watch.frames.items():
        trip, seconds = by_id[key], sorted(frames)
        if seconds[-1] - seconds[0] + 1 != len(seconds):
            raise ValueError(f"{key} has a gap in its positions")
        kind = TYPES[trip["mode"]]
        path = [frames[s] for s in seconds]
        actors.append(dict(
            id=key, mode=trip["mode"], lengthM=float(kind["length"]), widthM=float(kind["width"]),
            route=trip.get("bus", {}).get("route"), start=seconds[0],
            x=delta([round(p[0] * 100) for p in path]), y=delta([round(p[1] * 100) for p in path]),
            yaw=delta([round(a) for a in unwrap([p[2] for p in path])])))
    return file, dict(
        format=1, layout=layout, demandSha256=demand, networkSha256=file["networkSha256"], signalsSha256=file["signalsSha256"],
        startSec=start, durationSec=stop - start, stepSec=1, signals=lights, actors=sorted(actors, key=lambda a: a["id"]))


def outcomes(run, trips, window):
    """Values per traveler, so the two layouts can be matched person by person."""
    out = defaultdict(dict)
    watch, info = run["watch"], run["info"]
    halted = defaultdict(float)
    for h in run["halts"]:
        halted[h["id"]] += h["ended"] - h["started"]
    assigned = {t["id"] for t in trips if t.get("crossingId") == CROSSING}
    for t in trips:
        key, mode = t["id"], t["mode"]
        if not window[0] <= t["departSec"] < window[1]:
            continue
        # Counts once the crossing is completed. The made-up sample assigns nobody, so there it is whoever crosses.
        if key in assigned or (mode == "walk" and not assigned):
            for crossing, _, _, finished, stood in watch.walks.get(key, []):
                if finished is not None and crossing == CROSSING:
                    out["walk.crossing_wait"][key] = stood
        done = info.get(key)
        if not done or done["arrive"] < 0 or done["vaporized"]:
            continue
        # Waiting to enter counts. A jam outside the map is still a delay.
        out[f"{mode}.trip_time"][key] = done["arrive"] - t["departSec"]
        if mode == "bike":
            # Registered as time on the street, so the wait to enter is kept apart.
            del out["bike.trip_time"][key]
            if (t["fromPortalId"], t["toPortalId"]) == THROUGH:
                out["bike.trip_time"][key] = done["arrive"] - done["depart"]
                out["bike.entry_wait"][key] = done["depart"] - t["departSec"]
        if mode != "walk":
            stood = sum(watch.stopped[key].values())
            if mode == "bike":
                out["bike.stopped"][key] = stood
            if mode == "bus":
                out["bus.dwell"][key] = halted[key]
                out["bus.other_delay"][key] = max(0.0, stood - halted[key])
    return out


def halves(values):
    return [round(statistics.quantiles(values, n=4)[0], 1), round(statistics.quantiles(values, n=4)[2], 1)] if len(values) > 3 else None


# The two medians are the registered results. The difference of two medians can point the other way from what most
# travelers saw, so each comes with the average change per matched traveler. Everything else is a mean.
MEASURES = [
    ("walk.crossing_wait", "walk", "Wait to cross Fifth Avenue at 50th Street", "median", ["signal_timing", "walk_sides"]),
    ("walk.crossing_wait.mean", "walk", "Average wait to cross Fifth Avenue at 50th Street", "mean", ["signal_timing", "walk_sides"]),
    ("walk.trip_time", "walk", "Walking trip time", "mean", ["signal_timing", "no_midblock", "walk_sides"]),
    ("bike.trip_time", "bike", "Bike trip time along Fifth", "median", ["signal_timing", "turn_conflict"]),
    ("bike.trip_time.mean", "bike", "Average bike trip time along Fifth", "mean", ["signal_timing", "turn_conflict"]),
    ("bike.entry_wait", "bike", "Wait before a bike could enter the street", "mean", ["boundary"]),
    ("bike.stopped", "bike", "Time a cyclist stands still", "mean", ["signal_timing", "turn_conflict"]),
    ("bus.trip_time", "bus", "Bus trip time", "mean", ["stops_kept", "signal_timing"]),
    ("bus.dwell", "bus", "Time buses spend at stops", "mean", ["stops_kept"]),
    ("bus.other_delay", "bus", "Time buses stand still away from stops", "mean", ["signal_timing", "stops_kept"]),
    ("car.trip_time", "car", "Car trip time", "mean", ["boundary", "signal_timing"]),
    ("taxi.trip_time", "taxi", "Taxi trip time", "mean", ["boundary", "signal_timing"]),
]


def compare(runs, trips, window, cutoff, seeds=1):
    """`runs` maps a layout to its run. Only travelers who finished in both are compared."""
    results = []

    def fact(key, label, pair, why):
        results.append(dict(id=key, mode="walk", kind="design_fact", label=label, unit="ft", statistic="fixed",
                            existing=dict(value=pair[0], n=0, spread=None), proposal=dict(value=pair[1], n=0, spread=None),
                            difference=round(pair[1] - pair[0], 1), matched=None, windowSec=None, seeds=0, status="design", assumptionIds=why))

    feet = {l: {k: [s.feet for s in LAYOUTS[l] if s.kind == k] for k in ("walk", "bus", "general", "bike")} for l in PAIR}
    fact("walk.clear_width", "Clear walking path, each side", [feet[l]["walk"][0] for l in PAIR], [])
    fact("walk.crossing_distance", "Roadway to cross on Fifth Avenue",
         [round(sum(sum(feet[l][k]) for k in ("bus", "general", "bike")), 1) for l in PAIR], ["bike_lane_width", "lanes_2026"])
    both = {l: outcomes(runs[l], trips, window) for l in PAIR}
    for key, mode, label, how, why in MEASURES:
        a, b = (both[l].get(key.removesuffix(".mean"), {}) for l in PAIR)
        shared = sorted(a.keys() & b.keys(), key=str)
        columns = [[side[k] for k in shared] for side in (a, b)]
        pick = statistics.median if how == "median" else statistics.fmean
        values = [round(pick(c), 1) if c else None for c in columns]
        results.append(dict(
            id=key, mode=mode, kind="simulated", label=label, unit="s", statistic=how,
            existing=dict(value=values[0], n=len(a), spread=halves(columns[0])), proposal=dict(value=values[1], n=len(b), spread=halves(columns[1])),
            difference=round(pick(columns[1]) - pick(columns[0]), 1) if shared else None, matched=len(shared), windowSec=list(window), seeds=seeds,
            status="illustrative", assumptionIds=why))
    for key, label, unit, why in (("car.queue", "Longest line of vehicles before 50th Street", "m", ["boundary", "signal_timing", "turns_signs"]),
                                  ("car.blocked_green", "Green time lost because the next block was full", "s", ["boundary", "signal_timing"])):
        pair = []
        for l in PAIR:
            watch = runs[l]["watch"]
            if unit == "m":
                general = [f"A51_{i}" for i, s in enumerate(s for s in LAYOUTS[l] if s.kind in ("bus", "general")) if s.kind == "general"]
                pair.append(max([back for lane in general for t, back in watch.queue_log[lane] if window[0] <= t < window[1]], default=0.0))
            else:
                pair.append(float(sum(window[0] <= b[0] < window[1] for b in watch.blocked)))
        results.append(dict(
            id=key, mode="car", kind="simulated", label=label, unit=unit, statistic="max" if unit == "m" else "total",
            existing=dict(value=round(pair[0], 1), n=0, spread=None), proposal=dict(value=round(pair[1], 1), n=0, spread=None),
            difference=round(pair[1] - pair[0], 1), matched=None, windowSec=list(window), seeds=seeds, status="illustrative", assumptionIds=why))
    return results


WALKING = dict(id="walk_sides", basis="assumed", sourceUrl=None, affects=["walk.trip_time", "walk.crossing_wait"],
               text="Walkers leave about a third of the sidewalk to people coming the other way, in both layouts. Without this the simulator's walkers lock together at corners.")


def missing_stops(trips):
    """Scheduled calls the trip file says this street does not have."""
    calls = [s["stopId"] for t in trips for s in t.get("bus", {}).get("unmodeledStops", [])]
    if not calls:
        return []
    return [dict(id="stops_missing", basis="assumed", sourceUrl=None, affects=["bus.trip_time", "bus.dwell"],
                 text=f"{len(calls)} scheduled bus calls at stops {', '.join(sorted(set(calls)))} are not modelled. Those buses pass without stopping, in both layouts.")]


def save(path, data):
    raw = (json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n").encode()
    path.write_bytes(raw)
    return hashlib.sha256(raw).hexdigest()


def refuse_gridlock(run):
    """A few people squeeze past each other in every run. Hundreds stuck is the walking model failing, not the street."""
    jams = run["stderr"].count("is jammed on edge")
    if jams > 50:
        raise RuntimeError(f"Walkers locked together in the {run['layout']} run ({jams} warnings). Its times mean nothing.")


def publish(name, data, demand, film, cutoff, basis):
    trips, seed, window = data["trips"], data["seed"], data["measuredSec"]
    runs = {l: simulate(l, trips, seed, cutoff, film) for l in PAIR}
    for l in PAIR:
        refuse_gridlock(runs[l])
    folder = PUBLIC / name
    folder.mkdir(parents=True, exist_ok=True)
    layouts = {}
    for l in PAIR:
        file, recorded = replay(runs[l], trips, demand, film)
        layouts[l] = dict(
            layoutFile=f"{l}.layout.json", replayFile=f"{l}.replay.json", demandSha256=demand, networkSha256=file["networkSha256"],
            signalsSha256=file["signalsSha256"], layoutFileSha256=save(folder / f"{l}.layout.json", file),
            replayFileSha256=save(folder / f"{l}.replay.json", recorded), ledger=ledger(runs[l], trips), exceptions=runs[l]["exceptions"])
    east, north = to_map(stop_line(VIEW, -1), 0)
    back = to_map(stop_line(VIEW, -1) + 62, -34)
    manifest = dict(
        format=1, id=f"fifth-{name}", extent="49th–51st", demandBasis=basis, clockStartISO=data["clockStartISO"],
        sumoVersion="1.29.0", exporterVersion=VERSION, seed=seed, warmupSec=data["warmupSec"], measuredSec=window, cutoffSec=cutoff,
        view=dict(intersectionId=VIEW, name="Fifth Avenue and 50th Street", camera=[*(round(c, 2) for c in back), 46.0],
                  target=[round(east, 2), round(north, 2), 0.0]),
        layouts=layouts, results=compare(runs, trips, window, cutoff), assumptions=ASSUMPTIONS + [WALKING] + missing_stops(trips))
    save(folder / "manifest.json", manifest)
    return runs, manifest


def main():
    ask = argparse.ArgumentParser()
    ask.add_argument("name", choices=["sample", "pilot"])
    ask.add_argument("--film-start", type=int)
    ask.add_argument("--film-seconds", type=int, default=300)
    ask.add_argument("--drain", type=int, default=900)
    args = ask.parse_args()
    if args.name == "sample":
        trips = demo_trips.trips(900)
        data = dict(trips=trips, seed=7, warmupSec=300, measuredSec=[300, 900], clockStartISO="2026-10-14T16:55:00-04:00")
        _, manifest = publish("sample", data, trip_file.digest(trips), (420, 600), 1500, "illustrative")
    else:
        if not CHECKS.exists():
            raise SystemExit("docs/fifth/CHECKS.md must exist before real results do. Agent 2 writes it.")
        data, demand = trip_file.load(TRIPS)
        start = args.film_start if args.film_start is not None else data["measuredSec"][0] + OPENING
        _, manifest = publish("pilot", data, demand, (start, start + args.film_seconds), data["measuredSec"][1] + args.drain, data["basis"])
    for r in manifest["results"]:
        print(f"{r['id']:24} {r['existing']['value']!s:>8} {r['proposal']['value']!s:>8} {r['difference']!s:>8} {r['unit']:3} matched {r['matched']}")


if __name__ == "__main__":
    main()
