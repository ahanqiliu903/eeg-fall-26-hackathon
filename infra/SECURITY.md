# Security boundaries

The public frontend sends typed requests to a separate Python service. Each
session owns one or two SUMO subprocesses. SUMO reads a baked, curated network
and a precomputed release schedule. Browser clients cannot select executable
paths, upload networks or ask the service to fetch arbitrary URLs.

## Assets and access

The simulation uses generated vehicles without personal identities or GPS traces.
Session IDs are unpredictable bearer capabilities for disposable state. Anyone
holding an ID can view or alter that session. They are not account credentials,
and the service does not provide tenant isolation suitable for private traffic
studies. Access logs are disabled because paths contain these IDs. Avoid logging
WebSocket URLs in an upstream proxy as well.

Both HTTP and WebSocket requests enforce exact origin allowlists. CORS constrains
browser origins, but cannot authenticate scripts or server clients. Public hosts
should apply ingress rate limits and resource quotas in addition to the service's
limits. A deployment requiring private data needs authentication first.

## Resource limits

The single-worker registry allows four simultaneous engines, up to eight viewers
per session and eight session starts per minute across the service. Commands are
limited to twenty per second and 4,096 per session. JSON requests are capped at
8 KB and snapshots at 16 MB. Sessions expire after one wall-clock hour or 45
seconds without viewers. Commands have bounded durations and use validated IDs.
The immutable schedule is limited to one simulated day and 450,000 trips.

SUMO uses fixed executable arguments. The service retains physics work when it
falls behind, and reports catchingUp. It cannot silently skip steps to conceal
load. An external service can still exhaust a demo's allowed slots, so use a
private or rate-limited ingress when reliable availability matters.

## Secrets and source data

VITE_API_BASE_URL is a public endpoint embedded in the JavaScript bundle. Never
put provider keys, tokens or private connection strings in VITE_* variables.
Backend secrets belong in the host's secret store. The default data provider
reads versioned local files and requires no API keys. There is currently
no live provider adapter or arbitrary fetch endpoint to configure.

Git ignores environment files, private keys, cookie dumps, uploads and local
planning files. The CI secret scan reads Git history and redacts findings. These
controls do not erase sensitive values already published in earlier commits. If a credential is ever
committed, revoke it before arranging a coordinated history cleanup.

Source attribution and modeled assumptions travel with derived data. The app
must distinguish historical counts, modeled demand and fictional incidents.

## Deployment checks

- Serve the public frontend and backend over HTTPS and WSS.
- Set exact ALLOWED_ORIGINS for production and intentionally used previews.
- Keep a single ASGI worker per service instance. Process-local session IDs
  cannot be routed arbitrarily across independent replicas.
- Disable URL access logs at the ingress and application.
- Restrict external ports to the HTTPS ingress. Bind local development ports
  to loopback.
- Use host CPU and memory limits sized from measured SUMO and rendering loads.
- Verify teardown, stale connection handling and catch-up status before opening
  the demo to additional clients.
