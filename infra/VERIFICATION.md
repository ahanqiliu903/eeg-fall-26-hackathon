# Integration verification

Verified locally on December 12, 2026 using Node 24, Python 3.12 and SUMO 1.29.0.
The API used the versioned traffic provider from tools/traffic and data/traffic.
No paid feed or provider key was used.

- 53 Python tests passed across contracts, geography, traffic schedules, SUMO physics and HTTP/WebSocket sessions.
- 43 frontend unit and component tests passed.
- The production frontend build passed.
- Both Playwright application tests passed together against the real Python service and SUMO.
- The direct development launcher started the API and frontend, then stopped both on termination.

The browser tests verify the visible vehicle flow, reversed zoom-button fix,
wheel zoom in both directions, dragging across incoming simulation updates,
arbitrary slider speed and its 120× endpoint, lane closure, rollover queue,
X-Ray, clearing, synchronized comparison and recovery from stream silence.
They use a separate local API and frontend to avoid interfering with a running
development session.

The headless SwiftShader sample measured about 3.3 frames per second across
roughly 265–1,024 active vehicles, with 27 draw calls and 432,680 triangles.
It is below the 60 FPS target. It measures software WebGL on this test machine,
without establishing native GPU performance. See tests/integration/README.md
for reproduction and test artifacts. Backend physics has its own measured
speed and independent clock, documented in services/sim/BENCHMARKS.md.

CI definitions have been syntax-checked locally. Remote GitHub Actions and
hosted deployment were not triggered in this run. Netlify configuration and
backend hosting instructions are ready, with the public endpoint and exact
allowed origins supplied by the deployment environment.
