# Exit 14 · network and scene

![Preview of the matched lane network](preview.png)

**© [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)**.
The OSM source subset and derived road databases are distributed under
[ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Display the
attribution and link in any public map. See [road sources](../provenance/road_sources.json)
for the NJTA comparison and assumptions.

## Rebuild from the repository root

```sh
uv sync --locked
.venv/bin/python tools/geo/build.py
.venv/bin/python tools/geo/validate_scene.py
.venv/bin/pytest tools/geo
npm ci
node tools/geo/preview.mjs
```

The build works offline after dependency installation. The preview uses
Google Chrome. SUMO 1.29 reports two junction-shape warnings at nodes
254152242 and 254158390 where lane fan-outs move the intersection surface
from the OSM node. Review these when changing alignment.

The source snapshot in source/exit14.osm.json retains selected OSM ways,
original IDs, ordered node references, coordinates and tags. User identity
fields and unrelated ways were discarded. To migrate to a new snapshot,
save the linked API response locally, inspect changed way IDs and splits,
update tools/geo/alignment.py and run
`.venv/bin/python tools/geo/extract.py /path/to/map.json data/roads/source/exit14.osm.json`.
Recheck movement assumptions and update provenance before rebuilding.

## Model

The manifest gives the actual drivable extent, projection, origin, source query
bounds and hashes. XY in the scene matches SUMO projected meters exactly.
The network uses only designated directed movements from alignment.py.
lane_mapping.json links stable SUMO lane IDs to ordered OSM ways. Generated
junction connectors have an empty source list. RoadScene includes these
connectors. Centerline points run from entry to exit with height in meters.
The bridge flag marks any segment reaching elevated height. Follow the
per-point Z for the actual deck. Grade profiles and scenery are estimates.

- Northbound mixed traffic from i95_nb_outer_in can continue via no_fork,
  no_merge and i95_nb_outer_out or follow no_ramp, no_e and n_e onto
  hce_eb_out. Passenger-only movements have separate inner approaches.
- Southbound through traffic uses the matching inner or outer carriageway.
  The separate i95_sb_exit14_in collector feeds s_e toward Newark Bay or
  s_w toward the westbound plaza.
- Eastbound I-78 local and express traffic enters plaza_eb and can take th
  and th_merge to hce_eb_out, tn north or ts south.
- Westbound hce_wb_in reaches I-78 express via hxt and h_w. The h_split
  branch feeds h_n north or hlt toward the plaza and the local exit.
  Trucks taking hs south use to_south and to_outer.

The validator checks file hashes, Pydantic fields, geometry and successors
against SUMO, class permissions, every entrance/exit/class combination and
proper XY segment crossings for at least 5 m of modeled deck separation.
These checks do not measure real bridge clearance, road capacity or construction.
