"""A bounded, single-process simulation clock independent of WebSocket clients."""

import asyncio
import logging
import secrets
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from datetime import UTC, datetime
from functools import partial
from time import monotonic
from zoneinfo import ZoneInfo

from anyio import to_thread
from fastapi import HTTPException

from . import demand
from .traffic_info import build_info, fingerprint
from .contracts import (AdvancePayload, CommandAck, RunReport, SessionInfo, SessionRequest,
                        SimulationCommand, SimulationSnapshot, SpeedPayload, TestDefinition)
from .engine import Engine, LaneTraffic
from .runs import Finished, Run, run_key
from .scenarios import Bundle, Scenario
from .street import StreetEngine, load_trips

log = logging.getLogger(__name__)
MAX_ENGINES = 4
MAX_VIEWERS = 8
MAX_COMMANDS = 4096
RECONNECT_SEC = 45
MAX_LIFETIME_SEC = 3600
FRAME_SEC = 0.1
MAX_BATCH_SEC = 24
MAX_ADVANCE_BATCH_SEC = 120
IDLE_SEC = 5  # without a viewer, before a session makes way for a new one
CAPACITY_WAIT_SEC = 3
NY = ZoneInfo("America/New_York")


class RateLimit:
    """Rolling window. Instances are owned by the API event loop."""

    def __init__(self, limit: int, period: int):
        self.limit, self.period = limit, period
        self.arrivals = deque()

    def check(self):
        now = monotonic()
        while self.arrivals and self.arrivals[0] <= now - self.period:
            self.arrivals.popleft()
        if len(self.arrivals) >= self.limit:
            raise HTTPException(429, "Rate limit reached")
        self.arrivals.append(now)


class Session:
    """The engine and its optional control run advance and publish in lockstep.

    `scenario` decides who travels when. The engines run `design` and `reference`,
    which may be different roads. Both are the scenario itself by default. Naming a
    bundle or a test makes this an experiment, whose frames carry its findings.

    On a street with two layouts, `design` and `reference` are layouts. They share
    the street's own trips, and an incident happens on both so that the test is fair.
    """

    def __init__(self, scenario: Scenario, request: SessionRequest, design: Bundle | None = None,
                 reference: Bundle | None = None, test: TestDefinition | None = None, routing: str = "fastest"):
        design, reference = design or scenario, reference or scenario
        self.id = secrets.token_urlsafe(32)
        baseline = secrets.token_urlsafe(32) if request.compare else None
        self.test = test
        self.duration = (test.cutoffSec if test else scenario.window.durationSec if scenario.window
                         else demand.DEFAULT_DURATION_SEC)
        self.mirrored = bool(design.layout and baseline)
        start = datetime.fromisoformat(request.startTimeISO).astimezone(NY)
        # The trips come from the original road, before any redesign gets a say.
        self.traffic_info = build_info(scenario)
        if design.layout:
            releases, opening, schedule_hash = load_trips()
            if start != opening:
                raise ValueError("The trips are for another time")
        else:
            releases = demand.freeze(scenario.scene, start, self.duration, request.seed, scenario.profile)
            schedule_hash = demand.schedule_hash(releases)
        if fingerprint(scenario) != self.traffic_info.modelFingerprint:
            raise ValueError('Demand inputs changed while freezing the release schedule')
        sides = {self.id: design, **({baseline: reference} if baseline else {})}
        named = {}
        if design.layout:
            named["layout"] = design.layout
            if baseline:
                named["referenceSceneVersion"] = reference.scene.version
        if design.reference:
            named["bundleId"] = design.reference.bundleId
            if baseline:
                named |= {"referenceBundleId": reference.reference.bundleId,
                          "referenceSceneVersion": reference.scene.version}
        self.info = SessionInfo(
            scenarioId=self.id, sceneId=scenario.id, sceneVersion=design.scene.version,
            baselineId=baseline, demandQuality=demand.quality(scenario.profile),
            odScheduleHash=schedule_hash, **named,
        )
        self.speed = request.speedTarget
        self.target: int | None = None  # where an accelerated advance ends
        self.engines: dict[str, Engine] = {}
        self.runs: dict[str, Run] = {}
        self.run_keys = {key: run_key(bundle.reference.bundleId, schedule_hash, request.seed, routing,
                                      start.astimezone(UTC).isoformat(), self.duration)
                         for key, bundle in sides.items() if bundle.reference}
        self.disturbed = False  # by a player's incident, so not a reference for anything
        self.finished: Finished | None = None
        self.lock = asyncio.Lock()
        self.stop = asyncio.Event()
        self.acknowledged: dict[str, tuple[SimulationCommand, CommandAck]] = {}
        self.commands = RateLimit(20, 1)
        self.lane_reads = RateLimit(8, 1)
        self.viewers = 0
        self.frames: dict[str, SimulationSnapshot] = {}
        with ExitStack() as stack:
            for key, bundle in sides.items():
                if bundle.layout:
                    engine = StreetEngine(bundle.scene, bundle.network, releases, start, request.seed, key,
                                          bundle.layout)
                else:
                    engine = Engine(bundle.scene, bundle.network, releases, start, request.seed, key,
                                    routing, isinstance(bundle, Scenario))
                stack.callback(engine.close)
                self.engines[key] = engine
                if bundle.reference:
                    self.runs[key] = run = Run(bundle, scenario.scene, test)
                    run.observe(engine.observe())
            # Closed before the engines, so none is torn down in the middle of a step.
            self.pool = stack.enter_context(ThreadPoolExecutor(len(sides)))
            self.frames = self._snapshot(False)
            self.resources = stack.pop_all()
        self.created = self.last_contact = self.anchor_wall = monotonic()
        self.anchor_sim = 0
        self.batch_limit = MAX_BATCH_SEC

    @property
    def sim_sec(self) -> int:
        return self.engines[self.id].sim_sec

    def _snapshot(self, behind: bool) -> dict[str, SimulationSnapshot]:
        frames = {key: engine.snapshot(self.speed, behind) for key, engine in self.engines.items()}
        return {key: frame.model_copy(update=self.runs[key].fields()) if key in self.runs else frame
                for key, frame in frames.items()}

    async def report(self, key: str) -> RunReport:
        async with self.lock:
            return self.runs[key].report(self.info.odScheduleHash)

    async def lane_traffic(self, key: str, lane_id: str) -> LaneTraffic:
        if self.info.sceneId != "turnpike14":
            raise HTTPException(404, "Lane inspection is available on Exit 14")
        self.lane_reads.check()
        async with self.lock:
            if self.stop.is_set():
                raise HTTPException(410, "Session closed")
            try:
                return await to_thread.run_sync(self.engines[key].lane_traffic, lane_id)
            except KeyError:
                raise HTTPException(404, "Lane not found") from None

    def _advance(self, seconds: int, behind: bool):
        batches = list(self.pool.map(lambda engine: engine.step(seconds), self.engines.values()))
        for key, batch in zip(self.engines, batches):
            if key in self.runs:
                for observation in batch:
                    self.runs[key].observe(observation)
        if self.sim_sec >= self.duration:
            self.speed = 0
            behind = False
        return self._snapshot(behind)

    async def _tick(self):
        # Cap work per iteration, retaining the entire outstanding time debt.
        async with self.lock:
            if self.stop.is_set() or not self.speed and self.target is None:
                return
            if self.target is not None:
                goal, limit, slack = self.target, MAX_ADVANCE_BATCH_SEC, 0
            else:
                goal = self.anchor_sim + int((monotonic() - self.anchor_wall) * self.speed)
                limit, slack = MAX_BATCH_SEC, self.speed / 4
            due = min(goal, self.duration) - self.sim_sec
            if due > 0:
                n = min(due, self.batch_limit, limit)
                start = monotonic()
                self.frames = await to_thread.run_sync(self._advance, n, due - n > slack)
                elapsed = max(0.001, monotonic() - start)
                # Estimate how many 1s steps fit in one frame. Shorten slow
                # batches to keep command and snapshot latency bounded.
                self.batch_limit = max(1, min(limit, round(n * FRAME_SEC / elapsed)))
                if self.sim_sec >= self.duration and self.finished and self.test:
                    for key, run in self.runs.items():
                        if key != self.id or not self.disturbed:
                            self.finished.put(self.run_keys[key], run)
            if self.target is not None and self.sim_sec >= self.target:
                self._resume()

    def _resume(self):
        """Follow the wall clock from here, at the current speed."""
        self.target = None
        self.anchor_sim, self.anchor_wall = self.sim_sec, monotonic()

    async def run(self):
        try:
            while not self.stop.is_set():
                now = monotonic()
                if now - self.created > MAX_LIFETIME_SEC:
                    break
                if not self.viewers and now - self.last_contact > RECONNECT_SEC:
                    break
                await self._tick()
                # An advance continues at once. Commands waiting for the lock still go first.
                timeout = 0.001 if self.target is not None else max(0.001, FRAME_SEC - (monotonic() - now))
                try:
                    await asyncio.wait_for(self.stop.wait(), timeout)
                except TimeoutError:
                    pass
        except Exception as exc:
            log.error("Clock stopped (%s)", type(exc).__name__)
        finally:
            self.stop.set()
            async with self.lock:
                await to_thread.run_sync(self.resources.close)

    def _incident(self, cmd: SimulationCommand):
        """Apply to the main engine, or on a mirrored pair to both or neither.

        There a vehicle may be on one street only. Then only that street is concerned.
        """
        if not self.mirrored:
            self.engines[self.id].apply(cmd)
            return
        orders = [(engine, cmd.model_copy(update={"scenarioId": key}))
                  for key, engine in self.engines.items() if engine.concerns(cmd)]
        if not orders:
            raise ValueError("Not on either street")
        for engine, order in orders:
            engine.check(order)
        for engine, order in orders:
            engine.apply(order)

    async def apply(self, cmd: SimulationCommand) -> CommandAck:
        self.commands.check()
        async with self.lock:
            if self.stop.is_set():
                raise HTTPException(410, "Session closed")
            previous = self.acknowledged.get(cmd.commandId)
            if previous:
                if previous[0] != cmd:
                    raise HTTPException(409, "Command ID already used")
                return previous[1]
            if len(self.acknowledged) >= MAX_COMMANDS:
                raise HTTPException(429, "Session command limit reached")
            if self.sim_sec >= self.duration:
                raise HTTPException(409, "Schedule complete")
            if isinstance(cmd.payload, SpeedPayload):
                # Also ends an advance early.
                if self.speed != cmd.payload.speedTarget or self.target is not None:
                    self._resume()
                    self.speed = cmd.payload.speedTarget
            elif isinstance(cmd.payload, AdvancePayload):
                if not self.sim_sec <= cmd.payload.simSec <= self.duration:
                    raise HTTPException(422, "Time already passed or beyond the schedule")
                self.target = cmd.payload.simSec
            else:
                self.disturbed = True
                try:
                    await to_thread.run_sync(self._incident, cmd)
                except ValueError:
                    raise HTTPException(422, "Action unavailable for this target") from None
                except Exception:
                    self.stop.set()
                    raise HTTPException(503, "Simulation unavailable") from None
            try:
                self.frames = await to_thread.run_sync(self._snapshot, self.target is not None)
            except Exception:
                self.stop.set()
                raise HTTPException(503, "Simulation unavailable") from None
            ack = CommandAck(commandId=cmd.commandId, appliedAtSimSec=self.sim_sec)
            self.acknowledged[cmd.commandId] = cmd, ack
            self.last_contact = monotonic()
            return ack


class Sessions:
    """Reserve capacity before launching SUMO and release it only after cleanup."""

    def __init__(self):
        self.by_id: dict[str, Session] = {}
        self.tasks: dict[Session, asyncio.Task] = {}
        self.used = 0
        self.starting: set[asyncio.Task] = set()
        self.starts = RateLimit(20, 60)
        self.finished = Finished()

    async def _make_room(self, count: int):
        """A retest starts its pair before the old one is dropped. If another pair is
        still closing or was abandoned, wait for it instead of failing."""
        deadline = monotonic() + CAPACITY_WAIT_SEC
        while self.used + count > MAX_ENGINES:
            idle = [s for s in self.tasks if not s.viewers and monotonic() - s.last_contact > IDLE_SEC]
            if idle and not any(s.stop.is_set() for s in self.tasks):
                min(idle, key=lambda s: s.last_contact).stop.set()
            elif monotonic() > deadline:
                raise HTTPException(503, "Simulation capacity reached")
            await asyncio.sleep(.05)

    async def create(self, scenario: Scenario, request: SessionRequest, **options):
        """`options` are the design, reference, test and routing of Session."""
        self.starts.check()
        count = 2 if request.compare else 1
        await self._make_room(count)
        self.used += count
        # If the HTTP client drops out during startup, retain ownership of the
        # process until its session expires or the application shuts down.
        task = asyncio.create_task(self._start(scenario, request, count, options))
        self.starting.add(task)
        task.add_done_callback(self.starting.discard)
        return await asyncio.shield(task)

    async def _start(self, scenario, request, count, options):
        try:
            session = await to_thread.run_sync(partial(Session, scenario, request, **options))
        except BaseException as exc:
            self.used -= count
            if isinstance(exc, Exception):
                log.error("Session startup failed (%s)", type(exc).__name__)
                raise HTTPException(503, "Simulation startup failed") from None
            raise
        session.finished = self.finished
        for key in session.engines:
            self.by_id[key] = session
        self.tasks[session] = asyncio.create_task(self._run(session))
        return session.info

    async def _run(self, session: Session):
        try:
            await session.run()
        finally:
            for key in session.engines:
                self.by_id.pop(key, None)
            self.used -= len(session.engines)
            self.tasks.pop(session, None)

    def get(self, key: str) -> Session:
        s = self.by_id.get(key)
        if s is None or s.stop.is_set():
            raise HTTPException(404, "Session not found")
        return s

    async def remove(self, session: Session):
        session.stop.set()
        await asyncio.shield(self.tasks[session])

    async def shutdown(self):
        await asyncio.gather(*self.starting, return_exceptions=True)
        for session in self.tasks:
            session.stop.set()
        await asyncio.gather(*self.tasks.values(), return_exceptions=True)
