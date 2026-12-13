"""One synchronous, single-owner SUMO process per scenario. See docs/TECHNICAL.md for wire units."""

from collections import Counter, defaultdict, deque
from contextlib import suppress
from datetime import UTC, datetime, timedelta
from math import radians
from pathlib import Path
from random import Random
from struct import Struct
from subprocess import DEVNULL, Popen, TimeoutExpired
from tempfile import TemporaryDirectory
from threading import Lock
from time import monotonic, sleep
from typing import TypedDict
from xml.sax.saxutils import quoteattr
from zoneinfo import ZoneInfo

import sumolib
import traci
from traci import constants as tc

from .contracts import (LaneState, Metrics, ProvenanceRecord, RoadScene, SimulationCommand,
                        SimulationEvent, SimulationSnapshot, TripRelease, VehicleState)
from .observations import CADENCE_SEC, SLOW_MPS, LaneReading, MovementCount, Observation

NY = ZoneInfo("America/New_York")
WINDOW = 300
# Extra SUMO options per routing policy. Vehicles start on the fastest empty-road
# path. "adaptive" lets every driver look again each minute using travel times
# averaged over the last three. Rerouting runs on one thread, so runs repeat.
ROUTING = {
    "fastest": (),
    "adaptive": ("--device.rerouting.probability", "1", "--device.rerouting.period", "60",
                 "--device.rerouting.adaptation-steps", "18", "--device.rerouting.adaptation-interval", "10"),
}
# Illustrative Krauss / LC2013 fleet, SI units.
FLEET = {
    # length, top speed, acceleration, deceleration, driver speed deviation
    "passenger": (4.5, 36, 2.6, 4.5, .09),
    "truck": (15, 25, 1.2, 3.5, .05),
    "bus": (12, 27, 1.5, 4, .05),
}
_START = Lock()


class LaneTurn(TypedDict):
    laneId: str
    vehicles: int


class LaneDestination(TypedDict):
    portalId: str
    vehicles: int


class LaneTraffic(TypedDict):
    laneId: str
    simSec: int
    simTimeISO: str
    vehicles: int
    nextLanes: list[LaneTurn]
    destinations: list[LaneDestination]


def _portals(scene, net, kind):
    """The road at each portal. A redesign may have deleted some of them."""
    edges = {p.id: p.laneIds[0].rsplit("_", 1)[0] for p in scene.portals if p.kind == kind}
    return {key: net.getEdge(edge) for key, edge in edges.items() if net.hasEdge(edge)}


def _speed_factor(rng, deviation):
    """Normal around 1, redrawn until it lies within 0.8 to 1.15."""
    while not .8 <= (factor := rng.gauss(1, deviation)) <= 1.15:
        pass
    return factor


def _routes(scene, net, releases, path, seed, strict=True):
    """Freeze class-legal fastest paths once per OD. SUMO streams the sorted XML.

    Returns the edges used per OD and the free-flow time per trip. Without `strict`
    an OD with no legal path gets no edges, and its trips stay out of the file.
    """
    entries, exits = (_portals(scene, net, kind) for kind in ("entry", "exit"))
    # Every trip draws its vehicle, routable or not, so that the same traveler
    # drives the same vehicle on every layout.
    rng = Random(seed)
    drivers = Random(f"{seed}/speed")
    paths = {}
    used = {}
    free_flow = []
    seen = set()
    with path.open("w", encoding="utf-8") as f:
        f.write("<routes>\n")
        for cls, (length, top, accel, decel, _) in FLEET.items():
            for variant, scale in enumerate((.9, 1., 1.1)):
                f.write(f'<vType id="{cls}{variant}" vClass="{cls}" carFollowModel="Krauss" '
                        f'laneChangeModel="LC2013" length="{length}" maxSpeed="{top}" '
                        f'accel="{accel*scale:.2f}" decel="{decel*scale:.2f}" '
                        f'speedFactor="1" tau="1" sigma="0.45"/>\n')
        # The vClass lets an obstruction occupy a permitted lane even on car-only
        # roadway. These objects are excluded from traffic counts and demand.
        for cls in FLEET:
            f.write(f'<vType id="barrier_{cls}" vClass="{cls}" length="4" maxSpeed="1">'
                    '<param key="has.rerouting.device" value="false"/></vType>\n')
        last_depart = -1
        for i, trip in enumerate(releases):
            if trip.departSec < last_depart or trip.id in seen:
                raise ValueError("Unsorted release schedule or duplicate ID")
            last_depart = trip.departSec
            seen.add(trip.id)
            cls = trip.vehicleClass
            key = _key(trip)
            variant, factor = rng.randrange(3), _speed_factor(drivers, FLEET[cls][4])
            if key not in used:
                a, b = entries.get(key[0]), exits.get(key[1])
                route = None
                if a and b and a.allows(cls) and b.allows(cls):
                    route, cost = net.getFastestPath(a, b, vClass=cls)
                if not route and strict:
                    raise ValueError(f"No legal route for {key}")
                used[key] = tuple(e.getID() for e in route or ())
            if not used[key]:
                free_flow.append(None)
                continue
            if key not in paths:
                name = f"r{len(paths)}"
                edges = quoteattr(" ".join(used[key]))
                f.write(f'<route id="{name}" edges={edges}/>\n')
                # Network free flow, including connectors, capped by class speed.
                top = FLEET[cls][1]
                excess = sum(e.getLength() * max(0, 1/top - 1/e.getSpeed()) for e in route)
                paths[key] = name, cost + excess
            route_id, seconds = paths[key]
            free_flow.append(seconds)
            f.write(f'<vehicle id="v{i}" route="{route_id}" type="{cls}{variant}" depart="{trip.departSec}" '
                    f'speedFactor="{factor:.4f}" departLane="best" departSpeed="max"/>\n')
        f.write("</routes>\n")
    return used, free_flow


def _key(trip):
    return trip.fromPortalId, trip.toPortalId, trip.vehicleClass


class Engine:
    """The session layer serializes calls, manages the wall clock and handles SET_SPEED.

    `routes` maps each requested (origin, destination, class) to the edges of its
    fastest empty-road path. It is () when the layout has no legal route. That is
    an error unless `strict` is off, as it is for redesigns.
    """

    _barrier = "b"  # how the SUMO ids of obstructions begin, unlike those of trips

    def __init__(self, scene: RoadScene, net_path: Path, releases: tuple[TripRelease, ...],
                 start_time: datetime, seed: int, scenario_id: str,
                 routing: str = "fastest", strict: bool = True):
        if routing not in ROUTING:
            raise ValueError(f"Unknown routing policy {routing}")
        if start_time.utcoffset() is None:
            raise ValueError("Start time must include a timezone")
        if not net_path.is_file():
            raise FileNotFoundError(net_path)
        self._start = start_time.astimezone(UTC)
        self._seed = seed
        self._scenario_id = scenario_id
        self._lanes = {lane.id: lane for lane in scene.lanes}
        self._releases = releases
        self._next = 0  # first release that is not due yet
        self._backlog = 0
        self._requested = Counter(map(_key, releases))
        self._due, self._admitted, self._completed, self._removed = (Counter() for _ in range(4))
        self._entered = {}
        self._active = {}
        self._events = {}
        self._blocks = {}
        self._block_seq = 0
        self._block_routes = {}
        self._history = deque(maxlen=WINDOW)
        self._stopped = set()
        self._proc = self._conn = None
        self.sim_sec = 0

        self._net = sumolib.net.readNet(str(net_path), withInternal=True)
        for lane in scene.lanes:
            road_lane = self._net.getLane(lane.id)
            if any(road_lane.allows(cls) != (cls in lane.allowedClasses) for cls in FLEET):
                raise ValueError(f"Scene permission mismatch on {lane.id}")
        self._tmp = TemporaryDirectory(prefix="interstate-")
        try:
            routes = Path(self._tmp.name) / "schedule.rou.xml"
            self.routes, self._free_flow = self._plan(scene, routes, strict)
            self._launch(self._options(net_path, routes, routing))
            self._subscribe()
        except BaseException:
            self.close()
            raise

    def _plan(self, scene, path, strict):
        return _routes(scene, self._net, self._releases, path, self._seed, strict)

    def _options(self, net_path, routes, routing):
        return ["-n", str(net_path), "-r", str(routes), "--seed", str(self._seed),
                "--step-length", "1", "--route-steps", "120", "--max-num-vehicles", "5000",
                "--time-to-teleport", "-1", "--max-depart-delay", "-1", "--collision.action", "warn",
                *ROUTING[routing]]

    def _launch(self, options):
        # TraCI's module globals are intentionally unused. Serialize the socket
        # reservation until SUMO binds it, then let scenarios run independently.
        with _START:
            port = sumolib.miscutils.getFreeSocketPort()
            if not port:
                raise RuntimeError("No local TraCI port available")
            self._proc = Popen([
                sumolib.checkBinary("sumo"), "--remote-port", str(port),
                "--no-step-log", "--no-warnings", *options,
            ], stdout=DEVNULL)
            deadline = monotonic() + 10
            while True:
                try:
                    self._conn = traci.connect(port, host="127.0.0.1", proc=self._proc, numRetries=0)
                    break
                except traci.exceptions.FatalTraCIError:
                    if monotonic() > deadline:
                        raise
                    sleep(.03)
        c = self._conn
        if c.getVersion()[1] != "SUMO 1.29.0":
            raise RuntimeError("SUMO 1.29.0 is required")
        self._anchor, self._view = [n.getID() for n in self._net.getNodes()[:2]]
        self._radius = self._net.getBBoxDiameter() + 100

    def _subscribe(self):
        c = self._conn
        c.simulation.subscribe([tc.VAR_DEPARTED_VEHICLES_IDS, tc.VAR_ARRIVED_VEHICLES_IDS])
        # Poll halting counts on every physics tick. Avoid decoding thousands
        # of vehicle poses during ticks which have no rendered frame.
        c.junction.subscribeContext(self._anchor, tc.CMD_GET_LANE_VARIABLE,
                                    self._radius, [tc.LAST_STEP_VEHICLE_HALTING_NUMBER])

    def _index(self, vid):
        """Which release a SUMO vehicle belongs to."""
        return int(vid[1:])

    def _length(self, trip):
        return FLEET[trip.vehicleClass][0]

    def lane_traffic(self, lane_id: str) -> LaneTraffic:
        """Read SUMO's current next links for the vehicles occupying one lane."""
        if lane_id not in self._lanes or lane_id.startswith(":"):
            raise KeyError(lane_id)
        next_lanes: Counter[str] = Counter()
        destinations: Counter[str] = Counter()
        for vid in self._conn.lane.getLastStepVehicleIDs(lane_id):
            if vid.startswith(self._barrier):
                continue
            destinations[self._releases[self._index(vid)].toPortalId] += 1
            links = self._conn.vehicle.getNextLinks(vid)
            if links and links[0][0] in self._lanes:
                next_lanes[links[0][0]] += 1
        return {
            "laneId": lane_id, "simSec": self.sim_sec, "vehicles": sum(destinations.values()),
            "simTimeISO": (self._start + timedelta(seconds=self.sim_sec)).astimezone(NY).isoformat(),
            "nextLanes": [{"laneId": target, "vehicles": count} for target, count in sorted(next_lanes.items())],
            "destinations": [{"portalId": target, "vehicles": count} for target, count in sorted(destinations.items())],
        }

    def _read_vehicles(self, *variables):
        """(vehicle, lane, *values) for each vehicle on the road, obstructions included."""
        return self._read(tc.CMD_GET_VEHICLE_VARIABLE, tc.VAR_LANE_ID, *variables)

    def _read(self, domain, place, *variables, near=None, radius=None):
        """(id, place, *values) for everything of one kind, or only what is close to junction `near`.

        Equivalent to a context subscription, but TraCI's own decoder spends longer
        on a frame than SUMO does on a step. The layout is that of the pinned 1.29.
        """
        c = self._conn
        near, radius = near or self._view, radius or self._radius
        result = c._sendCmd(tc.CMD_SUBSCRIBE_JUNCTION_CONTEXT, (tc.INVALID_DOUBLE_VALUE,) * 2, near,
                            "uD" + "u" * (len(variables) + 2), domain, radius,
                            len(variables) + 1, *variables, place)
        c.junction.unsubscribeContext(near, domain, radius)
        result.readLength()
        result.read("!B")
        result.readString()
        data, at = result._content, result._pos + 6
        count, = Struct("!i").unpack_from(data, at - 4)
        # Each value follows its variable, status and type bytes.
        size = Struct("!i")
        values = Struct("!" + "".join("3xdd" if v == tc.VAR_POSITION else "3xd" for v in variables) + "3xi")
        frame = []
        for _ in range(count):
            n, = size.unpack_from(data, at)
            at += 4 + n
            vid = data[at-n:at].decode()
            *numbers, n = values.unpack_from(data, at)
            at += values.size + n
            frame.append((vid, data[at-n:at].decode(), *numbers))
        return frame

    def _reconcile(self, present):
        """Account for vehicles that SUMO dropped before they reached their exit."""
        if present == len(self._active):
            return
        running = set(self._conn.vehicle.getIDList())
        for trip_id, vid in list(self._active.items()):
            if vid not in running:
                del self._active[trip_id], self._entered[vid]
                self._removed[_key(self._releases[self._index(vid)])] += 1
        if present != len(self._active):
            raise RuntimeError("Vehicles do not match the trips on the road")

    def observe(self) -> Observation:
        """Read the current state. step() already does this at every cadence."""
        traffic = defaultdict(list)
        present = 0
        for vid, lane_id, at, speed in self._read_vehicles(tc.VAR_LANEPOSITION, tc.VAR_SPEED):
            if not vid.startswith(self._barrier):
                traffic[lane_id].append((at, speed))
                present += 1
        self._reconcile(present)
        lanes = {}
        for lane_id, cars in traffic.items():
            slow = [(at, speed) for at, speed in cars if speed < SLOW_MPS]
            lanes[lane_id] = LaneReading(
                vehicles=len(cars), halting=sum(speed < .1 for _, speed in slow),
                mean_speed=sum(speed for _, speed in cars) / len(cars),
                tail_m=min(slow)[0] if slow else None, slow=len(slow))
        waiting = Counter()
        movements = {}
        for key, requested in self._requested.items():
            due, admitted = self._due[key], self._admitted[key]
            completed, removed = self._completed[key], self._removed[key]
            lost = 0 if self.routes[key] else due
            waiting[key[0]] += due - lost - admitted
            movements[key] = MovementCount(
                requested=requested, due=due, admitted=admitted, unreachable=lost,
                waiting=due - lost - admitted, traveling=admitted - completed - removed,
                completed=completed, removed=removed)
        return Observation(self.sim_sec, lanes, dict(waiting), movements)

    def close(self):
        if self._conn is not None:
            with suppress(traci.exceptions.FatalTraCIError, traci.TraCIException, OSError):
                self._conn.close(wait=False)
            self._conn = None
        if self._proc is not None:
            try:
                self._proc.wait(timeout=1)
            except TimeoutExpired:
                self._proc.kill()
                self._proc.wait()
            self._proc = None
        self._tmp.cleanup()

    def _place(self, lane_id):
        lane = self._net.getLane(lane_id)
        edge = lane.getEdge().getID()
        c = self._conn
        if edge not in self._block_routes:
            route_id = f"obstacle{len(self._block_routes)}"
            c.route.add(route_id, [edge])
            self._block_routes[edge] = route_id
        self._block_seq += 1
        barrier = f"{self._barrier}{self._block_seq}"
        # Slow admission until SUMO can safely place a stationary object in a
        # gap. Normal safe insertion and braking checks stay on throughout.
        c.lane.setMaxSpeed(lane_id, .1)
        try:
            c.vehicle.add(barrier, self._block_routes[edge],
                          typeID="barrier_" + self._lanes[lane_id].allowedClasses[0],
                          departLane=str(lane.getIndex()), departPos=str(lane.getLength() * .5))
            self._blocks[lane_id] = barrier
            c.vehicle.setSpeed(barrier, 0.)
            c.vehicle.setLaneChangeMode(barrier, 512)
        except Exception:
            self._remove(lane_id)
            raise

    def _remove(self, lane_id):
        self._stopped.discard(lane_id)
        barrier = self._blocks.pop(lane_id, None)
        if barrier is not None:
            self._conn.vehicle.remove(barrier)
        self._conn.lane.setMaxSpeed(lane_id, self._net.getLane(lane_id).getSpeed())

    def _clear(self, key):
        event = self._events.pop(key)
        if event.vehicleId:
            if event.vehicleId in self._active:
                self._conn.vehicle.setSpeed(self._active[event.vehicleId], -1)
        else:
            for lane_id in event.affectedLaneIds:
                self._remove(lane_id)

    def concerns(self, command: SimulationCommand) -> bool:
        """Whether the vehicle or event that a command names is on this road now."""
        p = command.payload
        if command.type == "HARD_BRAKE":
            return p.vehicleId in self._active
        return command.type != "CLEAR" or not p.eventId or p.eventId in self._events

    def _edge_lanes(self, lane_id):
        return [l.getID() for l in self._net.getLane(lane_id).getEdge().getLanes()]

    def check(self, command: SimulationCommand) -> list[str]:
        """The lanes a command would affect. Raises ValueError when it cannot be applied."""
        if command.scenarioId != self._scenario_id:
            raise ValueError("Command targets a different session")
        kind, p = command.type, command.payload
        if kind == "SET_SPEED":
            return []
        if kind == "CLEAR":
            if not self.concerns(command):
                raise ValueError("Event is not active")
            return []
        if len(self._events) >= 128 or command.commandId in self._events:
            raise ValueError("Duplicate event or too many incidents")
        if kind == "HARD_BRAKE":
            if not self.concerns(command) or any(e.vehicleId == p.vehicleId for e in self._events.values()):
                raise ValueError("Vehicle unavailable")
            return [self._conn.vehicle.getLaneID(self._active[p.vehicleId])]
        if p.laneId not in self._lanes or p.laneId.startswith(":"):
            raise ValueError("Select a non-junction lane")
        affected = self._edge_lanes(p.laneId) if kind == "AIRCRAFT_OBSTRUCTION" else [p.laneId]
        if any(l not in self._lanes or l in self._blocks or self._lanes[l].lengthM < 10 for l in affected):
            raise ValueError("Lane too short, unavailable or already obstructed")
        return affected

    def apply(self, command: SimulationCommand):
        affected = self.check(command)
        kind, p = command.type, command.payload
        if kind == "SET_SPEED":
            return
        if kind == "CLEAR":
            for key in [p.eventId] if p.eventId else list(self._events):
                self._clear(key)
            return
        vehicle_id = None
        if kind == "HARD_BRAKE":
            vehicle_id = p.vehicleId
            # SUMO retains its standard speed mode, including maximum deceleration.
            self._conn.vehicle.slowDown(self._active[vehicle_id], 0., float(p.durationSec))
        else:
            try:
                for lane_id in affected:
                    self._place(lane_id)
            except Exception:
                for lane_id in affected:
                    if lane_id in self._blocks:
                        self._remove(lane_id)
                raise
        self._events[command.commandId] = SimulationEvent(
            id=command.commandId, type=kind, startSimTime=self.sim_sec, durationSec=p.durationSec,
            affectedLaneIds=affected, vehicleId=vehicle_id, severity=1., seed=self._seed, fictional=True,
            provenance=ProvenanceRecord(sourceUrl=None, dateRetrieved=self._start.date().isoformat(),
                                        sourcePeriod="scenario", location=affected[0], quality="synthetic",
                                        assumptions=["User-triggered hypothetical event"]),
        )

    def _advance(self):
        """One simulated second. The vehicles that entered and those that arrived."""
        self._conn.simulationStep()
        movement = self._conn.simulation.getSubscriptionResults()
        return movement[tc.VAR_DEPARTED_VEHICLES_IDS], movement[tc.VAR_ARRIVED_VEHICLES_IDS]

    def _longest_queue(self):
        counts = self._conn.junction.getContextSubscriptionResults(self._anchor)
        return max((v[tc.LAST_STEP_VEHICLE_HALTING_NUMBER] - (lid in self._stopped)
                    for lid, v in counts.items()), default=0)

    def step(self, seconds: int) -> list[Observation]:
        """Advance, returning one observation per CADENCE_SEC of simulated time."""
        if seconds < 0:
            raise ValueError("Cannot reverse time")
        observations = []
        for _ in range(seconds):
            departures, arrivals = self._advance()
            self.sim_sec += 1
            while self._next < len(self._releases) and self._releases[self._next].departSec < self.sim_sec:
                key = _key(self._releases[self._next])
                self._due[key] += 1
                self._backlog += bool(self.routes[key])
                self._next += 1
            entries = 0
            for vid in departures:
                if vid.startswith(self._barrier):
                    for lane_id, barrier in self._blocks.items():
                        if barrier == vid:
                            self._stopped.add(lane_id)
                            self._conn.lane.setMaxSpeed(lane_id, self._net.getLane(lane_id).getSpeed())
                    continue
                # Both departure and arrival notifications report the end
                # of the tick. Subtract like timestamps for trip duration.
                self._entered[vid] = self.sim_sec
                trip = self._releases[self._index(vid)]
                self._active[trip.id] = vid
                self._admitted[_key(trip)] += 1
                entries += 1
            self._backlog -= entries
            exits = trips = delay = 0
            for vid in arrivals:
                if vid.startswith(self._barrier):
                    continue
                i = self._index(vid)
                self._active.pop(self._releases[i].id)
                self._completed[_key(self._releases[i])] += 1
                duration = self.sim_sec - self._entered.pop(vid)
                trips += duration
                delay += max(0., duration - self._free_flow[i])
                exits += 1
            self._history.append((entries, exits, trips, delay, max(0, self._longest_queue())))
            if self.sim_sec % CADENCE_SEC == 0:
                observations.append(self.observe())
            for key, event in list(self._events.items()):
                if self.sim_sec >= event.startSimTime + event.durationSec:
                    self._clear(key)
        return observations

    def snapshot(self, speed_target: int, catching_up: bool) -> SimulationSnapshot:
        vehicles = []
        traffic = defaultdict(list)
        for vid, lane_id, x, y, angle, speed in self._read_vehicles(tc.VAR_POSITION, tc.VAR_ANGLE, tc.VAR_SPEED):
            if vid.startswith(self._barrier):
                continue
            trip = self._releases[self._index(vid)]
            if lane_id not in self._lanes:
                raise RuntimeError("SUMO lane missing from RoadScene")
            vehicle = VehicleState(id=trip.id, vehicleClass=trip.vehicleClass, laneId=lane_id,
                                   x=x, y=y, yaw=radians(90 - angle),
                                   lengthM=self._length(trip), speedMps=speed)
            traffic[lane_id].append(vehicle)
            vehicles.append(vehicle)
        self._reconcile(len(vehicles))
        states = []
        for lid, lane in self._lanes.items():
            cars = traffic[lid]
            n = len(cars)
            states.append(LaneState(
                laneId=lid, closed=lid in self._blocks,
                meanSpeedMps=sum(v.speedMps for v in cars)/n if n else None,
                occupancy=min(1., sum(v.lengthM for v in cars)/lane.lengthM),
                densityVehPerKm=n * 1000 / lane.lengthM, queued=sum(v.speedMps < .1 for v in cars),
            ))
        entries = exits = trips = delay = max_queue = 0
        for entered, finished, seconds, lost, queue in self._history:
            entries += entered
            exits += finished
            trips += seconds
            delay += lost
            max_queue = max(max_queue, queue)
        metrics = Metrics(
            windowSec=len(self._history), entries=entries, exits=exits,
            completedTrips=exits, backlog=self._backlog,
            meanTripSec=trips/exits if exits else None, meanDelaySec=delay/exits if exits else None,
            meanSpeedMps=sum(v.speedMps for v in vehicles)/len(vehicles) if vehicles else None,
            maxQueueVeh=max_queue,
            throughputVehPerHour=exits * 3600 / WINDOW if len(self._history) == WINDOW else None,
        )
        instant = self._start + timedelta(seconds=self.sim_sec)
        return SimulationSnapshot(
            scenarioId=self._scenario_id, simTimeISO=instant.astimezone(NY).isoformat(), simSec=self.sim_sec,
            speedTarget=speed_target, catchingUp=catching_up, vehicles=vehicles, laneState=states,
            metrics=metrics, events=list(self._events.values()),
        )
