"""Run one layout in SUMO with the shared trips and watch everything that happens.

SUMO writes positions into a pipe, so an hour of people never touches the disk.
"""

from collections import defaultdict
import hashlib
import json
import math
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import threading
from xml.etree import ElementTree as ET

from . import signals
from .features import STOPS, features
from .network import OUT, pocket, stop_line
from .street import CROSS, LAYOUTS, PILOT, REACH, WALK_ENDS, to_street

STEP = 0.5
STOPPED = 0.1  # m/s. SUMO's own meaning of waiting
QUEUED = 1.5  # m/s. slower than walking pace counts as queueing
TYPES = {
    "car": dict(vClass="passenger", length="4.6", width="1.8"),
    "taxi": dict(vClass="taxi", length="4.9", width="1.85"),
    "bus": dict(vClass="bus", length="12.2", width="2.55", maxSpeed="11.2"),
    "bike": dict(vClass="bicycle", length="1.8", width="0.6", maxSpeed="5.5"),
    "walk": dict(vClass="pedestrian", length="0.3", width="0.5"),
}
SPREAD = {"walk": (1.0, 0.1), "bike": (1.0, 0.1), "bus": (1.0, 0.05), "car": (1.0, 0.1), "taxi": (1.0, 0.1)}
# By default SUMO's walkers lock head-on at a corner and stay stuck, at volumes a real sidewalk carries easily.
# Leaving a third of the width to people coming the other way, in walking lanes one body wide, prevents it.
ONCOMING, STRIPE_M = 0.34, 0.5
BEHAVIOR = dict(reserveOncoming=ONCOMING, stripeWidthM=STRIPE_M, types=TYPES, speedFactors=SPREAD, stepSec=STEP, walkingModel="striping",
                note="SUMO 1.29 defaults unless listed. Speed factors are drawn from each traveler's ID, so a traveler keeps theirs in both layouts.")


def person_speed(key, mode, seed):
    """A normal draw that depends only on who the traveler is."""
    raw = hashlib.sha256(f"{seed}:{key}".encode()).digest()
    a, b = (int.from_bytes(raw[i:i + 7]) / 2**56 for i in (0, 8))
    mean, spread = SPREAD[mode]
    return min(mean + 2.5 * spread, max(mean - 2.5 * spread, mean + spread * math.sqrt(-2 * math.log(a or 1e-9)) * math.cos(2 * math.pi * b)))


class Places:
    def __init__(self, layout):
        self.net = ET.parse(OUT / f"{layout}.net.xml")
        self.lanes = {e.get("id"): e.findall("lane") for e in self.net.iter("edge")}
        self.portals = {p["id"]: p["sumo"][layout] for p in features()["portals"]}

    def shape(self, edge, lane=0):
        return [to_street(*map(float, p.split(",")[:2])) for p in self.lanes[edge][lane].get("shape").split()]

    def length(self, edge, lane=0):
        return float(self.lanes[edge][lane].get("length"))

    def along(self, edge, u, lane=0):
        """Distance from an avenue edge's start to a spot `u` meters south of 50th."""
        line = self.shape(edge, lane)
        return min(self.length(edge, lane) - 0.2, max(0.2, abs(u - line[0][0])))

    def halt(self, stop):
        """Where the front of a stopping bus belongs, as a distance along its lane."""
        if "frontU" in stop:
            return self.along(stop["edge"], stop["frontU"], stop["lane"])
        line = self.shape(stop["edge"], stop["lane"])
        return min(self.length(stop["edge"], stop["lane"]) - 0.2, abs(stop["frontV"] - line[0][1]))

    def walk(self, key):
        place = self.portals[key]
        if place.get("at") == "far":
            return place["edge"], 0.5
        return place["edge"], self.along(place["edge"], place["u"])


def routes(layout, trips, seed, path, curb=()):
    """Write SUMO's demand. Travelers find their own way by the same rule in both layouts."""
    places = Places(layout)
    root = ET.Element("routes")
    for mode, values in TYPES.items():
        ET.SubElement(root, "vType", id=mode, speedDev="0", **values)
    halts = {s["id"]: s for s in features()["stops"]}
    rows = []
    for t in trips:
        speed = f"{person_speed(t['id'], t['mode'], seed):.4f}"
        depart = f"{t['departSec']:.2f}"
        if t["mode"] == "walk":
            (a, start), (b, end) = places.walk(t["fromPortalId"]), places.walk(t["toPortalId"])
            row = ET.Element("person", id=t["id"], type="walk", depart=depart, departPos=f"{start:.2f}", speedFactor=speed)
            ET.SubElement(row, "personTrip", **{"from": a}, to=b, arrivalPos=f"{end:.2f}")
        else:
            field = "bike" if t["mode"] == "bike" else "edge"
            row = ET.Element("trip", id=t["id"], type=t["mode"], depart=depart, departLane="best", departSpeed="max",
                             speedFactor=speed, **{"from": places.portals[t["fromPortalId"]][field]},
                             to=places.portals[t["toPortalId"]][field])
            for s in t.get("bus", {}).get("stops", []):
                halt = halts[s["stopId"]]
                end = places.halt(halt)
                ET.SubElement(row, "stop", lane=f"{halt['edge']}_{halt['lane']}", endPos=f"{end:.2f}",
                              startPos=f"{max(0, end - halt['lengthM']):.2f}", duration=str(s["dwellSec"]), friendlyPos="true")
            for s in t.get("curbStops", []) + [c for c in curb if c["tripId"] == t["id"]]:
                end = places.along(s["edge"], s["u"], s["lane"])
                ET.SubElement(row, "stop", lane=f"{s['edge']}_{s['lane']}", endPos=f"{end:.2f}", startPos=f"{end - 12:.2f}",
                              duration=str(s["durationSec"]), friendlyPos="true")
        rows.append((t["departSec"], t["id"], row))
    for _, _, row in sorted(rows, key=lambda r: r[:2]):
        root.append(row)
    ET.ElementTree(root).write(path)
    return places


class Watcher:
    """Reads positions second by second and keeps only what the results and the replay need."""

    def __init__(self, layout, places, film):
        self.film = film  # (start, stop) seconds to keep for the replay, or None
        self.layout, self.places = layout, places
        self.frames = defaultdict(dict)
        self.walks = defaultdict(list)  # id -> crossings: [crossing, reached corner, stepped off, finished, waited]
        self.corner = {}  # id -> [arrived at corner, seconds standing]
        self.seen = {}  # vehicle id -> first second inside, last second inside, seconds stopped by place
        self.stopped = defaultdict(lambda: defaultdict(float))
        self.queue = defaultdict(lambda: [0.0, None])
        self.queue_log = defaultdict(list)
        self.blocked = []  # (second, approach lane, full lane)
        self.lines = defaultdict(dict)  # counting line -> who crossed and when
        self.modes = {}
        net = places.net
        self.crossings = {e.get("id"): signals.crossing_id(net, e.get("id").split("_")[0][1:], e.get("id"))
                          for e in net.iter("edge") if e.get("function") == "crossing"}
        self.program = {n: (signals.program(net, n), signals.offset(n)) for n in PILOT}
        self.links = {n: signals.links(net, n) for n in PILOT}
        self.out = defaultdict(list)  # (from edge, from lane) -> [(junction, link index, target lane)]
        for c in net.iter("connection"):
            if c.get("tl") in PILOT and c.get("from") in places.lanes and c.get("from")[0] in "ABS":
                self.out[c.get("from"), c.get("fromLane")].append((c.get("tl"), int(c.get("linkIndex")), f"{c.get('to')}_{c.get('toLane')}"))
        self.length = {f"{e}_{i}": float(l.get("length")) for e, ls in places.lanes.items() for i, l in enumerate(ls)}
        self.targets = {}
        self.usable = {(e, kind["vClass"]): [i for i, l in enumerate(ls) if kind["vClass"] in (l.get("allow") or "").split()]
                       for e, ls in places.lanes.items() for kind in TYPES.values()}

    def aspect(self, junction, link, now):
        states, start = self.program[junction]
        return states[int(now - start) % signals.CYCLE][link]

    def second(self, now, people, cars):
        keep = self.film and self.film[0] <= now < self.film[1]
        for key, x, y, angle, speed, edge in people:
            if keep:
                self.frames[key][int(now - self.film[0])] = (x, y, 90 - angle)
            u, v = to_street(x, y)
            side = "w" if v > 0 else "e"
            if edge[0] == "W" and len(edge) == 4 and abs(u + 40.2) < 0.9:
                self.lines["site65", side].setdefault(key, now)
            crossing = self.crossings.get(edge)
            if crossing:
                walks = self.walks[key]
                if not walks or walks[-1][0] != crossing or walks[-1][3] is not None:
                    reached, stood = self.corner.pop(key, (now, 0.0))
                    walks.append([crossing, reached, now, None, stood])
            else:
                if self.walks.get(key) and self.walks[key][-1][3] is None:
                    self.walks[key][-1][3] = now
                if edge[0] == ":":
                    record = self.corner.setdefault(key, [now, 0.0])
                    record[1] += speed < STOPPED
                else:
                    self.corner.pop(key, None)
        tails, queues, heads = {}, {}, {}
        for key, x, y, angle, speed, lane, pos, kind in cars:
            if keep:
                self.frames[key][int(now - self.film[0])] = (x, y, 90 - angle)
            self.modes[key] = kind
            first = self.seen.setdefault(key, [now, now])
            first[1] = now
            if speed < STOPPED:
                self.stopped[key][lane.rsplit("_", 1)[0]] += 1
            rear = pos - float(TYPES[kind]["length"])
            if lane not in tails or rear < tails[lane][0]:
                tails[lane] = rear, speed
            edge = lane.rsplit("_", 1)[0]
            if (edge, lane.rsplit("_", 1)[1]) in self.out and pos > heads.get(lane, (0,))[0]:
                heads[lane] = pos, speed, key
            if speed < QUEUED and kind != "bike":
                back = self.length[lane] - rear
                queues[lane] = max(queues.get(lane, 0), back)
            if kind == "bike" and edge in ("A51", "B51"):
                u, _ = to_street(x, y)
                if u > CROSS["51"] + 14:
                    self.lines["bike51", "road"].setdefault(key, now)
        for lane, back in queues.items():
            if lane[0] in "ABS":
                self.queue_log[lane].append((now, round(back, 1)))
                if back > self.queue[lane][0]:
                    self.queue[lane] = [round(back, 1), now]
        # A green is blocked when the first vehicle stands at the line because every lane it may use beyond is full.
        # A bus stopped beside an open lane blocks nobody.
        for lane, (pos, speed, key) in heads.items():
            edge, index = lane.rsplit("_", 1)
            if speed > STOPPED or self.length[lane] - pos > 4 or self.modes[key] == "bike":
                continue
            wanted = self.targets.get(key, {})
            for junction, link, target in self.out[edge, index]:
                if target.rsplit("_", 1)[0] != wanted.get(edge):
                    continue
                if self.aspect(junction, link, now) in "Gg":
                    kind = TYPES[self.modes[key]]
                    room = float(kind["length"]) + 2.5
                    ahead = [tails.get(f"{wanted[edge]}_{i}") for i in self.usable[wanted[edge], kind["vClass"]]]
                    if all(tail and tail[0] < room and tail[1] < STOPPED for tail in ahead):
                        self.blocked.append((now, lane, target))
                break


def settings(layout, seed, teleport=600):
    """The SUMO options that decide how a run unfolds. The live map starts from the same ones."""
    return ["-n", str(OUT / f"{layout}.net.xml"), "-a", str(OUT / f"{layout}.signals.add.xml"), "--step-length", str(STEP), "--seed", str(seed),
            "--ignore-route-errors", "--time-to-teleport", str(teleport), "--collision.action", "warn", "--pedestrian.model", "striping",
            "--pedestrian.striping.reserve-oncoming", str(ONCOMING), "--pedestrian.striping.reserve-oncoming.junctions", str(ONCOMING),
            "--pedestrian.striping.stripe-width", str(STRIPE_M)]


def simulate(layout, trips, seed, until, film=None, curb=(), extra=()):
    binary = Path(sys.executable).parent / "sumo"
    with TemporaryDirectory() as folder:
        tmp = Path(folder)
        places = routes(layout, trips, seed, tmp / "trips.rou.xml", curb)
        watch = Watcher(layout, places, film)
        pipe = tmp / "positions.xml"
        os.mkfifo(pipe)
        command = [str(binary), *settings(layout, seed), "-r", str(tmp / "trips.rou.xml"),
                   "--fcd-output", str(pipe), "--device.fcd.period", "1", "--end", str(until), "--no-step-log",
                   "--tripinfo-output", str(tmp / "done.xml"), "--tripinfo-output.write-unfinished", "--stop-output", str(tmp / "stops.xml"),
                   "--vehroute-output", str(tmp / "paths.xml"), "--vehroute-output.write-unfinished",
                   "--duration-log.statistics", "--statistic-output", str(tmp / "stats.xml"), *extra]
        done = {}

        def go():
            done["run"] = subprocess.run(command, capture_output=True, text=True)
            # Unblocks the reader if SUMO stopped before it opened the pipe.
            try:
                os.close(os.open(pipe, os.O_WRONLY | os.O_NONBLOCK))
            except OSError:
                pass

        # Paths are fixed on departure, but the positions arrive first. Route the vehicles up front instead.
        watch.targets = plan(layout, trips, places)
        worker = threading.Thread(target=go)
        worker.start()
        try:
            for _, step in ET.iterparse(pipe, events=("end",)):
                if step.tag != "timestep":
                    continue
                now = float(step.get("time"))
                people = [(p.get("id"), float(p.get("x")), float(p.get("y")), float(p.get("angle")), float(p.get("speed")), p.get("edge"))
                          for p in step.iter("person")]
                cars = [(v.get("id"), float(v.get("x")), float(v.get("y")), float(v.get("angle")), float(v.get("speed")), v.get("lane"),
                         float(v.get("pos")), v.get("type")) for v in step.iter("vehicle")]
                watch.second(now, people, cars)
                step.clear()
        except ET.ParseError:
            pass  # reported below through SUMO's own exit code
        worker.join()
        run = done["run"]
        if run.returncode:
            raise RuntimeError(run.stderr[-3000:])
        info = {}
        for node in ET.parse(tmp / "done.xml").getroot():
            if node.tag == "tripinfo":
                info[node.get("id")] = dict(depart=float(node.get("depart")), arrive=float(node.get("arrival")), duration=float(node.get("duration")),
                                            waiting=float(node.get("waitingTime")), stopTime=float(node.get("stopTime")), vaporized=node.get("vaporized") or "")
            else:
                legs = [leg for leg in node if leg.tag == "walk"]
                info[node.get("id")] = dict(depart=float(node.get("depart")), arrive=float(legs[-1].get("arrival")) if legs else -1,
                                            duration=sum(float(l.get("duration")) for l in legs), vaporized="")
        halts = [dict(id=s.get("id"), lane=s.get("lane"), pos=float(s.get("pos")), started=float(s.get("started")), ended=float(s.get("ended")))
                 for s in ET.parse(tmp / "stops.xml").getroot()]
        stats = ET.parse(tmp / "stats.xml").getroot()
        count = lambda tag, field: int(float(stats.find(tag).get(field))) if stats.find(tag) is not None else 0
        return dict(layout=layout, info=info, halts=halts, watch=watch, stderr=run.stderr, until=until,
                    exceptions=dict(teleports=count("teleports", "total") + count("personTeleports", "total"),
                                    collisions=count("safety", "collisions"), emergencyStops=count("safety", "emergencyStops")),
                    waiting=count("vehicles", "waiting"))


def plan(layout, trips, places):
    """Which edge each vehicle wants after each approach. Only one path joins any two portals here."""
    following = defaultdict(set)
    for c in places.net.iter("connection"):
        if c.get("from")[0] in "ABS":
            following[c.get("from")].add(c.get("to"))
    paths = {}

    def find(a, b):
        if (a, b) not in paths:
            line, edges = [[a]], None
            while line:
                path = line.pop(0)
                if path[-1] == b:
                    edges = path
                    break
                line += [path + [n] for n in sorted(following[path[-1]]) if n not in path]
            paths[a, b] = dict(zip(edges, edges[1:])) if edges else {}
        return paths[a, b]

    return {t["id"]: find(*(places.portals[t[k]]["bike" if t["mode"] == "bike" else "edge"] for k in ("fromPortalId", "toPortalId")))
            for t in trips if t["mode"] != "walk"}


def ledger(run, trips):
    """Every requested trip ends up in exactly one group."""
    out = []
    missing = run["stderr"]
    for mode in TYPES:
        group = dict(mode=mode, requested=0, arrived=0, active=0, waitingToEnter=0, unroutable=0, removed=0)
        for t in trips:
            if t["mode"] != mode:
                continue
            group["requested"] += 1
            info = run["info"].get(t["id"])
            if info is None:
                group["unroutable" if f"'{t['id']}'" in missing else "waitingToEnter"] += 1
            elif info["vaporized"] not in ("", "end"):
                group["removed"] += 1
            elif info["arrive"] >= 0:
                group["arrived"] += 1
            else:
                group["active"] += 1
        if group["requested"]:
            out.append(group)
    return out
