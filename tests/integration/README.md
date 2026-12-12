# Real browser acceptance

Run after the locked npm and Python dependencies are installed.

```sh
npm run test:e2e
```

The test configuration starts Vite on localhost:5174 and the SUMO API on
localhost:8001, using the baked traffic provider. No external APIs or keys are
needed. It runs one browser worker so the bounded backend can reserve enough
SUMO processes for the paired comparison. A local Google Chrome installation is
used by default. CI uses Playwright's bundled Chromium. Set CHROME_CHANNEL to
choose a different installed channel.

The suite drives the UI while the real SUMO server streams vehicle state. It
checks class permissions, movement, slider speed acknowledgements, camera zoom
buttons and wheel, left-drag panning through several snapshots, lane closure,
rollover queues, X-Ray, clear, baseline restart and metrics. The second test
forwards real WebSocket traffic while temporarily withholding updates, then
checks stale status and reconnection to newer server state.

fdr.spec.ts starts FDR Drive, checks that cars use all three bridges and their
FDR connections, queues traffic behind an overturned car, then switches to the
Turnpike in the same page.

The renderer's development probe is read for camera and snapshot assertions.
The tests never alter the engine or rendering state through the probe.
A renderer FPS/draw-call sample is attached to the test result. It uses software
WebGL in a headless browser and does not establish physical-GPU performance.

To use services already running at other addresses, set E2E_EXTERNAL=1,
E2E_WEB_URL and E2E_API_URL. The backend must allow the exact web origin. Tests
create disposable sessions and leave through the UI to release them. Failure
screenshots and traces are stored under test-results/integration, which is
ignored by Git. The test-specific Vite config disables live file watching so
changes from other editing sessions cannot navigate the page during a test.

## Local verification

On December 12, 2026, the real acceptance and interrupted-stream recovery tests
passed together in about 1.3 minutes. The separate renderer sample test also
passed. These runs used the direct Python/SUMO backend with C's traffic provider
and the Vite frontend.

Two 1440×900 headless Chrome samples used SwiftShader software WebGL. The first
observed 3.3 FPS over 3,024 ms, with 265 vehicles at the start and 1,024 at the
end, 27 draw calls and 432,680 triangles in the last frame. The screenshot run
observed 3.0 FPS over 3,032 ms with 265→994 vehicles, 27 draw calls and 433,984
triangles. These results are below the aspirational 60 FPS target. They measure
software rendering and do not establish physical-GPU performance.

The benchmark test writes traffic-scene.png under its test-results directory.
The JSON reporter includes the exact measured values as an attachment. Successful
and failed results are local generated artifacts and remain ignored by Git.
