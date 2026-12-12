# Running the integrated application

## Direct local setup

Use Node.js 24, npm, uv and the locked Python 3.12 environment. Run these
commands from the repository root. No provider API key is required.

```sh
npm ci
uv sync --locked
uv run --locked python -m uvicorn app.main:app --app-dir services/sim --port 8000 --workers 1 --no-access-log --log-level warning --ws-max-size 8192
```

Leave that terminal running and start the web frontend in another terminal.

```sh
npm run dev
```

You can also start both processes in one terminal with `npm run dev:all`.
Ctrl+C stops both. Open http://localhost:5173. The frontend connects to http://localhost:8000 by
default. The backend serves the versioned traffic provider. Set
INTERSTATE_DEMAND=synthetic only when an isolated synthetic physics run is
wanted. The ordinary provider combines published-count-based estimates with
documented synthetic through demand. See data/traffic/calibration_report.md.

## Hosted frontend

The root netlify.toml builds the frontend using npm run build and publishes
apps/web/dist. Set VITE_API_BASE_URL to the public HTTPS backend URL in the
site's build environment, then rebuild the frontend. This value is public.
Provider credentials belong only in the backend environment.

Run the Python backend on a persistent host with WebSocket support using the
same locked environment and startup command above. Publish port 8000 through
HTTPS. Use one ASGI worker and a bounded registry of SUMO sessions. Health
checks use GET /health. Do not scale replicas without sticky routing or a shared
session router. Set ALLOWED_ORIGINS to the exact
comma-separated frontend origins that should connect. Include an explicit
preview origin only when you intend to permit it.

The bundled frontend rewrite serves index.html for client routes. Keep backend
requests pointed at the public backend through VITE_API_BASE_URL. The frontend
hosting runtime does not run SUMO sessions.

## Checks

```sh
npm ci
uv sync --locked
npm test
npm run build
uv run --locked pytest -q
npm run test:e2e
```

CI runs locked dependency installation, frontend and Python tests, real SUMO
physics checks and Git history secret scanning. Browser checks launch the real
web and API on isolated local ports and exercise the live application. Local
browser checks use Google Chrome by default. CI installs bundled Chromium.
Linux x86_64 CI also exercises a different platform from local arm64 checks.

Published deployments require a configured host and frontend endpoint. These
files do not provision an external account or publish a site automatically.
See SECURITY.md for the demo's access and resource boundaries.
