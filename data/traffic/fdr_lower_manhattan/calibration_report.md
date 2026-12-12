# FDR Drive demand: sources, method and limits

**Status: estimated.** Public counts constrain the volumes. The split between entries and exits is modeled.
This is not a forecast, and it does not describe real December 2026 traffic.

## What was measured

Every count is in `matched_observations.csv` with its segment, direction, date and query URL.

| Place | Dates | Weekday vehicles per day |
| --- | --- | --- |
| FDR at Pike Slip | Oct 7–9, 2014 | 52,700 north, 50,500 south |
| FDR at Stanton St | Oct 7–9, 2014 | 50,800 north, 61,700 south |
| FDR at E 10 St, just north of the map | Oct 7–9, 2014 | 66,800 north, 72,200 south |
| E Houston St entrance to FDR north | Jul 8–9, 2014 | 14,000 |
| Brooklyn Bridge | Nov 5, 6 and 18, 2025 | 48,800 to Manhattan, 56,100 to Brooklyn |
| Williamsburg Bridge | Oct 28–30, 2025 | 40,800 to Manhattan, 43,300 to Brooklyn |
| Manhattan Bridge, upper level | Oct 30–31, 2024 | 16,900 to Manhattan, 35,100 to Brooklyn |
| Manhattan Bridge, lower level | Oct 12, 17 and 18, 2017 | 20,800 to Manhattan |

Two counts by the Brooklyn Bridge ramps are marked `ambiguous`: one sits between two ramps, and the other has
a direction code that contradicts its location. They only informed the size of the ramp flows.
NYSDOT's 2019 annual estimate (`annual_counts.csv`) gives 50,471 vehicles a day, both directions, south of the bridge.

## Method

1. `od_daily.csv` lists weekday volume for each entry and exit pair, balanced by hand so flows add up at every
   count station. `basis` says what supports each row. Rows marked `assumed` are illustrative.
2. Hourly shapes come from the counts: median of weekdays, mean of weekend days, separately by direction.
   Brooklyn and Williamsburg Bridge weekends have no recent full count, so they borrow the FDR's
   weekend-to-weekday ratio.
3. Bridge traffic that does not use the FDR runs at 60% of its counted volume. This keeps a day at about
   286,000 trips. FDR traffic, and traffic between the FDR and the bridges, is not thinned.
4. Requests are spread evenly with seeded jitter. The same seed always gives the same schedule.

## Fit

The daily totals were balanced to these counts, so this shows consistency, not independent validation.

| Station | Modeled / counted, weekday | 8 am hour | 5 pm hour |
| --- | --- | --- | --- |
| Pike Slip north | 52,500 / 53,349 | 3,018 / 3,315 | 2,910 / 3,063 |
| Pike Slip south | 51,700 / 50,557 | 3,173 / 3,293 | 2,993 / 2,697 |
| Stanton St north | 50,500 / 52,207 | 2,942 / 2,905 | 2,731 / 3,082 |
| Stanton St south | 61,700 / 61,599 | 3,823 / 3,817 | 3,604 / 3,598 |
| E 10 St north | 64,500 / 68,122 | 3,710 / 3,782 | 3,380 / 3,792 |
| E 10 St south | 71,800 / 72,171 | 4,449 / 4,387 | 4,194 / 4,286 |

Counted totals here sum hourly medians, so they differ slightly from the daily averages above.
Weekends fit within 4%, except Pike Slip south (13% high), where the Saturday count looks interrupted.

## Limits

- The FDR counts are from 2014 and the bridge counts from 2017 to 2025. This is a composite weekday, not one date.
- No measurement supports the volumes between the FDR and the Manhattan or Williamsburg Bridges, or the Exit 1 ramps.
- All vehicles are cars. Trucks and buses are left out on the bridges and streets too.
- The bridges' non-FDR traffic is thinned, so their simulated volume is below the counts.
- NYC DOT link speeds for Dec 8, 2026 (`link_speeds.csv`) are context only. Those links reach 25th St, beyond the map.
- NYC DOT's bridge volume reports refused automated download and were not used.
- Weather, tolls, holidays and roadworks are not modeled.

## Rebuild

```sh
python -m tools.traffic.fdr.fetch      # downloads the counts again
python -m tools.traffic.fdr.build      # regenerates profiles and the hourly table; --check only compares
PYTHONPATH=services/sim python -m tools.traffic.fdr.validate   # runs rush hours in SUMO
```

Sources: NYC DOT via NYC Open Data, and NYSDOT via data.ny.gov. Road geometry © OpenStreetMap contributors, ODbL.
