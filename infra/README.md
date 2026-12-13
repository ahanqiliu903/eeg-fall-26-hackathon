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

## Hosted site

The public site is https://interstate-traffic.netlify.app. It has three parts.

| Part | Runs on |
| --- | --- |
| Page | Netlify, built from apps/web |
| Public API and live streams | Netlify Server, apps/web/netlify/server |
| Simulator (Python and SUMO) | The computer running `npm run host` |

Netlify Server passes requests and traffic streams to the simulator. It accepts
only this site's own pages, compresses the streams and caches road files. It does
not run simulations.

Start the simulator from the repository root:

```sh
npm run host
```

This needs `cloudflared` (`brew install cloudflared`) and a root .env.simulator
with the SIMULATOR_KEY that is set on Netlify. Git ignores that file. The command
opens a Cloudflare quick tunnel and reports its address to the site, so a restart
needs no new deploy. Keep the computer awake. Ctrl+C takes simulations offline.
Cloudflare sometimes refuses a new tunnel, and the command retries for several minutes.

Publish changes to the page or to Netlify Server with the Netlify CLI. Leave out
`--prod` for a free draft, which shares the live simulator.

```sh
npx netlify-cli deploy --prod --site interstate-traffic --filter @interstate/web
```

Each production deploy costs 15 Netlify credits and streams cost 20 per GB. Netlify
pauses every site on the team when credits run out. One viewer at 120x in heavy
traffic uses about 1.8 GB per hour, and far less at 1x.

To use a permanent server, run the backend there with the startup command above and
ALLOWED_ORIGINS set to the site address. Give it HTTPS and WebSocket support, then set
SIMULATOR_URL on Netlify and deploy. Use one ASGI worker. Do not scale replicas
without a shared session router. Health checks use GET /health.
For another site address, set SITE_URL on Netlify and for `npm run host`, and change
VITE_API_BASE_URL in netlify.toml.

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
