# Demand sources for Fifth Avenue 49th-51st

A nonholiday weekday 5–6 p.m. experiment in New York local time, with Tuesday,
October 20, 2026 as the representative fall service date. Retrieved December 13,
2026. The inputs combine different years and do not describe one observed
evening. The experiments use the same requested travelers in both layouts.

## Observations and hourly inputs

| Source | Location and side/direction | Mode and value | Original dates and window | Status and treatment |
| --- | --- | --- | --- | --- |
| DOT site 65, `sept26_pm` | Fifth between 50th and 51st, both sidewalks and directions combined. Published screenline point 40.75885136, −73.97697246 | 12,747 pedestrian passages | September 2026 weekday, 4–7 p.m. Exact survey day unpublished in this table. | **Observed.** Count at the screenline. [Exact source row][ped-row] · [Method][ped-method] |
| Hour estimate from site 65 | Same screenline and aggregation | 4,249 passages per hour | 5–6 p.m. modeled weekday | **Estimated.** Allocate one third of the September PM count to the middle hour. A flat PM profile is **assumed** and changes walkway demand. [Exact source row][ped-row] |
| DOT bike reference | Fifth at 51st, aggregate as published. No direction split given. | About 1,800 cyclist passages per day | Summer 2019 field count, daily. Exact survey dates unpublished. Published July and August 2020. | **Observed**, rounded as published. July's historic graph shows a weekday PM peak near 5:45–6 p.m. [July chart][bike-july] · [August report][bike-august] |
| Hour estimate from bike reference | Fifth at 51st, assigned to legal southbound travel | 252 cyclist passages per hour | 5–6 p.m. modeled weekday | **Estimated** using 14% of 1,800, an **assumed** share of the daily total consistent with the order of magnitude of the July plot. Direction allocation is assumed. These choices change cyclist demand and queuing. [July chart][bike-july] |
| DOT ATR 35846, request 27347 | Fifth from E 52nd to E 51st, southbound immediately upstream | 1,251; 1,097; 1,167; 1,056; 1,060 vehicles per hour, respectively | December 11–15, 2017 weekdays, 5–6 p.m. Each total sums four 15-minute bins. Weekend bins retained in extract. | **Observed** historic all-vehicle approach volumes. [DOT counts][atr] · [Extract](vehicle-counts.csv) |
| North motor-vehicle input | Same southbound north approach | 1,097 all motor vehicles/hour before bus subtraction | 5–6 p.m. modeled weekday | **Estimated** as median of the five complete weekday samples. Subtract scheduled Fifth southbound buses to avoid counting them twice, assuming ATR includes buses and using the remainder as cars. ATR record lacks vehicle classification. Sample is from December and may include holiday effects. [DOT counts][atr] |
| DOT ATR 127616, request 27335 | East 49th, Alley to Lexington, westbound. Outside the pilot. | 626 and 537 vehicles per hour, respectively | November 30 and December 1, 2017 weekdays, 5–6 p.m. | **Observed** nearby historical reference. [DOT counts][atr] · [Extract](vehicle-counts.csv) |
| DOT ATR 165394, request 27335 | East 50th, Park to Lexington, eastbound. Outside the pilot. | 251 and 329 vehicles per hour, respectively | November 30 and December 1, 2017 weekdays, 5–6 p.m. | **Observed** nearby historical reference. [DOT counts][atr] · [Extract](vehicle-counts.csv) |
| Cross-street inputs | Westbound 49th and eastbound 50th at Fifth, with any additional legal direction documented in the demand recipe | 582 and 290 all motor vehicles/hour before bus subtraction | 5–6 p.m. modeled weekday | **Assumed** location transfer using rounded weekday means of the same-direction references. The 50th site is downstream of Fifth. Turning shares and other approaches lack a verified count. These choices affect motor queues and crossing and cycling conflicts. [DOT counts][atr] |

The ATR inventory filtered Manhattan rows for hour 17, inspected Fifth Avenue
and the named East and West 49th–51st Street approaches, and found no exact
interior block or side-street approach match. Keep the southbound entrance
count, the two nearby references, and the estimated demands distinct. No
independent operating measurement is reserved. [Pilot checks](../../../docs/fifth/CHECKS.md)

## Bus service

The [retained trip rows](bus-service.json) record mode (bus), feed URL and
publication date, trip identity, route, GTFS direction, headsign, geographic
movement, estimated time in seconds after local midnight and ordered stop
service by GTFS stop ID, coordinate, scheduled arrival and departure. The
extract checks all six [MTA static bus feeds][gtfs], including borough express
feeds and MTA Bus Company. Service applies the Tuesday calendar and exceptions
for 2026-10-20. The public feeds were last modified 2026-10-16. Feed shapes were
screened against the two-block pilot and adjoining buffers. The entry time is
interpolated by distance along the GTFS shape between scheduled stops
surrounding the boundary, using the first stop time if it lies inside. The
source unit is one scheduled bus trip. Scheduled stop times and modeled entry
times are **estimated** for traffic purposes. Temporary detours, actual
arrival, passenger loads and actual dwell are outside static GTFS coverage.

| Scheduled movement, 5–6 p.m. | Routes and scheduled trip counts | Status |
| --- | --- | --- |
| Fifth southbound, 120 | M1 7, M2 7, M3 5, M4 7, M5 4, Q32 7, X37 6, X38 6, SIM10 10, SIM23 2, SIM24 2, SIM25 5, SIM3 4, SIM30 5, SIM31 6, SIM8 7, BM1 4, BM2 3, BM3 4, BM4 3, BM5 2, BxM10 2, BxM11 2, BxM3 1, BxM4 1, BxM6 1, BxM7 2, BxM8 3, BxM9 2 | **Estimated** from dated timetable and modeled boundary time. |
| Westbound 49th, 4 | M50 4 | **Estimated** by same method. |
| Eastbound 50th, 4 | M50 4 | **Estimated** by same method. |

| GTFS stop and position | Side/direction | Recorded service routes | Status and window |
| --- | --- | --- | --- |
| 450123, 5 Av/W 50 St, 40.758663, −73.977155 | Fifth west curb, southbound | M1, M2, M3 | **Estimated** scheduled service for the selection above. [MTA stop][s450123] |
| 400515, 5 Av/W 49 St, 40.758031, −73.977678 | Fifth west curb, southbound | M4, M5 | **Estimated** scheduled service for the selection above. [MTA stop][s400515] |
| 450046, 5 Av/W 51 St, 40.759315, −73.976742 | Fifth west curb, southbound on north approach | BxM6, BxM7, BxM8, BxM9, BxM10 | **Estimated** scheduled service for the selection above. [MTA stop][s450046] |
| 450122, 5 Av/W 51 St, 40.759158, −73.976839 | Fifth west curb, southbound | BxM11 | **Estimated** scheduled service for the selection above. [MTA stop][s450122] |
| 402189, W 49 St/5 Av, 40.758113, −73.978021 | 49th north curb, westbound | M50 | **Estimated** scheduled service for the selection above. [MTA stop][s402189] |
| 402171, E 50 St/5 Av, 40.758431, −73.977104 | 50th south curb, eastbound | M50 | **Estimated** scheduled service for the selection above. [MTA stop][s402171] |

A bus with no scheduled stop inside the retained corridor is a through bus.
Warm-up uses the same 4:45–5 p.m. extract where available. A simulated dwell
assumption of 20 seconds per modeled stop is used even when GTFS lists
identical arrival and departure. This **assumed** dwell affects stopping buses,
adjacent queues, and bike and motor-vehicle conflicts.
The MTA BxM stops outside the final simulation boundary, if any, remain in the
source register and are excluded from local dwell only.

[ped-row]: https://data.cityofnewyork.us/resource/cqsj-cfgu.json?loc=65
[ped-method]: https://www.nyc.gov/html/dot/downloads/pdf/bi-annual-ped-count-readme.pdf
[bike-july]: https://www.nyc.gov/html/dot/downloads/pdf/5th-ave-e57-st-e34-st-cab2-jul2020.pdf#page=14
[bike-august]: https://www.nyc.gov/html/dot/downloads/pdf/5th-ave-e57-st-e34-st-cb5-aug2020.pdf#page=14
[atr]: https://data.cityofnewyork.us/Transportation/Automated-Traffic-Volume-Counts/7ym2-wayt/data
[gtfs]: https://www.mta.info/developers
[s450123]: https://bustime.mta.info/?search=450123
[s400515]: https://bustime.mta.info/?search=400515
[s450046]: https://bustime.mta.info/?search=450046
[s450122]: https://bustime.mta.info/?search=450122
[s402189]: https://bustime.mta.info/?search=402189
[s402171]: https://bustime.mta.info/?search=402171

## Pilot schedule recipe

Run `.venv/bin/python -m tools.traffic.fifth.schedule` from the repository root.
The generator verifies the published portal, movement and stop IDs with the SUMO
owner's validator and prints the hash used by both layouts.

- Site 65's 4,249 hourly passages are assigned to north–south pedestrian
  through trips, evenly across the two sidewalks and two directions. An
  additional 425 cross-avenue requests use the mapped north-leg crossing of
  50th and 425 local requests use the four mapped midblock portals. The
  directional split and additional groups, each at 10% of the hourly proxy,
  are **assumed**. They affect crossing pressure and sidewalk occupancy.
  Site 65 does not measure cross-avenue traffic or doorway demand.
- The bike proxy supplies 252 southbound through bicycle requests spanning
  both blocks. The assumed direction and through share affect bicycle queues.
- The westbound 49th proxy also supplies the westbound 51st entry, where a
  matched ATR site is absent. Subtract scheduled bus requests by entry for the
  hour. Assign 10% of the remaining car demands to legal turns and distribute
  these equally among available exits. The location transfer and 10% share
  are **assumed** and affect queue and turning conflicts. Motor-vehicle
  releases use the car class. There is no sourced taxi split or curb pickup
  rate for this hour.
- After retaining dated bus requests in their configured interval, place
  other requests in equally spaced departure strata with seeded jitter. The
  4:45–5 p.m. warm-up repeats one quarter of each modeled hourly group. These
  are **assumed** departure profiles and affect queue accumulation.
- Bus requests keep all scheduled calls. The two modeled stops include the
  assumed 20-second dwell. The calls for the other four stop IDs are explicit
  as `unmodeledStops`. The stop arrival anchors a bus at 50th where a dated
  time is retained. Other rows retain the estimated boundary entry time and
  explicitly identify that reference.
