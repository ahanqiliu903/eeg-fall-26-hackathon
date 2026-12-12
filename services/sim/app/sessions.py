"""A bounded, single-process simulation clock independent of WebSocket clients."""

import asyncio
import logging
import secrets
from collections import deque
from contextlib import ExitStack
from datetime import datetime
from time import monotonic
from zoneinfo import ZoneInfo

from anyio import to_thread
from fastapi import HTTPException

from . import demand
from .contracts import (CommandAck, SessionInfo, SessionRequest, SimulationCommand,
                        SimulationSnapshot, SpeedPayload)
from .engine import Engine
from .scenarios import Scenario

log = logging.getLogger(__name__)
MAX_ENGINES = 4
MAX_VIEWERS = 8
MAX_COMMANDS = 4096
RECONNECT_SEC = 45
MAX_LIFETIME_SEC = 3600
FRAME_SEC = 0.1
MAX_BATCH_SEC = 24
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
    """The engine and its optional control run advance and publish in lockstep."""

    def __init__(self, scenario: Scenario, request: SessionRequest):
        scene, profile = scenario.scene, scenario.profile
        self.id = secrets.token_urlsafe(32)
        baseline = secrets.token_urlsafe(32) if request.compare else None
        start = datetime.fromisoformat(request.startTimeISO).astimezone(NY)
        releases = demand.freeze(scene, start, demand.DEFAULT_DURATION_SEC, request.seed, profile)
        self.info = SessionInfo(
            scenarioId=self.id, sceneId=scenario.id, sceneVersion=scene.version,
            baselineId=baseline, demandQuality=demand.quality(profile),
            odScheduleHash=demand.schedule_hash(releases),
        )
        self.speed = request.speedTarget
        self.engines: dict[str, Engine] = {}
        self.lock = asyncio.Lock()
        self.stop = asyncio.Event()
        self.acknowledged: dict[str, tuple[SimulationCommand, CommandAck]] = {}
        self.commands = RateLimit(20, 1)
        self.viewers = 0
        self.frames: dict[str, SimulationSnapshot] = {}
        with ExitStack() as stack:
            for key in (self.id, baseline):
                if key:
                    engine = Engine(scene, scenario.network, releases, start, request.seed, key)
                    stack.callback(engine.close)
                    self.engines[key] = engine
            self.frames = self._snapshot(False)
            self.resources = stack.pop_all()
        self.created = self.last_contact = self.anchor_wall = monotonic()
        self.anchor_sim = 0
        self.batch_limit = MAX_BATCH_SEC

    @property
    def sim_sec(self) -> int:
        return self.engines[self.id].sim_sec

    def _snapshot(self, behind: bool) -> dict[str, SimulationSnapshot]:
        return {key: engine.snapshot(self.speed, behind) for key, engine in self.engines.items()}

    def _advance(self, seconds: int, behind: bool):
        for engine in self.engines.values():
            engine.step(seconds)
        if self.sim_sec >= demand.DEFAULT_DURATION_SEC:
            self.speed = 0
            behind = False
        return self._snapshot(behind)

    async def _tick(self):
        # Cap work per iteration, retaining the entire outstanding time debt.
        async with self.lock:
            if not self.speed or self.stop.is_set():
                return
            goal = self.anchor_sim + int((monotonic() - self.anchor_wall) * self.speed)
            due = min(goal, demand.DEFAULT_DURATION_SEC) - self.sim_sec
            if due > 0:
                n = min(due, self.batch_limit)
                start = monotonic()
                self.frames = await to_thread.run_sync(self._advance, n, due - n > self.speed / 4)
                elapsed = max(0.001, monotonic() - start)
                # Estimate how many 1s steps fit in one frame. Shorten slow
                # batches to keep command and snapshot latency bounded.
                self.batch_limit = max(1, min(MAX_BATCH_SEC, round(n * FRAME_SEC / elapsed)))

    async def run(self):
        try:
            while not self.stop.is_set():
                now = monotonic()
                if now - self.created > MAX_LIFETIME_SEC:
                    break
                if not self.viewers and now - self.last_contact > RECONNECT_SEC:
                    break
                await self._tick()
                timeout = max(0.001, FRAME_SEC - (monotonic() - now))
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
            if self.sim_sec >= demand.DEFAULT_DURATION_SEC:
                raise HTTPException(409, "Schedule complete")
            if isinstance(cmd.payload, SpeedPayload):
                if self.speed != cmd.payload.speedTarget:
                    self.anchor_sim, self.anchor_wall = self.sim_sec, monotonic()
                    self.speed = cmd.payload.speedTarget
            else:
                try:
                    await to_thread.run_sync(self.engines[self.id].apply, cmd)
                except ValueError:
                    raise HTTPException(422, "Action unavailable for this target") from None
                except Exception:
                    self.stop.set()
                    raise HTTPException(503, "Simulation unavailable") from None
            try:
                self.frames = await to_thread.run_sync(self._snapshot, False)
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
        self.starts = RateLimit(8, 60)

    async def create(self, scenario: Scenario, request: SessionRequest):
        self.starts.check()
        count = 2 if request.compare else 1
        if self.used + count > MAX_ENGINES:
            raise HTTPException(503, "Simulation capacity reached")
        self.used += count
        # If the HTTP client drops out during startup, retain ownership of the
        # process until its session expires or the application shuts down.
        task = asyncio.create_task(self._start(scenario, request, count))
        self.starting.add(task)
        task.add_done_callback(self.starting.discard)
        return await asyncio.shield(task)

    async def _start(self, scenario, request, count):
        try:
            session = await to_thread.run_sync(Session, scenario, request)
        except BaseException as exc:
            self.used -= count
            if isinstance(exc, Exception):
                log.error("Session startup failed (%s)", type(exc).__name__)
                raise HTTPException(503, "Simulation startup failed") from None
            raise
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
