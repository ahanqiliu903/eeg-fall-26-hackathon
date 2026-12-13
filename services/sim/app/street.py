"""Fifth Avenue on the same engine, with people, bikes, buses and signals.

Routes, vehicle types, walking settings and the signal plan come from tools/fifth/simulate.py, so a live run
repeats the published pair in docs/fifth/RESULTS.md. Metrics count motor vehicles only. See docs/fifth/LIVE.md.
"""

from bisect import bisect_left
from collections import Counter
from datetime import datetime
import filecmp
from math import radians

from traci import constants as tc

# Puts the repository root on the import path, which tools/ needs.
from . import demand
from .contracts import Cyclist, ModeProgress, SignalState, TripRelease
from .engine import Engine

from tools.fifth import signals, simulate, trips as trip_file
from tools.fifth.features import layout_file
from tools.fifth.network import OUT, ROOT

TRIPS = ROOT / "data/traffic/fifth_avenue/trips.json"
MEASURED_SEC = 900  # earlier trips only fill the street
CORNERS_M = 40.0  # reaches every corner of one intersection from its middle
ROOM_M = 5.0  # an obstruction is 4 m long
BRAKE_MPS2 = 3.0  # what a bike manages. Cars and buses stop harder
CLASSES = {"car": "passenger", "taxi": "passenger", "bus": "bus"}


def load_trips():
    """The shared trips, when second 0 is, and the digest that travels with every result."""
    data, digest = trip_file.load(TRIPS)
    return data["trips"], datetime.fromisoformat(data["clockStartISO"]), digest


def motor_trips(trips):
    """The trips that metrics are about, in the order the engine needs."""
    return tuple(sorted((TripRelease(id=t["id"], departSec=t["departSec"], vehicleClass=CLASSES[t["mode"]],
                                     fromPortalId=t["fromPortalId"], toPortalId=t["toPortalId"])
                         for t in trips if t["mode"] in CLASSES), key=lambda r: (r.departSec, r.id)))


def iter_releases(start_time, duration_sec, seed):
    """One evening, whatever the seed."""
    trips, start, _ = load_trips()
    if start_time != start:
        raise ValueError("Trips exist for one evening only")
    return (r for r in motor_trips(trips) if r.departSec < duration_sec)


class Tally:
    """Counts of one mode, for trips requested from MEASURED_SEC on."""

    def __init__(self, mode, departures):
        self.mode, self.departures = mode, sorted(departures)
        self.entered = self.arrived = 0
        self.seconds = 0.

    def progress(self, now, waits):
        requested = bisect_left(self.departures, now)
        return ModeProgress(mode=self.mode, requested=requested, arrived=self.arrived,
                            waitingToEnter=requested - self.entered,
                            meanTripSec=round(self.seconds / self.arrived, 2) if self.arrived else None,
                            meanCrossingWaitSec=round(sum(waits) / len(waits), 2) if waits else None)


class StreetEngine(Engine):
    """One layout, with the trips of `trips.json`. One engine second is two SUMO steps."""

    _barrier = "barrier."

    def __init__(self, scene, net_path, trips, start_time, seed, scenario_id, layout):
        if not filecmp.cmp(net_path, OUT / f"{layout}.net.xml", shallow=False):
            raise ValueError("The network is not the one that the trips and signals were made for")
        self._layout = layout
        self._trips = {t["id"]: t for t in trips}
        releases = motor_trips(trips)
        self._rows = {r.id: i for i, r in enumerate(releases)}
        self._bikes = []
        measured = [t for t in trips if t["departSec"] >= MEASURED_SEC]
        self._tallies = {mode: Tally(mode, [t["departSec"] for t in measured if t["mode"] == mode])
                         for mode in simulate.TYPES if any(t["mode"] == mode for t in trips)}
        self._measured = {t["id"]: self._tallies[t["mode"]] for t in measured}
        self._entered_at = {}
        self._heads = layout_file(layout)[1]
        self._to_cross = {t["id"]: t["crossingId"] for t in measured if t.get("crossingId")}
        self._standing = {}  # at a corner, and for how many seconds
        self._waits = []
        self._held = set()
        super().__init__(scene, net_path, releases, start_time, seed, scenario_id)

    def _plan(self, scene, path, strict):
        places = simulate.routes(self._layout, self._trips.values(), self._seed, path)
        self._crossings = {e.get("id"): signals.crossing_id(places.net, e.get("id").split("_")[0][1:], e.get("id"))
                           for e in places.net.iter("edge") if e.get("function") == "crossing"}
        used, free_flow = {}, []
        costs = {}
        for release in self._releases:
            key = release.fromPortalId, release.toPortalId, release.vehicleClass
            if key not in used:
                a, b = (self._net.getEdge(places.portals[p]["edge"]) for p in key[:2])
                route, costs[key] = self._net.getFastestPath(a, b, vClass=key[2])
                if not route:
                    raise ValueError(f"No legal route for {key}")
                used[key] = tuple(e.getID() for e in route)
            # A bus is not late for standing at its stops.
            stops = self._trips[release.id].get("bus", {}).get("stops", [])
            free_flow.append(costs[key] + sum(s["dwellSec"] for s in stops))
        path.with_name("barriers.rou.xml").write_text("<routes>" + "".join(
            f'<vType id="barrier_{cls}" vClass="{cls}" length="4" maxSpeed="1"/>'
            for cls in sorted(set(CLASSES.values()))) + "</routes>")
        return used, free_flow

    def _options(self, net_path, routes, routing):
        # A jam here can be the visitor's own. Never clear it by teleporting the obstruction or the line behind it.
        return [*simulate.settings(self._layout, self._seed, teleport=-1),
                "-r", f"{routes},{routes.with_name('barriers.rou.xml')}"]

    def _subscribe(self):
        self._conn.simulation.subscribe([tc.VAR_DEPARTED_VEHICLES_IDS, tc.VAR_ARRIVED_VEHICLES_IDS,
                                         tc.VAR_DEPARTED_PERSONS_IDS, tc.VAR_ARRIVED_PERSONS_IDS])

    def _index(self, vid):
        return self._rows[vid]

    def _length(self, trip):
        return float(simulate.TYPES[self._trips[trip.id]["mode"]]["length"])

    def _edge_lanes(self, lane_id):
        # Parking lanes and the bike strip are scenery.
        return [l for l in super()._edge_lanes(lane_id) if l in self._lanes]

    def _read_vehicles(self, *variables):
        """Motor vehicles and obstructions. The same reading's bikes are left in `_bikes`."""
        rows = super()._read_vehicles(*variables)
        self._bikes = []
        motor = []
        for row in rows:
            trip = self._trips.get(row[0])
            (self._bikes if trip and trip["mode"] == "bike" else motor).append(row)
        return motor

    def _place(self, lane_id):
        # The slow lane that makes room on an expressway never does in a packed city block. See _make_room.
        super()._place(lane_id)
        self._conn.lane.setMaxSpeed(lane_id, self._net.getLane(lane_id).getSpeed())

    def _make_room(self):
        """Stop the first vehicle that can brake short of a new obstruction. Those ahead of it drive out of the way.

        SUMO admits nothing on an entry road while cars queue to get in there. Then that vehicle remains the obstruction.
        """
        waiting = self._blocks.keys() - self._stopped
        if not waiting and not self._held:
            return
        rows = self._read(tc.CMD_GET_VEHICLE_VARIABLE, tc.VAR_LANE_ID, tc.VAR_LANEPOSITION, tc.VAR_SPEED)
        hold = set()
        for lane_id in waiting:
            limit = self._net.getLane(lane_id).getLength() / 2 - ROOM_M
            able = [(at, key) for key, lane, at, speed in rows
                    if lane == lane_id and at + speed + speed ** 2 / (2 * BRAKE_MPS2) <= limit]
            if able:
                hold.add(max(able)[1])
        for key in self._held & {row[0] for row in rows} - hold:
            self._conn.vehicle.setSpeed(key, -1)
        for key in hold - self._held:
            self._conn.vehicle.setSpeed(key, 0)
        self._held = hold

    def _advance(self):
        self._make_room()
        departures, arrivals = [], []
        for half in range(2):
            # TraCI names the end of a step. Positions, arrivals and waits belong to its beginning.
            now = self.sim_sec + half * simulate.STEP
            self._conn.simulationStep()
            movement = self._conn.simulation.getSubscriptionResults()
            entered, left = (movement[a] + movement[b] for a, b in (
                (tc.VAR_DEPARTED_VEHICLES_IDS, tc.VAR_DEPARTED_PERSONS_IDS),
                (tc.VAR_ARRIVED_VEHICLES_IDS, tc.VAR_ARRIVED_PERSONS_IDS)))
            for key in entered:
                if tally := self._measured.get(key):
                    tally.entered += 1
                    self._entered_at[key] = now
            for key in left:
                if tally := self._measured.get(key):
                    entry = self._entered_at.pop(key)
                    tally.arrived += 1
                    tally.seconds += now - (entry if tally.mode == "bike" else self._trips[key]["departSec"])
            departures += self._motor(entered)
            arrivals += self._motor(left)
            if not half:
                self._watch_corners()
        return departures, arrivals

    def _motor(self, ids):
        return [i for i in ids if i in self._rows or i.startswith(self._barrier)]

    def _watch_corners(self):
        """Seconds each assigned walker stands at the corner before stepping onto their crossing.

        Counted like simulate.Watcher, whose speeds are rounded to centimeters."""
        if not self._to_cross or self.sim_sec < MEASURED_SEC:
            return
        for key, edge, speed in self._read(tc.CMD_GET_PERSON_VARIABLE, tc.VAR_ROAD_ID, tc.VAR_SPEED,
                                           near="50", radius=CORNERS_M):
            if key not in self._to_cross:
                continue
            if edge in self._crossings:
                stood = self._standing.pop(key, 0)
                if self._crossings[edge] == self._to_cross[key]:
                    self._waits.append(stood)
                    del self._to_cross[key]
            elif edge.startswith(":"):
                self._standing[key] = self._standing.get(key, 0) + (round(speed, 2) < simulate.STOPPED)
            else:
                self._standing.pop(key, None)

    def _longest_queue(self):
        queues = Counter(lane for key, lane, speed in self._read_vehicles(tc.VAR_SPEED)
                         if speed < simulate.STOPPED and not key.startswith(self._barrier))
        return max(queues.values(), default=0)

    def snapshot(self, speed_target, catching_up):
        frame = super().snapshot(speed_target, catching_up)

        def pose(x, y, angle):
            return round(x, 2), round(y, 2), round(radians(90 - angle), 2)

        cyclists = [Cyclist(id=key, **dict(zip(("x", "y", "yaw"), pose(x, y, angle))), speedMps=round(speed, 2))
                    for key, _, x, y, angle, speed in self._bikes]
        walkers = [(key, *pose(x, y, angle)) for key, _, x, y, angle in
                   self._read(tc.CMD_GET_PERSON_VARIABLE, tc.VAR_ROAD_ID, tc.VAR_POSITION, tc.VAR_ANGLE)]
        lights = {name: self._conn.trafficlight.getRedYellowGreenState(name)
                  for name in {name for name, _ in self._heads.values()}}
        return frame.model_copy(update=dict(
            walkers=walkers, cyclists=cyclists,
            signals=[SignalState(id=key, state=lights[name][link]) for key, (name, link) in self._heads.items()],
            modes=[t.progress(self.sim_sec, self._waits if t.mode == "walk" else ()) for t in self._tallies.values()]))
