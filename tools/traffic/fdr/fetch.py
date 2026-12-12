"""Download the selected public counts. Run from the repo root: python -m tools.traffic.fdr.fetch

Only fixed station/date pairs chosen by hand after checking location and direction.
Uses curl so certificates are checked against the system trust store.
"""
from collections import Counter, defaultdict
import csv
from datetime import date
import json
from pathlib import Path
import subprocess
from urllib.parse import urlencode

DATA = Path(__file__).resolve().parents[3] / "data/traffic/fdr_lower_manhattan"
NYC = "https://data.cityofnewyork.us/resource"
RECENT, HISTORICAL, SPEEDS = f"{NYC}/7ym2-wayt.json", f"{NYC}/btm5-ppia.json", f"{NYC}/i4gi-tjb9.json"
AADT = "https://data.ny.gov/resource/6amx-2pbv.json"
FDR_DAYS = "2014-10-04 2014-10-05 2014-10-07 2014-10-08 2014-10-09"

# station: dataset, segment, coded direction, dates, where, how certain the match is
STATIONS = {
    "fdr_nb_pike": (HISTORICAL, "240867", "NB", FDR_DAYS, "FDR Drive, Pike Slip to Rutgers Slip", "matched"),
    "fdr_sb_pike": (HISTORICAL, "240881", "SB", FDR_DAYS, "FDR Drive, Pike Slip to Rutgers Slip", "matched"),
    "fdr_nb_stanton": (HISTORICAL, "136049", "NB", FDR_DAYS, "FDR Drive, Stanton St to E Houston St", "matched"),
    "fdr_sb_stanton": (HISTORICAL, "34669", "SB", FDR_DAYS, "FDR Drive, Stanton St to E Houston St", "matched"),
    "fdr_nb_e10": (HISTORICAL, "9014764", "NB", FDR_DAYS, "FDR Drive, E 10 St to E 13 St (north of the map)", "matched"),
    "fdr_sb_e10": (HISTORICAL, "9009662", "SB", FDR_DAYS, "FDR Drive, E 10 St to E 13 St (north of the map)", "matched"),
    "houston_in": (RECENT, "34686", "NB", "2014-07-05 2014-07-06 2014-07-08 2014-07-09",
                   "E Houston St entrance to FDR Drive north (week after July 4)", "matched"),
    "brooklyn_in": (RECENT, "9014216", "NB", "2025-11-05 2025-11-06 2025-11-18", "Brooklyn Bridge, Manhattan-bound", "matched"),
    "brooklyn_out": (RECENT, "9014212", "SB", "2025-11-05 2025-11-06 2025-11-18", "Brooklyn Bridge, Brooklyn-bound", "matched"),
    "williamsburg_in": (RECENT, "252704", "WB", "2025-10-28 2025-10-29 2025-10-30", "Williamsburg Bridge approach, Manhattan-bound", "matched"),
    "williamsburg_out": (RECENT, "252708", "EB", "2025-10-28 2025-10-29", "Williamsburg Bridge approach, Brooklyn-bound", "matched"),
    "manhattan_upper_in": (RECENT, "9009104", "NB", "2024-10-30 2024-10-31", "Manhattan Bridge upper level, Manhattan-bound", "matched"),
    "manhattan_upper_out": (RECENT, "249325", "SB", "2024-10-30 2024-10-31", "Manhattan Bridge upper level, Brooklyn-bound", "matched"),
    "manhattan_upper_out_2015": (HISTORICAL, "249325", "SB", "2015-10-13 2015-10-14 2015-10-15 2015-10-17 2015-10-18",
                                 "Manhattan Bridge upper level, Brooklyn-bound", "matched"),
    "manhattan_lower_in": (RECENT, "9009102", "EW", "2017-10-12 2017-10-14 2017-10-15 2017-10-17 2017-10-18",
                           "Manhattan Bridge lower level. Coded EW; the 2015 count codes the same segment NB (Manhattan-bound)", "matched"),
    # Two ramp counts whose location or direction code is ambiguous. Cross-checks and shape only.
    "ramp_162394": (RECENT, "162394", "NB", "2012-05-09 2012-05-10 2012-05-12 2012-05-13 2012-05-15",
                    "FDR NB entrance ramps by the Brooklyn Bridge. Point lies between the bridge ramp (1 m) and Pearl St ramp (9 m)", "ambiguous"),
    "ramp_137420": (RECENT, "137420", "WB", "2014-07-08 2014-07-09",
                    "Point lies on the Brooklyn Bridge to FDR North ramp, but the direction code says WB. Closed overnight", "ambiguous"),
}
AADT_STATIONS = ("40900", "40901", "40902", "41138", "41191", "41235")
LINKS = {"4616328": ("NB", "FDR N Catherine Slip - 25th St"), "4616333": ("SB", "FDR S 25th St - Catherine Slip")}
SPEED_DAY = "2026-12-08"


def get(url, **params):
    link = url + "?" + urlencode({"$" + k: v for k, v in params.items()})
    body = subprocess.run(["curl", "-sS", "--fail", "--proto", "=https", "--max-time", "180",
                           "--max-filesize", "40000000", link], check=True, capture_output=True).stdout
    return json.loads(body), link


def write(name, header, rows):
    with (DATA / name).open("w", newline="") as f:
        out = csv.writer(f, lineterminator="\n")
        out.writerow(header)
        out.writerows(rows)
    print(name, len(rows))


def counts():
    rows = []
    for key, (url, segment, direction, days, where, match) in STATIONS.items():
        where_sql = f"segmentid='{segment}' AND direction='{direction}'"
        data, link = get(url, where=where_sql, limit=50000)
        totals = defaultdict(Counter)
        for r in data:
            if url == RECENT:
                totals[f"{int(r['yr'])}-{int(r['m']):02}-{int(r['d']):02}"][int(r["hh"])] += int(float(r["vol"]))
            else:
                hours = [k for k in r if k.startswith("_")]  # the dataset lists them from midnight
                if len(hours) == 24:
                    totals[r["date"][:10]].update({h: int(float(r[k])) for h, k in enumerate(hours)})
        for day in days.split():
            hours = totals[day]
            if len(hours) != 24:
                raise ValueError(f"Incomplete day {key} {day}")
            kind = "weekday" if date.fromisoformat(day).weekday() < 5 else "weekend"
            rows += [(key, segment, direction, where, day, kind, h, hours[h], match,
                      "observed" if match == "matched" else "estimated", link) for h in range(24)]
    write("matched_observations.csv", ("station", "segment_id", "coded_direction", "location", "date", "day",
                                       "hour_local", "vehicles", "match", "quality", "source_url"), rows)


def annual():
    ids = ",".join(f"'{i}'" for i in AADT_STATIONS)
    data, link = get(AADT, where=f"station_id in({ids}) AND aadt_year='2019'", order="station_id")
    write("annual_counts.csv", ("station_id", "road", "from", "to", "year", "aadt_two_way", "quality", "source_url"),
          [(r["station_id"], r["road_name"], r["beginning_description"], r["ending_description"], r["aadt_year"],
            int(float(r["count"])), "estimated", link) for r in data])


def speeds():
    rows = []
    for link_id, (direction, name) in LINKS.items():
        data, link = get(SPEEDS, select="speed,data_as_of", limit=5000,
                         where=f"link_id='{link_id}' AND data_as_of between '{SPEED_DAY}T00:00:00' and '{SPEED_DAY}T23:59:59'")
        by_hour = defaultdict(list)
        for r in data:
            if float(r["speed"]) > 0:
                by_hour[int(r["data_as_of"][11:13])].append(float(r["speed"]))
        rows += [(link_id, name, direction, SPEED_DAY, h, round(sum(v) / len(v), 1), len(v), "observed", link)
                 for h, v in sorted(by_hour.items())]
    write("link_speeds.csv", ("link_id", "link", "direction", "date", "hour_local", "mean_mph", "samples",
                              "quality", "source_url"), rows)


if __name__ == "__main__":
    DATA.mkdir(parents=True, exist_ok=True)
    counts()
    annual()
    speeds()
