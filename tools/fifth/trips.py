"""The shared trip file. Both layouts read the same one, and its hash travels with every result."""

import hashlib
import json
from pathlib import Path

from .network import OUT

MODES = ("walk", "bike", "bus", "car", "taxi")


def digest(trips):
    """Hash of the trips themselves, whatever the file's spacing or notes."""
    return hashlib.sha256(json.dumps(trips, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()


def check(data):
    places = json.loads((OUT / "features.json").read_text())
    portals = {p["id"]: p for p in places["portals"]}
    stops = {s["id"]: s for s in places["stops"]}
    legal = {(m["fromPortalId"], m["toPortalId"]): set(m["modes"]) for m in json.loads((OUT / "movements.json").read_text())["movements"]}
    errors, seen = [], set()

    def fail(trip, why):
        errors.append(f"{trip.get('id')}: {why}")

    if data.get("format") != 1 or data.get("basis") not in ("estimated", "illustrative"):
        errors.append("Needs format 1 and basis estimated or illustrative")
    for t in data["trips"]:
        if t["id"] in seen:
            fail(t, "repeated id")
        seen.add(t["id"])
        a, b = portals.get(t["fromPortalId"]), portals.get(t["toPortalId"])
        if t["mode"] not in MODES or not a or not b or a is b:
            fail(t, "unknown mode or place")
            continue
        if t["mode"] not in a["modes"] or t["mode"] not in b["modes"] or a["kind"] == "exit" or b["kind"] == "entry":
            fail(t, f"{t['mode']} cannot go from {a['id']} to {b['id']}")
        elif t["mode"] != "walk" and t["mode"] not in legal.get((a["id"], b["id"]), ()):
            fail(t, f"no legal way from {a['id']} to {b['id']}")
        if not isinstance(t["departSec"], (int, float)) or t["departSec"] < 0:
            fail(t, "departSec must be zero or more")
        if (t["mode"] == "bus") != ("bus" in t):
            fail(t, "a bus, and only a bus, needs its service")
        for s in t.get("bus", {}).get("stops", []):
            if s["stopId"] not in stops or t["bus"]["route"] not in stops[s["stopId"]]["routes"] or s["dwellSec"] <= 0:
                fail(t, f"does not serve stop {s['stopId']}")
    return errors


def load(path):
    data = json.loads(Path(path).read_text())
    errors = check(data)
    if errors:
        raise ValueError("\n".join(errors[:20]))
    return data, digest(data["trips"])
