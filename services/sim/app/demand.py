"""Freeze a class-legal release sequence once for both SUMO processes.

The built-in demand is synthetic. The optional traffic generator is explicitly
selected so an incomplete checkout of tools/traffic cannot change a replay.
Each scenario manifest names one profile for it.
"""
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from heapq import merge
import json
import os
from pathlib import Path
from random import Random
import sys
from zoneinfo import ZoneInfo

from .contracts import RoadScene, TripRelease

# The profiles live in tools/. The plain `uvicorn` command, unlike
# `python -m uvicorn`, does not put the repository root on the import path.
ROOT = str(Path(__file__).resolve().parents[3])
if ROOT not in sys.path:
    sys.path.append(ROOT)

DEFAULT_DURATION_SEC = 86400
MAX_TRIPS = 450_000
NY = ZoneInfo("America/New_York")

# Illustrative hourly requests per usable inbound lane. No historical claims.
WEEKDAY = (145, 110, 90, 110, 235, 415, 725, 1125, 1150, 785, 680, 635,
           650, 660, 695, 830, 1025, 1190, 1090, 765, 570, 445, 315, 220)
WEEKEND = (190, 135, 110, 90, 110, 165, 235, 355, 495, 570, 635, 705,
           735, 745, 690, 660, 655, 650, 630, 560, 490, 435, 345, 270)


# Feeder lanes have less independent demand than mainline lanes. The links
# share downstream capacity, especially the single southbound TS ramp.
FEEDER_FACTOR = {
    "i95_sb_exit14_in": .43, "i78_eb_local_in": .42, "i78_eb_express_in": .48,
    "us19_in": .28, "hce_wb_in": .70,
    "i95_sb_inner_in": .85, "i95_sb_outer_in": .85,
    "i95_nb_inner_in": .85, "i95_nb_outer_in": .85,
}
# Relative choices, conditional on class permissions. Keep most expressway
# traffic moving through the plaza instead of weaving toward the opposite side.
PREFERENCES = {
    "i78_eb_express_in": {"hce_eb_out": 14, "i95_nb_exit14_out": 4},
    "i78_eb_local_in": {"i95_nb_exit14_out": 6, "hce_eb_out": 2},
    "us19_in": {"i95_nb_exit14_out": 5, "hce_eb_out": 3},
    "i95_sb_exit14_in": {"i78_wb_express_out": 3, "i78_wb_local_out": 3, "hce_eb_out": 2},
    "hce_wb_in": {"i78_wb_express_out": 7, "i78_wb_local_out": 3, "i95_nb_exit14_out": 2},
}


def _turnpike():
    from tools.traffic.schedule import iter_releases
    return iter_releases


def _fdr():
    from tools.traffic.fdr.schedule import iter_releases
    return iter_releases


def _fifth():
    from .street import iter_releases
    return iter_releases


# Manifests may only name a profile listed here. Each loader returns
# iter_releases(start_time, duration_sec, seed), imported on first use.
PROFILES = {"turnpike14": _turnpike, "fdr_lower_manhattan": _fdr, "fifth_avenue": _fifth}
FIXED = {"fifth_avenue"}  # one evening of trips from a file, whatever the provider


def quality(profile: str = "turnpike14") -> str:
    if profile not in PROFILES:
        raise ValueError(f"Unknown demand profile {profile}")
    provider = os.getenv("INTERSTATE_DEMAND", "traffic")
    if provider not in {"synthetic", "traffic"}:
        raise ValueError("Unknown demand provider")
    return "estimated" if provider == "traffic" or profile in FIXED else "synthetic"


def check_profile(profile: str):
    """Fail at startup instead of on the first session."""
    if quality(profile) == "estimated":
        PROFILES[profile]()


def legal_destinations(scene: RoadScene) -> dict[tuple[str, str], tuple[str, ...]]:
    """Search the directed lane graph with legal same-segment lane changes."""
    lanes = {lane.id: lane for lane in scene.lanes}
    segments = {segment.id: segment.laneIds for segment in scene.roadSegments}
    result = {}
    for entry in scene.portals:
        if entry.kind != "entry":
            continue
        for cls in ("passenger", "truck", "bus"):
            seen = set()
            pending = list(entry.laneIds)
            while pending:
                key = pending.pop()
                if key in seen or cls not in lanes[key].allowedClasses:
                    continue
                seen.add(key)
                lane = lanes[key]
                pending.extend(lane.nextLaneIds)
                pending.extend(segments[lane.segmentId])
            destinations = sorted(p.id for p in scene.portals
                                  if p.kind == "exit" and seen.intersection(p.laneIds))
            if destinations:
                result[entry.id, cls] = tuple(destinations)
        if (entry.id, "passenger") not in result:
            raise ValueError(f"Unreachable passenger portal {entry.id}")
    return result


def _stream(portal, routes, start, duration, seed):
    # Independent repeatable arrival process per portal. Carry fractional arrivals
    # across hours and advance UTC seconds even during local DST transitions.
    rng = Random(f"{seed}/{portal.id}")
    choices = {cls: routes.get((portal.id, cls)) for cls in ("passenger", "truck", "bus")}
    weights = PREFERENCES.get(portal.id, {})
    through = portal.id.removesuffix("_in") + "_out"
    for cls, destinations in choices.items():
        if destinations:
            choices[cls] = tuple(d for d in destinations
                                 for _ in range(weights.get(d, 18 if d == through else 1)))
    t = 0
    n = 0
    residual = rng.random()
    while t < duration:
        local = (start + timedelta(seconds=t)).astimezone(NY)
        end = min(t + 3600 - local.minute * 60 - local.second, duration)
        profile = WEEKDAY if local.weekday() < 5 else WEEKEND
        rate = profile[local.hour] * len(portal.laneIds) * FEEDER_FACTOR.get(portal.id, 1) / 3600
        while residual < (end - t) * rate:
            draw = rng.random()
            cls = "bus" if draw < .025 else "truck" if draw < .19 else "passenger"
            if not choices[cls]:
                cls = "passenger"
            dest = rng.choice(choices[cls])
            yield TripRelease(id=f"{portal.id}.{n:07}", departSec=t + int(residual / rate),
                              vehicleClass=cls, fromPortalId=portal.id, toPortalId=dest)
            residual += rng.uniform(.45, 1.55)
            n += 1
        residual -= (end - t) * rate
        t = end


def freeze(scene: RoadScene, start_time: datetime, duration_sec: int, seed: int,
           profile: str = "turnpike14") -> tuple[TripRelease, ...]:
    if start_time.utcoffset() is None or not 0 < duration_sec <= DEFAULT_DURATION_SEC:
        raise ValueError("Require an aware timestamp and a duration of at most one day")
    routes = legal_destinations(scene)
    if quality(profile) == "estimated":
        source = PROFILES[profile]()(start_time.astimezone(NY), duration_sec, seed)
    else:
        streams = (_stream(p, routes, start_time.astimezone(UTC), duration_sec, seed)
                   for p in scene.portals if p.kind == "entry")
        source = merge(*streams, key=lambda r: (r.departSec, r.id))

    result = []
    seen = set()
    last = (-1, "")
    for item in source:
        trip = TripRelease.model_validate(item)
        order = trip.departSec, trip.id
        if (len(result) >= MAX_TRIPS or trip.id in seen or order <= last
                or trip.departSec >= duration_sec
                or trip.toPortalId not in routes.get((trip.fromPortalId, trip.vehicleClass), ())):
            raise ValueError("Invalid, oversized or unroutable schedule")
        seen.add(trip.id)
        last = order
        result.append(trip)
    return tuple(result)


def schedule_hash(releases: tuple[TripRelease, ...]) -> str:
    digest = sha256()
    for release in releases:
        line = json.dumps(release.model_dump(by_alias=True), sort_keys=True, separators=(",", ":"))
        digest.update((line + "\n").encode())
    return digest.hexdigest()
