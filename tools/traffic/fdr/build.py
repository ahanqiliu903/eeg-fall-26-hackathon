"""Derive hourly profiles and the portal table from the counts. python -m tools.traffic.fdr.build [--check]"""
import argparse
from collections import Counter, defaultdict
import csv
from io import StringIO
import json
from statistics import median

from .schedule import DATA, flows, hourly, rows

HOURS = range(24)
DAYS = ("weekday", "weekend")
# Share of each bridge's non-FDR traffic that is simulated. Keeps a full day within the
# engine's schedule budget while FDR and FDR-to-bridge movements stay at full volume.
GROUP_SCALE = {"fdr": 1.0, "city": 0.6}
SOUTH_OF_PIKE_NB = {"fdr_nb_in", "old_slip_in", "pearl_in", "brooklyn_bridge_in"}
LEAVES_AFTER_PIKE_NB = {"fdr_nb_out", "houston_out"}
NORTH_OF_PIKE_SB = {"fdr_sb_in", "houston_in", "williamsburg_bridge_in", "williamsburg_city_in"}
REACHES_PIKE_SB = {"wagner_out", "brooklyn_bridge_out", "fdr_sb_out", "battery_out"}


def observed():
    """Median weekday and mean weekend vehicles per hour at each station."""
    by = defaultdict(list)
    for r in rows("matched_observations.csv"):
        by[r["station"], r["day"], int(r["hour_local"])].append(int(r["vehicles"]))
    result = {}
    for station, day in {k[:2] for k in by}:
        hours = [by[station, day, h] for h in HOURS]
        result[station, day] = [median(v) if day == "weekday" else sum(v) / len(v) for v in hours]
    return result


def profiles(obs):
    """Each hour as a fraction of the weekday daily volume."""
    def own(station, weekend=None):
        week = obs[station, "weekday"]
        total = sum(week)
        rest = obs[weekend or station, "weekend"]
        base = sum(obs[weekend or station, "weekday"])
        return {"weekday": [v / total for v in week], "weekend": [v / base for v in rest]}

    result = {
        "fdr_nb": own("fdr_nb_pike"),
        "fdr_sb": own("fdr_sb_stanton"),
        "houston": own("houston_in"),
        "manhattan_out": own("manhattan_upper_out", "manhattan_upper_out_2015"),
    }
    # The two Manhattan-bound levels were counted in different years.
    levels = [obs[s, "weekday"] for s in ("manhattan_upper_in", "manhattan_lower_in")]
    total = sum(map(sum, levels))
    result["manhattan_in"] = {"weekday": [sum(v) / total for v in zip(*levels)],
                              "weekend": own("manhattan_lower_in")["weekend"]}
    # No recent complete weekend count for these bridges. Borrow FDR's weekend to weekday ratio by hour.
    both = {day: [obs["fdr_nb_pike", day][h] + obs["fdr_sb_stanton", day][h] for h in HOURS] for day in DAYS}
    for name in ("brooklyn_in", "brooklyn_out", "williamsburg_in", "williamsburg_out"):
        week = [v / sum(obs[name, "weekday"]) for v in obs[name, "weekday"]]
        result[name] = {"weekday": week,
                        "weekend": [w * b / a for w, a, b in zip(week, both["weekday"], both["weekend"])]}
    return {name: {day: [round(v, 6) for v in p[day]] for day in DAYS} for name, p in result.items()}


def cordons(model, day, hour):
    """Modeled flow past each FDR counting station."""
    result = Counter()
    for (o, d), v in flows(model, day, hour).items():
        north = d == "fdr_nb_out"
        southbound = o == "fdr_sb_in"
        for station, passes in {
            "fdr_nb_pike": o in SOUTH_OF_PIKE_NB and d in LEAVES_AFTER_PIKE_NB,
            "fdr_nb_stanton": north and o != "houston_in",
            "fdr_nb_e10": north,
            "fdr_sb_e10": southbound,
            "fdr_sb_stanton": southbound and d != "houston_out",
            "fdr_sb_pike": o in NORTH_OF_PIKE_SB and d in REACHES_PIKE_SB,
            "houston_in": north and o == "houston_in",
        }.items():
            if passes:
                result[station] += v
    return result


def portal_table(model):
    out = StringIO()
    w = csv.writer(out, lineterminator="\n")
    w.writerow(("day", "hour_local", "portal", "kind", "veh_per_hour", "quality"))
    for day in DAYS:
        for hour in HOURS:
            for origin, count, _ in hourly(model, day, hour):
                w.writerow((day, hour, origin, "entry", count, "estimated"))
            exits = Counter()
            for (_, dest), v in flows(model, day, hour).items():
                exits[dest] += v
            for dest, v in exits.items():
                w.writerow((day, hour, dest, "exit", round(v), "estimated"))
    return out.getvalue()


def build():
    obs = observed()
    config = {"timezone": "America/New_York", "quality": "estimated", "groupScale": GROUP_SCALE,
              "profiles": profiles(obs)}
    files = {"demand_profiles.json": json.dumps(config, indent=1) + "\n",
             "hourly_demand.csv": portal_table((config, rows("od_daily.csv")))}
    return obs, config, files


def report(obs, model):
    print("Weekday requests", sum(n for h in HOURS for _, n, _ in hourly(model, "weekday", h)),
          "weekend", sum(n for h in HOURS for _, n, _ in hourly(model, "weekend", h)))
    for day in DAYS:
        hours = [cordons(model, day, h) for h in HOURS]
        for s in sorted(hours[0]):
            print(f"{day} {s:15} modeled/observed  day {sum(h[s] for h in hours):6.0f}/{sum(obs[s, day]):6.0f}"
                  + "".join(f"  {h:02}h {hours[h][s]:4.0f}/{obs[s, day][h]:4.0f}" for h in (8, 12, 17)))
    for day in DAYS:
        peak = {}
        for r in csv.DictReader(StringIO(portal_table(model))):
            if r["day"] == day:
                peak[r["portal"]] = max(peak.get(r["portal"], (0, 0)), (int(r["veh_per_hour"]), int(r["hour_local"])))
        print(day, "peaks", ", ".join(f"{k} {v}@{h:02}" for k, (v, h) in sorted(peak.items())))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true", help="fail if the checked-in files are stale")
    check = parser.parse_args().check
    obs, config, files = build()
    for name, text in files.items():
        if check:
            assert (DATA / name).read_text() == text, f"Stale {name}"
        else:
            (DATA / name).write_text(text)
    report(obs, (config, rows("od_daily.csv")))
