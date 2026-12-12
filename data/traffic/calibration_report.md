# Exit 14 traffic calibration

The provider estimates weekday and weekend demand for the nine entrances in
`exit14-c6d161d1f280`. It requests 265,565 trips on an ordinary weekday and
194,715 on a weekend day. These are modeled trips, including synthetic I-95
through movements. Calendar dates select a local clock and day type. There
is no December 2026 traffic feed, holiday adjustment or historical replay.

## Run from the repository root

Use the locked Python 3.12 environment described in the root README.

```sh
.venv/bin/python -m tools.traffic.schedule --date 2026-12-14 --seed 42 --output /tmp/exit14.jsonl
PYTHONPATH=services/sim .venv/bin/python -m tools.traffic.validate
.venv/bin/pytest -q tools/traffic
PYTHONPATH=services/sim .venv/bin/python -m tools.traffic.calibrate
INTERSTATE_DEMAND=traffic .venv/bin/python -m uvicorn app.main:app --app-dir services/sim --port 8000 --workers 1 --no-access-log
```

The CLI streams 86,400 elapsed seconds from New York midnight. On a clock
change this can end at 23:00 or 01:00 local time. The API accepts any aware
start. Each UTC hour and entry has its own seeded stream. Each request gets
one slot with a uniform offset between 15% and 85% of its width. Integer
seconds can coincide on multi-lane approaches. SUMO controls actual insertion.
The generator sorts ties by ID and samples a destination and legal class
together. The service freezes the sequence once for both scenarios.

The example and paired API session give the same canonical SHA-256 with
Python 3.12 and these inputs.

```text
b8c3ef4d143e190905cc65bc1be814874bc83c3ab5dfe094009f56eb0becc96e
```

Use `python -m uvicorn` from the root so Python can import `tools.traffic`.
The server defaults to its built-in synthetic provider. For container support,
Role B needs to allow `tools/traffic` and `data/traffic` in the Docker ignore
file, including their parent directories, and copy both into the image at the
same relative paths. The runtime reads only the Python provider, profiles,
peak flows and historical counts. No new dependency or contract is required.

## Evidence and coverage

[Source inventory](sources.csv) gives PDF pages, units and extraction status.
[Provenance](provenance.json) explains the quality labels. [Historical
references](observed_counts.csv) distinguish three series. All pertain to
**I-78 Newark Bay–Hudson County Extension between 14 and 14A**. The table
reports vehicles per hour at 07:00–08:00 and 17:00–18:00 New York time.

| Direction | Hour | 2019 observed toll OD average | 2021 balanced field estimate | 2021 adjusted base estimate |
| --- | ---: | ---: | ---: | ---: |
| East | 07 | 3,761 | 3,238 | 4,533 |
| West | 07 | 2,917 | 2,600 | 3,640 |
| East | 17 | 3,480 | 3,211 | 3,852 |
| West | 17 | 3,062 | 2,975 | 3,569 |

[NJTA Appendix B](https://www.njta.gov/document/nbhce-final-environmental-assessment-appendix-b-traffic/)
Table 7-4 compares Tuesday–Thursday toll transactions assigned to the link
with a balanced network of field counts. Sections on pp. 62 and 67 of the
PDF describe seasonal and pandemic adjustments behind the higher volumes in
[EIS Table 3.7-8](https://www.njta.gov/document/nbhce-final-environmental-impact-statement-14-to-14a/#page=186).
The calibration uses the middle column as its demand target. This avoids
treating an adjustment for pre-pandemic conditions as a measured vehicle count.

Appendix B §4.3.2 and Table 4-3 document continuous directional counts over
seven days per site during June, July and September 2021. The ramp names below
locate the stations in the crop. Table 7-1 gives system peak hours. Local
windows can start on quarter hours. The extracted tables lack individual
station dates and complete hourly fleet series.

| Recorder sites | Use in the model |
| --- | --- |
| WXT, WLT, ALT/ELT | I-78 east express, local and US 1&9/Port Street entries |
| TH, TN, TS | Toll plaza movements east, north and south |
| SIH/T, SOH, SIT, SOT | I-95 north ramps from inner and outer approaches |
| NH, NT | I-95 south collector toward the extension and westbound plaza |
| HXT, HLT, HN | Extension west to I-78, airport side and Turnpike north |

[NJDOT’s 2019 WIM list](https://nj.gov/transportation/refdata/roadway/pdf/wim_sites.pdf)
places Newark 1CL and 1CX on US-1 at milepost 48.10. Its I-78 sites are in
other counties. Those records cannot establish class shares here. No matched
mainline I-95 hourly counter was verified.

## From peak flows to releases

[Peak flows](peak_flows.csv) holds unscaled AM and PM movement volumes.
The eastbound extension total sums TH (2,030/1,812), NH (655/673),
SIH (749/617) and SOH (1,099/750) from Tables 10-1 and 10-2. The westbound
total splits into HN (739/605), HS (1,027/1,492), HLT (229/190) and the
HXT remainder. Tables 7-11 and 7-13 also supply TN, TS, SIT, SOT and NT.
The EB or WB flag applies that peak's balanced/base ratio to each associated
movement. Extending these ratios to the feeder ramps is an assumption.
Through movements use independent illustrative rates of 1,950–2,600 per
carriageway per hour.

The split between feeders is inferred. Express supplies about 70% of TH,
local 20% and US 1&9 10%. TN and TS favor local access. About 40% of
southbound ramp flow enters the inner carriageway. Westbound trips from
the Turnpike split about 40/40/20 across express, local and US 1&9.
These are OD choices, not observations of individual paths.

[Profiles](demand_profiles.json) stores class fractions as AM/PM pairs.
Passenger share is the remainder. TN, NH, SOT and NT use Table 7-11/13
shares. Trucks and buses are allocated to mixed routes only. SOH carries
the combined SH heavy vehicles. TH takes the residual eastbound mix.
The WB mixed share compensates for passenger-only trips and TS uses the
same principle. Rounded class shares approximate Table 7-10/12 totals.
The I-95 outer through mix is synthetic.

Weekdays use the AM matrix through 09:59 and the PM matrix from 15:00,
blending linearly between them. Weekends use their mean. Illustrative
hour factors create shoulders around both weekday peaks, a broad weekend
midday maximum and an 8% overnight minimum at 02:00 weekday or 03:00
weekend. Round each scaled entry total once to whole requests per hour.
[Portal demand](portal_demand.csv) gives the entry probability within the
hour, the normalized hourly share within the entry's day and entry fleet
fractions. [OD flows](od_flows.csv) gives expected rates, conditional exit
probabilities and fleet fractions for each pair. Probabilities are fractions
from zero to one. Exit counts vary with the seed and travel time.

To override, edit the input profiles or peak flows. For example,
`"portalScale": {"us19_in": 0.9}` reduces only that entry by 10%.
`demandScale` scales the whole network. Keep calibrated extension totals
consistent with the references. Run the validator with `--write` to
regenerate both derived tables, then repeat tests and calibration.
The validator checks 1,800 requests per lane per hour as a modeling bound.
It does not guarantee that downstream merges can serve that demand.

Road references use [the scene attribution](../provenance/road_sources.json),
© [OpenStreetMap contributors](https://www.openstreetmap.org/copyright),
[ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).

## Achieved SUMO throughput

SUMO 1.29.0 ran the service engine with seeds 42, 43 and 44, no incidents,
and ten minutes of warmup before each Monday peak on 2026-12-14. Each
measurement spans a full hour. Eastbound counts use arrivals at
`hce_eb_out`. Westbound counts use admissions at `hce_wb_in`, since the
westbound extension is an entrance to this crop. The reference segment
continues beyond the map. Network exits include unrelated through traffic
and cannot be compared directly with the extension counts.

| Boundary | Hour | Target veh/h | Mean served veh/h | Seed range | Gap to target | Gap to 2019 toll average |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| EB exit | 07 | 3,238 | 2,934 | 2,906–2,948 | −9.4% | −22.0% |
| WB entry | 07 | 2,600 | 2,279 | 2,254–2,293 | −12.3% | −21.9% |
| EB exit | 17 | 3,211 | 2,886 | 2,871–2,901 | −10.1% | −17.1% |
| WB entry | 17 | 2,975 | 2,286 | 2,254–2,312 | −23.2% | −25.4% |

Class percentages pool the three runs. Speeds average vehicle samples on
each boundary edge every 30 seconds, then average the runs. The NJTA speeds
are model outputs on the 4,129 ft EB and 4,216 ft WB two-lane sections
in Tables 10-1/2 and 10-38/39. The sections and demand levels differ
from this crop. No matching observed speed series was verified.

| Boundary | Hour | Truck % served / NJTA | Bus % served / NJTA | Speed mph served / NJTA model |
| --- | ---: | ---: | ---: | ---: |
| EB exit | 07 | 8.7 / 9.3 | 0.7 / 0.7 | 43.4 / 45.0 |
| WB entry | 07 | 8.7 / 9.0 | 0.8 / 0.7 | 40.9 / 51.8 |
| EB exit | 17 | 3.2 / 3.0 | 0.7 / 0.6 | 43.8 / 42.9 |
| WB entry | 17 | 3.4 / 3.5 | 1.1 / 1.1 | 41.1 / 43.9 |

| Hour | Seed | Requests | All exits | Passenger | Truck | Bus | Backlog start → end | In transit start → end |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 07 | 42 | 19,725 | 18,867 | 17,073 | 1,653 | 141 | 0 → 312 | 662 → 1,208 |
| 07 | 43 | 19,725 | 18,849 | 17,077 | 1,636 | 136 | 0 → 346 | 688 → 1,218 |
| 07 | 44 | 19,725 | 18,833 | 17,004 | 1,666 | 163 | 0 → 310 | 673 → 1,255 |
| 17 | 42 | 21,094 | 19,980 | 18,590 | 1,227 | 163 | 59 → 753 | 951 → 1,371 |
| 17 | 43 | 21,094 | 19,880 | 18,545 | 1,152 | 183 | 55 → 783 | 954 → 1,440 |
| 17 | 44 | 21,094 | 19,882 | 18,563 | 1,176 | 143 | 65 → 795 | 943 → 1,425 |

All six runs conserved vehicles. Requests plus initial active and waiting
vehicles equal exits plus final active and waiting vehicles. The largest
shortfall occurs at the westbound entrance in the evening. The model keeps
excess requests in the portal queue. Reducing requested trips to served
counts would hide this deficit. The seed range only describes sampling
variation. The assumed route split, simplified merges, insertion rules,
short warmup and unmeasured through traffic remain sources of uncertainty.
