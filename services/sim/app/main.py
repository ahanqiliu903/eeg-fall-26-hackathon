"""Public simulation API. Run one ASGI worker per service instance."""

import asyncio
import os
from contextlib import asynccontextmanager
from datetime import datetime
from importlib.metadata import version
from pathlib import Path
from time import monotonic

from fastapi import FastAPI, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from . import demand
from .contracts import (CommandAck, Metrics, RoadScene, SceneSummary, SessionInfo,
                        SessionRequest, SimulationCommand)
from .sessions import FRAME_SEC, MAX_VIEWERS, Sessions

ROADS = Path(__file__).resolve().parents[3] / "data/roads"
SCENE_ID = "turnpike14"
DEFAULT_ORIGINS = "http://localhost:5173,http://127.0.0.1:5173"
MAX_FRAME_BYTES = 16_000_000


def create_app(roads: Path = ROADS) -> FastAPI:
    allowed = {s.strip() for s in os.getenv("ALLOWED_ORIGINS", DEFAULT_ORIGINS).split(",")}
    if not allowed or any(not s.startswith(("http://", "https://")) or "*" in s for s in allowed):
        raise ValueError("Specify exact HTTP(S) origins")
    registry = Sessions()
    network = roads / "turnpike14.net.xml"

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        if version("eclipse-sumo") != "1.29.0" or version("traci") != "1.29.0":
            raise RuntimeError("Use SUMO and TraCI 1.29.0 from uv.lock")
        if not network.is_file() or not network.stat().st_size:
            raise RuntimeError("Missing turnpike14.net.xml")
        path = roads / "road_scene.json"
        if path.stat().st_size > 64_000_000:
            raise RuntimeError("Road scene too large")
        app.state.scene = RoadScene.model_validate_json(path.read_bytes())
        try:
            yield
        finally:
            await registry.shutdown()

    app = FastAPI(title="Interstate", lifespan=lifespan)
    app.state.sessions = registry

    @app.middleware("http")
    async def guard(request: Request, call_next):
        origin = request.headers.get("origin")
        if origin is not None and origin not in allowed:
            return Response(status_code=403)
        if request.method == "POST":
            # Only small JSON commands are supported. No streaming uploads.
            size = request.headers.get("content-length", "")
            if not size.isascii() or not size.isdecimal() or "transfer-encoding" in request.headers:
                return Response(status_code=411)
            if len(size) > 5 or int(size) > 8192:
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
        return {"status": "ok", "sceneVersion": app.state.scene.version}

    @app.get("/api/scenes")
    async def catalog() -> list[SceneSummary]:
        return [SceneSummary(id=SCENE_ID, name="NJ Turnpike / Exit 14 — EWR",
                             version=app.state.scene.version, quality=demand.quality())]

    @app.get("/api/scenes/{scene_id}")
    async def scene(scene_id: str) -> RoadScene:
        if scene_id != SCENE_ID:
            raise HTTPException(404, "Unknown scene")
        return app.state.scene

    @app.post("/api/sessions", status_code=201)
    async def create(body: SessionRequest) -> SessionInfo:
        if body.sceneId != SCENE_ID:
            raise HTTPException(404, "Unknown scene")
        if not 2 <= datetime.fromisoformat(body.startTimeISO).year <= 9998:
            raise HTTPException(422, "Time outside simulation range")
        return await registry.create(app.state.scene, network, body)

    @app.post("/api/sessions/{key}/command")
    async def command(key: str, body: SimulationCommand) -> CommandAck:
        session = registry.get(key)
        if key != session.id or key != body.scenarioId:
            raise HTTPException(409, "Scenario mismatch or read-only baseline")
        return await session.apply(body)

    @app.get("/api/sessions/{key}/metrics")
    async def metrics(key: str) -> Metrics:
        return registry.get(key).frames[key].metrics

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
