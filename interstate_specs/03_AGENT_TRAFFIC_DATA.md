# Agent C — Traffic Data, Calibration & Provenance

**Read `00_MASTER_SPEC.md` first. Own:** `tools/traffic/**`, `data/traffic/**`, `data/provenance/traffic_*`. **Recommended:** Claude Opus 5.5 or strong Codex reasoning model; quantitative accuracy over UI polish.

## Mission
Make simulated travel patterns feel plausibly like the Newark Turnpike while visibly distinguishing measurements, derived estimates and fictional demand. **Do not claim real historical replay for December 2026 unless source actually supports it.**

## Sources and relevant observed numbers
- NJTA NB-HCE traffic study / EIS `https://www.njta.com/media/8873/final-eo215-eis.pdf`: table 3.7-8 gives 2021 **AM/PM peak-hour veh/h for I-78 NB-HCE Interchanges 14–14A**: EB 4533 / 3852; WB 3640 / 3569. This is eastward spur, not the parallel I-95 mainline.
- NJTA Appendix B `https://www.njta.com/media/8875/appxb_traffic_2025-04-18-1.pdf` contains direction, approach and peak-hour analysis; inspect tables for counts closest to our selected links.
- NJDOT count data `https://data.nj.gov/Transportation/Traffic-Counts-Data/c74r-6c8d` and AADT `https://data.nj.gov/Transportation/Annual-Average-Daily-Traffic-by-Location-and-Route/dfun-zupj`, plus official GIS tools `https://nj.gov/transportation/refdata/gis/arcgis.shtm`.
- NJDOT WIM stations sometimes provide hour-by-hour class counts (https://njdottechtransfer.net/weigh-motion-sites-collect-vehicular-data/); station coverage must be checked.
- String web fetching is OPTIONAL for discoverable public notices/data and should be behind a backend-only provider adapter; don't rely on web-scraping official GIS as the only runtime data path.

## Tasks
1. Create `sources.csv` with page/table/figure, year, measure, roadway/segment, direction, unit, source URL, extraction status, quality flags.
2. Find actual count stations physically in/near chosen crop; verify I-95 vs I-78 specificity, dates, hourly time granularity, class distributions. Do **not** apply NB-HCE numbers as I-95 values.
3. Build a 24-hour weekday profile and 24-hour weekend profile for each modeled portal, with clear peak timings, minimum nighttime rate, class composition; identify inferred shares and support manual override.
4. Calculate road entry probabilities, O-D route probabilities and demand scaler. Freeze a per-trip vehicle-entry schedule from deterministic seed so scenarios can compare exactly.
5. Deliver `demand_profiles.json`, `portal_demand.csv`, `od_flows.csv`, `observed_counts.csv`, `provenance.json`, and `calibration_report.md`.
6. Compare achieved simulated exits, class breakdown, speed, and peak throughput to appropriate observed counts; report uncertainty and where data does not exist.
7. Add scripts to validate all references, units, consistent totals, 24-hour profile normalization, legal class fractions, and plausible arrival spacings.

## Optional String role
Use String to retrieve official documentation or public news/closures, parse source dates and map names, and store attributed source data. If blocked or nonpublic, gracefully fallback to versioned downloaded datasets. No rate-limit circumvention or proxy tricks.

## Definition of done
An unattended reproducible generator can create 24h vehicle release schedule for a named date and seed. Provenance explicitly marks `observed`, `estimated`, `synthetic`. No fabricated 'live rush-hour traffic' labels.
