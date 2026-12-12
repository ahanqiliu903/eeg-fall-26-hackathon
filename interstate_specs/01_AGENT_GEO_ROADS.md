# Agent A — Geographic Network & Road Truth

**Read `00_MASTER_SPEC.md` first. Own only:** `tools/geo/**`, `data/roads/**`, `data/provenance/road_*`. **Recommended model:** highest-reasoning Codex/Claude (Opus 5.5 or GPT-6.1-class), high effort for topology.

## Mission
Produce a compact, **recognizable, true-to-source** Exit 14 scene and matched SUMO network. Most important engineering problem: topology correctly distinguishes traffic connections, lanes, ramps, direction, vehicle-class access and graded crossings. The user-provided map image shows the relevant I-95/I-78 flyovers and EWR western background.

## Tasks
1. Pin a deliberate crop on I-95 Interchange 14, southern cars-only/all-vehicle carriageways, and I-78 eastbound/westbound local/express links. Record bounding box in `data/roads/scene_manifest.json`, with exact EPSG/coordinate transform and WGS84 origin.
2. Acquire OSM road polylines via Overpass / downloaded PBF where licensed/available, retain original OSM way IDs, tags `highway`, `lanes`, `oneway`, `maxspeed`, `access`, `hgv`, `layer`, `bridge`, `tunnel`, and source snapshot. Store raw source separately from curated derived roads.
3. Cross-check branch topology and lane count against NJTA traffic-analysis figures 3-1 and 3-2. Mark ambiguity explicitly, especially Exit 14 links, toll plaza branches, grade separation, and the transition to parallel alignments north of Exit 14. Provide at least one short textual route walkthrough in each direction.
4. Convert/fix using `netconvert` + optional `netedit` (or scripted SUMO network build), avoid false ramp connections where roads cross at different heights. Add stable custom `laneId` mapping file.
5. Export a **shared source of truth** `data/roads/road_scene.json`: directed lane centerlines in local meter coordinates, widths, surface types, permitted classes, grades, bridges, start/end positions; plus procedural scenery footprint geometry for EWR runways/terminals, Newark Bay, port, rail. Airports/scenic roads may be stylized and non-drivable.
6. Provide `tools/geo/validate_scene.py` checks: every lane has valid geometry, permitted classes are valid, portals connect, no accidental grade-cross intersections, and directed routing from entrance portals to key destinations works.

## Source details to preserve
- NJTA 2025 traffic report sections 3.2.1/3.2.2: https://www.njta.com/media/8875/appxb_traffic_2025-04-18-1.pdf
- EIS: https://www.njta.com/media/8873/final-eo215-eis.pdf
- Roadway photos/directional references: https://www.aaroads.com/guides/i-095-north-newark-nj and https://www.aaroads.com/guides/i-078-east-newark-nj
- Changes planned for future years are NOT automatically 2026 as-built geometry: https://www.njta.gov/newsroom/governor-murphy-new-jersey-turnpike-authority-board-chair-oconnor-announce-changes-to-the-newark-bay-hudson-county-extension-improvements-program/

## Definition of done
`road_scene.json`, `turnpike14.net.xml`, provenance, preview screenshot, lane/route validation, and a README documenting what is verified vs approximated. **Dependency contract:** Engine uses stable SUMO lane IDs; 3D uses same centerlines and transform. Do not edit UI or engine files.
