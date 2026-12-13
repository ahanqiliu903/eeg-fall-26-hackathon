"""Public simulation API. Run one ASGI worker per service instance."""

import asyncio
import os
from contextlib import asynccontextmanager
from datetime import datetime
from importlib.metadata import version
from pathlib import Path
from time import monotonic

from anyio import CapacityLimiter, to_thread
from fastapi import FastAPI, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from . import demand
from .traffic_info import build_info
from .contracts import TrafficProfileInfo
from .compiler import CompileError, bundle_cache_dir, compile_design
from .contracts import (CommandAck, CompiledBundleReference, ContentHash, DesignRevision, Id, LayoutId, Metrics, RoadScene,
                        RunReport, SceneSummary, SessionInfo, SessionRequest, SimulationCommand, TestDefinition)
from .engine import LaneTraffic
from .runs import load_tests, original
from .scenarios import Bundle, Scenario, load_bundle, load_scenarios
from .sessions import FRAME_SEC, MAX_VIEWERS, RateLimit, Sessions

ROADS = Path(__file__).resolve().parents[3] / "data/roads"
DEFAULT_ORIGINS = "http://localhost:5173,http://127.0.0.1:5173"
MAX_FRAME_BYTES = 16_000_000
COMPILE = "/api/designs/compile"
MAX_BODY_BYTES = 8192
MAX_DESIGN_BYTES = 262_144


def create_app(roads: Path = ROADS) -> FastAPI:
    allowed = {s.strip() for s in os.getenv("ALLOWED_ORIGINS", DEFAULT_ORIGINS).split(",")}
    if not allowed or any(not s.startswith(("http://", "https://")) or "*" in s for s in allowed):
        raise ValueError("Specify exact HTTP(S) origins")
    registry = Sessions()
    compiles = RateLimit(60, 60)
    compilers = CapacityLimiter(2)
    originals: dict[str, Scenario] = {}

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        if version("eclipse-sumo") != "1.29.0" or version("traci") != "1.29.0":
            raise RuntimeError("Use SUMO and TraCI 1.29.0 from uv.lock")
        app.state.scenarios = load_scenarios(roads)
        app.state.tests = load_tests(roads.parent / "experiments", app.state.scenarios)
        try:
            yield
        finally:
            await registry.shutdown()

    app = FastAPI(title="Interstate", lifespan=lifespan)
    app.state.sessions = registry

    def find(scene_id: str) -> Scenario:
        scenario = app.state.scenarios.get(scene_id)
        if scenario is None:
            raise HTTPException(404, "Unknown scene")
        return scenario

    async def find_bundle(key: str, profile: str = "turnpike14") -> Bundle:
        try:
            return await to_thread.run_sync(load_bundle, bundle_cache_dir() / key, profile)
        except (RuntimeError, ValueError):
            raise HTTPException(404, "Unknown bundle") from None

    def layouts(scenario: Scenario, body: SessionRequest) -> dict:
        """The layouts that a request names. {} for a road that has only one."""
        streets = scenario.layouts
        if not streets:
            if body.layout:
                raise HTTPException(422, "This road has one layout")
            return {}
        if body.bundleId or body.referenceBundleId or body.testId:
            raise HTTPException(422, "This road cannot be redesigned")
        if datetime.fromisoformat(body.startTimeISO) != datetime.fromisoformat(scenario.window.startTimeISO):
            raise HTTPException(422, "This road has one start time")
        if body.compare:
            return dict(design=streets["proposal"], reference=streets["existing"])
        return dict(design=streets[body.layout or "existing"])

    async def experiment(scenario: Scenario, body: SessionRequest) -> dict:
        """The roads and the test that a request names. {} for an ordinary session."""
        test = app.state.tests.get(body.testId)
        if body.testId and not test:
            raise HTTPException(404, "Unknown test")
        if test and test.sceneId != scenario.id or body.referenceBundleId and not body.compare:
            raise HTTPException(422, "Test or comparison does not fit this session")
        if not (test or body.bundleId or body.referenceBundleId):
            return {}
        if scenario.id not in originals:
            try:
                originals[scenario.id] = await to_thread.run_sync(original, scenario, limiter=compilers)
            except CompileError:
                raise HTTPException(503, "Compiler unavailable") from None
        base = originals[scenario.id]
        sides = [await find_bundle(key, scenario.profile) if key else base
                 for key in (body.bundleId, body.referenceBundleId)]
        if any(side.reference.portalMap.keys() != base.reference.portalMap.keys() for side in sides):
            raise HTTPException(422, "Bundle belongs to another scene")
        routing = test.routingPolicy if test else "fastest"
        return dict(design=sides[0], reference=sides[1], test=test, routing=routing)

    @app.middleware("http")
    async def guard(request: Request, call_next):
        origin = request.headers.get("origin")
        if origin is not None and origin not in allowed:
            return Response(status_code=403)
        if request.method == "POST":
            # Only small JSON commands and designs are supported. No streaming uploads.
            limit = MAX_DESIGN_BYTES if request.url.path == COMPILE else MAX_BODY_BYTES
            size = request.headers.get("content-length", "")
            if not size.isascii() or not size.isdecimal() or "transfer-encoding" in request.headers:
                return Response(status_code=411)
            if len(size) > 6 or int(size) > limit:
                return Response(status_code=413)
            if request.headers.get("content-type", "").split(";")[0].strip().lower() != "application/json":
                return Response(status_code=415)
        result = await call_next(request)
        result.headers["Cache-Control"] = "no-store"
        return result

    app.add_middleware(CORSMiddleware, allow_origins=sorted(allowed),
                       allow_methods=["GET", "POST", "DELETE"], allow_headers=["Content-Type"])

    @app.exception_handler(RequestValidationError)
    async def invalid_request(request: Request, exc: RequestValidationError):
        return JSONResponse({"detail": "Invalid request"}, status_code=422)

    @app.get("/health")
    async def health():
        default = next(iter(app.state.scenarios.values()))
        return {"status": "ok", "sceneVersion": default.scene.version}

    @app.get("/api/scenes")
    async def catalog() -> list[SceneSummary]:
        return [SceneSummary(id=s.id, name=s.manifest.displayName, version=s.scene.version,
                             quality=demand.quality(s.profile),
                             **({"layouts": list(s.layouts), "window": s.window} if s.layouts else {}))
                for s in app.state.scenarios.values()]

    @app.get("/api/scenes/{scene_id}")
    async def scene(scene_id: str, layout: LayoutId | None = None) -> RoadScene:
        scenario = find(scene_id)
        if layout is None:
            return scenario.scene
        if layout not in scenario.layouts:
            raise HTTPException(422, "This road has one layout")
        return scenario.layouts[layout].scene

    @app.get("/api/scenes/{scene_id}/traffic-info")
    async def scene_traffic_info(scene_id: str) -> TrafficProfileInfo:
        return build_info(find(scene_id))

    @app.get("/api/sessions/{key}/traffic-info")
    async def session_traffic_info(key: str) -> TrafficProfileInfo:
        return registry.get(key).traffic_info

    @app.get("/api/tests")
    async def tests() -> list[TestDefinition]:
        return list(app.state.tests.values())

    @app.post(COMPILE, responses={422: {"description": "Design rejected, with its diagnostics"}})
    async def compile_revision(body: DesignRevision) -> CompiledBundleReference:
        compiles.check()
        try:
            folder = await to_thread.run_sync(compile_design, body, limiter=compilers)
        except CompileError as exc:
            return JSONResponse({"diagnostics": [d.model_dump(mode="json") for d in exc.diagnostics]},
                                status_code=422)
        return (await find_bundle(folder.name)).reference

    @app.get("/api/bundles/{key}/scene")
    async def bundle_scene(key: ContentHash) -> RoadScene:
        return (await find_bundle(key)).scene

    @app.post("/api/sessions", status_code=201)
    async def create(body: SessionRequest) -> SessionInfo:
        scenario = find(body.sceneId)
        options = layouts(scenario, body) or await experiment(scenario, body)
        if test := options.get("test"):
            body = body.model_copy(update=dict(startTimeISO=test.startTimeISO, seed=test.seed))
        if not 2 <= datetime.fromisoformat(body.startTimeISO).year <= 9998:
            raise HTTPException(422, "Time outside simulation range")
        return await registry.create(scenario, body, **options)

    @app.post("/api/sessions/{key}/command")
    async def command(key: str, body: SimulationCommand) -> CommandAck:
        session = registry.get(key)
        if key != session.id or key != body.scenarioId:
            raise HTTPException(409, "Scenario mismatch or read-only baseline")
        return await session.apply(body)

    @app.get("/api/sessions/{key}/metrics")
    async def metrics(key: str) -> Metrics:
        return registry.get(key).frames[key].metrics

    @app.get("/api/sessions/{key}/lane-traffic")
    async def lane_traffic(key: str, laneId: Id) -> LaneTraffic:
        return await registry.get(key).lane_traffic(key, laneId)

    @app.get("/api/sessions/{key}/report")
    async def report(key: str, final: bool = False) -> RunReport:
        """The findings so far. `final` asks for those of an earlier identical run that
        already reached the cutoff, such as the reference of a previous retest."""
        session = registry.get(key)
        if not session.test:
            raise HTTPException(409, "This session has no test")
        if not final:
            return await session.report(key)
        run = registry.finished.get(session.run_keys[key], session.test)
        if run is None:
            raise HTTPException(404, "No finished run yet")
        return run.report(session.info.odScheduleHash)

    @app.delete("/api/sessions/{key}", status_code=204)
    async def close(key: str) -> Response:
        session = registry.get(key)
        if key != session.id:
            raise HTTPException(409, "Read-only baseline")
        await registry.remove(session)
        return Response(status_code=204)

    @app.websocket("/ws/sessions/{key}")
    async def stream(ws: WebSocket, key: str):
        session = registry.by_id.get(key)
        if (ws.headers.get("origin") not in allowed or not session or
                session.stop.is_set() or session.viewers >= MAX_VIEWERS):
            await ws.close(code=1008)
            return
        session.viewers += 1
        try:
            await ws.accept()
            previous = None
            last_sent = 0.0
            while not session.stop.is_set():
                # A slow connection sees the newest complete frame, never a growing queue.
                frame = session.frames[key]
                if frame is not previous or monotonic() - last_sent >= 0.8:
                    text = frame.model_dump_json()
                    if len(text.encode()) > MAX_FRAME_BYTES:
                        await ws.close(code=1009)
                        return
                    await asyncio.wait_for(ws.send_text(text), timeout=3)
                    previous, last_sent = frame, monotonic()
                try:
                    message = await asyncio.wait_for(ws.receive(), FRAME_SEC)
                except TimeoutError:
                    continue
                if message["type"] == "websocket.receive":
                    await ws.close(code=1008)  # Commands use validated HTTP requests.
                return
            await ws.close(code=1001)
        except (WebSocketDisconnect, TimeoutError, OSError):
            pass
        finally:
            session.viewers -= 1
            session.last_contact = monotonic()

    return app


app = create_app()
