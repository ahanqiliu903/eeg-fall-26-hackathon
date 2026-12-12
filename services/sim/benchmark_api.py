"""Benchmark session startup and sustained JSON snapshots, including both A/B streams.

Run .venv/bin/python services/sim/benchmark_api.py from the repository root.
FastAPI's in-process client exercises the ASGI endpoints, excluding network RTT,
browser rendering and TLS. Both engine sessions use real local SUMO processes.
"""

import argparse
import json
import os
from contextlib import ExitStack
from time import monotonic

from fastapi.testclient import TestClient

from app.main import DEFAULT_ORIGINS, create_app


def measure(compare, options):
    origin = os.getenv("ALLOWED_ORIGINS", DEFAULT_ORIGINS).split(",")[0].strip()
    payload = dict(sceneId="turnpike14", seed=options.seed, startTimeISO=options.start,
                   speedTarget=options.target, compare=compare)
    with TestClient(create_app()) as client, ExitStack() as cleanup:
        start = monotonic()
        response = client.post("/api/sessions", json=payload)
        response.raise_for_status()
        startup = monotonic() - start
        info = response.json()
        keys = [info["scenarioId"]]
        if compare:
            keys.append(info["baselineId"])
        streams = [cleanup.enter_context(client.websocket_connect(
            "/ws/sessions/" + key, headers={"origin": origin})) for key in keys]

        def receive():
            primary = streams[0].receive_json()
            for socket in streams[1:]:
                socket.receive_json()
            return primary

        initial = receive()
        until = monotonic() + options.warmup
        while monotonic() < until:
            initial = receive()

        started = monotonic()
        samples = late = 0
        while monotonic() - started < options.seconds:
            last = receive()
            samples += 1
            late += int(last["catchingUp"])
        elapsed = monotonic() - started
        advanced = last["simSec"] - initial["simSec"]
        return {
            **payload,
            "sceneVersion": info["sceneVersion"],
            "quality": info["demandQuality"],
            "odScheduleHash": info["odScheduleHash"],
            "startupSec": round(startup, 3),
            "warmupSec": options.warmup,
            "measuredWallSec": round(elapsed, 3),
            "simSecAdvanced": advanced,
            "achievedSpeed": round(advanced / elapsed, 1),
            "framesPerStream": samples,
            "streamHz": round(samples / elapsed, 1),
            "catchingUpFrames": late,
            "startActive": len(initial["vehicles"]),
            "endActive": len(last["vehicles"]),
            "metrics": last["metrics"],
        }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--start", default="2026-12-14T08:00:00-05:00")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--seconds", type=int, default=5)
    parser.add_argument("--warmup", type=int, default=0)
    parser.add_argument("--target", choices=[1, 60, 120], type=int, default=60)
    parser.add_argument("--mode", choices=["single", "paired", "both"], default="both")
    args = parser.parse_args()
    if not (1 <= args.seconds <= 300 and 0 <= args.warmup <= 300):
        parser.error("Use 1–300 measured seconds and 0–300 warmup seconds.")
    rows = []
    if args.mode != "paired":
        rows.append(measure(False, args))
    if args.mode != "single":
        rows.append(measure(True, args))
    if len({r["odScheduleHash"] for r in rows}) != 1:
        raise RuntimeError("The demand schedules did not match")
    print(json.dumps(rows, indent=2))


if __name__ == "__main__":
    main()
