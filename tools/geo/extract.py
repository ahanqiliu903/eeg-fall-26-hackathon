"""Extract only the ways in the curated corridor from an OSM v0.6 map response."""

from pathlib import Path
import json
import sys
from alignment import EDGES
from scenery import RUNWAYS


def extract(source: Path, target: Path):
    data = json.loads(source.read_text())
    way_ids = {w if isinstance(w, int) else w[0] for edge in EDGES.values() for w in edge.ways}
    way_ids.update(w for parts in RUNWAYS for w in parts)
    ways = [w for w in data["elements"] if w["type"] == "way" and w["id"] in way_ids]
    assert len(ways) == len(way_ids)
    node_ids = {i for w in ways for i in w["nodes"]}
    result = {k: data[k] for k in ("bounds", "copyright", "license", "attribution")}
    result["ways"] = [
        {k: w[k] for k in ("id", "nodes", "tags", "version", "timestamp")} for w in ways
    ]
    result["nodes"] = {
        n["id"]: [n["lon"], n["lat"]]
        for n in data["elements"]
        if n["type"] == "node" and n["id"] in node_ids
    }
    target.write_text(json.dumps(result, indent=1, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    extract(Path(sys.argv[1]), Path(sys.argv[2]))
