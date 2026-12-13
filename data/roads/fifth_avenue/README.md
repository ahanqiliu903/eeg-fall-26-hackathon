# Fifth Avenue, 49th to 51st

Two layouts of the same two blocks: the street as it is, and the design the city announced on December 10, 2026.
Sources with dates and links, and every assumption, are in assumptions.json.

| File | What it is | Made by |
| --- | --- | --- |
| source/osm.json | OpenStreetMap extract, 2026-12-13. © OpenStreetMap contributors, ODbL 1.0 | Overpass query below |
| source/centerline.json | NYC Street Centerline rows for these streets, dataset inkn-q76z | NYC Open Data |
| existing.net.xml, proposal.net.xml | SUMO networks | tools.fifth.network |
| *.signals.add.xml, movements.json | Signal plans and legal turns | tools.fifth.signals |
| features.json, assumptions.json | Portals, stops, crossings, sources, assumptions | tools.fifth.features |

The measurements taken from the sources are typed into tools/fifth/street.py. The build does not read the source files.
They are here so the measurements can be checked.

Rebuild from the repository root, in this order:

```sh
.venv/bin/python -m tools.fifth.network
.venv/bin/python -m tools.fifth.signals
.venv/bin/python -m tools.fifth.features
.venv/bin/python -m tools.fifth.export sample
.venv/bin/pytest tools/fifth
```

Not checked on site: signal timing, curb rules, turn signs, corner shapes, sidewalk obstructions.

Overpass query:

```
[out:json][timeout:60];
(way["highway"](40.7572,-73.9800,40.7605,-73.9745);node["highway"="traffic_signals"](40.7572,-73.9800,40.7605,-73.9745);node["highway"="crossing"](40.7572,-73.9800,40.7605,-73.9745);node["highway"="bus_stop"](40.7572,-73.9800,40.7605,-73.9745););
out body geom;
```
