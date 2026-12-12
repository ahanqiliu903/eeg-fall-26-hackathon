"""One synchronous, single-owner SUMO process per scenario. See docs/TECHNICAL.md for wire units."""

from collections import defaultdict, deque
from contextlib import suppress
from datetime import UTC, datetime, timedelta
from math import radians
from pathlib import Path
from random import Random
from subprocess import DEVNULL, Popen, TimeoutExpired
from tempfile import TemporaryDirectory
from threading import Lock
from time import monotonic, sleep
from xml.sax.saxutils import quoteattr
from zoneinfo import ZoneInfo

import sumolib
import traci
from traci import constants as tc

from .contracts import (LaneState, Metrics, ProvenanceRecord, RoadScene, SimulationCommand,
                        SimulationEvent, SimulationSnapshot, TripRelease, VehicleState)

NY = ZoneInfo("America/New_York")
WINDOW = 300
# Illustrative Krauss / LC2013 fleet, SI units. SUMO samples the speed factors
# per vehicle at load using the session seed.
FLEET = {
    # length, top speed, acceleration, deceleration, driver speed deviation
    "passenger": (4.5, 36, 2.6, 4.5, .09),
    "truck": (15, 25, 1.2, 3.5, .05),
    "bus": (12, 27, 1.5, 4, .05),
}
_START = Lock()


def _routes(scene, net, releases, path, seed):
    """Freeze class-legal fastest paths once per OD. SUMO streams the sorted XML."""
    entries = {p.id: net.getLane(p.laneIds[0]).getEdge() for p in scene.portals if p.kind == "entry"}
    exits = {p.id: net.getLane(p.laneIds[0]).getEdge() for p in scene.portals if p.kind == "exit"}
    rng = Random(seed)
    paths = {}
    free_flow = []
    seen = set()
    with path.open("w", encoding="utf-8") as f:
        f.write("<routes>\n")
        for cls, (length, top, accel, decel, dev) in FLEET.items():
            for variant, scale in enumerate((.9, 1., 1.1)):
                f.write(f'<vType id="{cls}{variant}" vClass="{cls}" carFollowModel="Krauss" '
                        f'laneChangeModel="LC2013" length="{length}" maxSpeed="{top}" '
                        f'accel="{accel*scale:.2f}" decel="{decel*scale:.2f}" '
                        f'speedFactor="normc(1,{dev},0.8,1.15)" tau="1" sigma="0.45"/>\n')
        # The vClass lets an obstruction occupy a permitted lane even on car-only
        # roadway. These objects are excluded from traffic counts and demand.
        for cls in FLEET:
            f.write(f'<vType id="barrier_{cls}" vClass="{cls}" length="4" maxSpeed="1"/>\n')
        last_depart = -1
        for i, trip in enumerate(releases):
            if trip.departSec < last_depart or trip.id in seen:
                raise ValueError("Unsorted release schedule or duplicate ID")
            last_depart = trip.departSec
            seen.add(trip.id)
            cls = trip.vehicleClass
            key = (trip.fromPortalId, trip.toPortalId, cls)
            if key not in paths:
                a, b = entries.get(key[0]), exits.get(key[1])
                if a is None or b is None or not a.allows(cls) or not b.allows(cls):
                    raise ValueError(f"Invalid origin or destination for {key}")
                route, cost = net.getFastestPath(a, b, vClass=cls)
                if not route:
                    raise ValueError(f"No legal route for {key}")
                name = f"r{len(paths)}"
                edges = quoteattr(" ".join(e.getID() for e in route))
                f.write(f'<route id="{name}" edges={edges}/>\n')
                # Network free flow, including connectors, capped by class speed.
                top = FLEET[cls][1]
                excess = sum(e.getLength() * max(0, 1/top - 1/e.getSpeed()) for e in route)
                paths[key] = name, cost + excess
            route_id, seconds = paths[key]
            free_flow.append(seconds)
            f.write(f'<vehicle id="v{i}" route="{route_id}" type="{cls}{rng.randrange(3)}" depart="{trip.departSec}" '
                    'departLane="best" departSpeed="max"/>\n')
        f.write("</routes>\n")
    return free_flow


class Engine:
    """The session layer serializes calls, manages the wall clock and handles SET_SPEED."""

    def __init__(self, scene: RoadScene, net_path: Path, releases: tuple[TripRelease, ...],
                 start_time: datetime, seed: int, scenario_id: str):
        if start_time.utcoffset() is None:
            raise ValueError("Start time must include a timezone")
        if not net_path.is_file():
            raise FileNotFoundError(net_path)
        self._start = start_time.astimezone(UTC)
        self._seed = seed
        self._scenario_id = scenario_id
        self._lanes = {lane.id: lane for lane in scene.lanes}
        self._releases = releases
        self._due = 0
        self._admitted = 0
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
            self._free_flow = _routes(scene, self._net, releases, routes, seed)
            self._launch(net_path, routes)
        except BaseException:
            self.close()
            raise

    def _launch(self, net_path, routes):
        # TraCI's module globals are intentionally unused. Serialize the socket
        # reservation until SUMO binds it, then let scenarios run independently.
        with _START:
            port = sumolib.miscutils.getFreeSocketPort()
            if not port:
                raise RuntimeError("No local TraCI port available")
            self._proc = Popen([
                sumolib.checkBinary("sumo"), "-n", str(net_path), "-r", str(routes),
                "--remote-port", str(port), "--seed", str(self._seed),
                "--step-length", "1", "--route-steps", "120", "--max-num-vehicles", "5000",
                "--time-to-teleport", "-1", "--max-depart-delay", "-1", "--collision.action", "warn",
                "--no-step-log", "--no-warnings",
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
        c.simulation.subscribe([tc.VAR_DEPARTED_VEHICLES_IDS, tc.VAR_ARRIVED_VEHICLES_IDS])
        # Poll halting counts on every physics tick. Avoid decoding thousands
        # of vehicle poses during ticks which have no rendered frame.
        self._anchor, self._view = [n.getID() for n in self._net.getNodes()[:2]]
        self._radius = self._net.getBBoxDiameter() + 100
        c.junction.subscribeContext(self._anchor, tc.CMD_GET_LANE_VARIABLE,
                                    self._radius, [tc.LAST_STEP_VEHICLE_HALTING_NUMBER])

    def _read_vehicles(self):
        junction = self._conn.junction
        junction.subscribeContext(self._view, tc.CMD_GET_VEHICLE_VARIABLE, self._radius,
                                  [tc.VAR_POSITION, tc.VAR_ANGLE, tc.VAR_LANE_ID, tc.VAR_SPEED])
        frame = junction.getContextSubscriptionResults(self._view) or {}
        junction.unsubscribeContext(self._view, tc.CMD_GET_VEHICLE_VARIABLE, self._radius)
        return frame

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
        barrier = f"b{self._block_seq}"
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

    def apply(self, command: SimulationCommand):
        if command.scenarioId != self._scenario_id:
            raise ValueError("Command targets a different session")
        kind, p = command.type, command.payload
        if kind == "SET_SPEED":
            return
        if kind == "CLEAR":
            if p.eventId and p.eventId not in self._events:
                raise ValueError("Event is not active")
            for key in [p.eventId] if p.eventId else list(self._events):
                self._clear(key)
            return
        if len(self._events) >= 128 or command.commandId in self._events:
            raise ValueError("Duplicate event or too many incidents")
        vehicle_id = None
        if kind == "HARD_BRAKE":
            vehicle_id = p.vehicleId
            if vehicle_id not in self._active or any(e.vehicleId == vehicle_id for e in self._events.values()):
                raise ValueError("Vehicle unavailable")
            target = self._active[vehicle_id]
            affected = [self._conn.vehicle.getLaneID(target)]
            # SUMO retains its standard speed mode, including maximum deceleration.
            self._conn.vehicle.slowDown(target, 0., float(p.durationSec))
        else:
            if p.laneId not in self._lanes or p.laneId.startswith(":"):
                raise ValueError("Select a non-junction lane")
            affected = [p.laneId]
            if kind == "AIRCRAFT_OBSTRUCTION":
                affected = [l.getID() for l in self._net.getLane(p.laneId).getEdge().getLanes()]
            if any(l not in self._lanes or l in self._blocks or self._lanes[l].lengthM < 10 for l in affected):
                raise ValueError("Lane too short, unavailable or already obstructed")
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

    def step(self, seconds: int):
        if seconds < 0:
            raise ValueError("Cannot reverse time")
        for _ in range(seconds):
            self._conn.simulationStep()
            self.sim_sec += 1
            while self._due < len(self._releases) and self._releases[self._due].departSec < self.sim_sec:
                self._due += 1
            movement = self._conn.simulation.getSubscriptionResults()
            arrivals = movement[tc.VAR_ARRIVED_VEHICLES_IDS]
            entries = 0
            for vid in movement[tc.VAR_DEPARTED_VEHICLES_IDS]:
                if vid.startswith("b"):
                    for lane_id, barrier in self._blocks.items():
                        if barrier == vid:
                            self._stopped.add(lane_id)
                            self._conn.lane.setMaxSpeed(lane_id, self._net.getLane(lane_id).getSpeed())
                    continue
                # Both departure and arrival notifications report the end
                # of the tick. Subtract like timestamps for trip duration.
                self._entered[vid] = self.sim_sec
                self._active[self._releases[int(vid[1:])].id] = vid
                entries += 1
            self._admitted += entries
            exits = trips = delay = 0
            for vid in arrivals:
                if vid.startswith("b"):
                    continue
                i = int(vid[1:])
                self._active.pop(self._releases[i].id)
                duration = self.sim_sec - self._entered.pop(vid)
                trips += duration
                delay += max(0., duration - self._free_flow[i])
                exits += 1
            counts = self._conn.junction.getContextSubscriptionResults(self._anchor)
            largest = max((v[tc.LAST_STEP_VEHICLE_HALTING_NUMBER] - (lid in self._stopped)
                           for lid, v in counts.items()), default=0)
            self._history.append((entries, exits, trips, delay, max(0, largest)))
            for key, event in list(self._events.items()):
                if self.sim_sec >= event.startSimTime + event.durationSec:
                    self._clear(key)

    def snapshot(self, speed_target: int, catching_up: bool) -> SimulationSnapshot:
        vehicles = []
        traffic = defaultdict(list)
        for vid, v in self._read_vehicles().items():
            if vid.startswith("b"):
                continue
            trip = self._releases[int(vid[1:])]
            lane_id = v[tc.VAR_LANE_ID]
            if lane_id not in self._lanes:
                raise RuntimeError("SUMO lane missing from RoadScene")
            x, y = v[tc.VAR_POSITION]
            vehicle = VehicleState(id=trip.id, vehicleClass=trip.vehicleClass, laneId=lane_id,
                                   x=x, y=y, yaw=radians(90 - v[tc.VAR_ANGLE]),
                                   lengthM=FLEET[trip.vehicleClass][0], speedMps=v[tc.VAR_SPEED])
            traffic[lane_id].append(vehicle)
            vehicles.append(vehicle)
        if len(vehicles) != len(self._active):
            raise RuntimeError("Incomplete SUMO context, refusing partial snapshot")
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
            completedTrips=exits, backlog=self._due - self._admitted,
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
