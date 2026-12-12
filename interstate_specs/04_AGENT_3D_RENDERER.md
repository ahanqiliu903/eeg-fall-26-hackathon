# Agent D — 3D Map, Cars, Camera & X-Ray

**Read `00_MASTER_SPEC.md` first. Own:** `apps/web/src/scene/**`, `apps/web/src/render/**`, `apps/web/src/assets/generated/**`. **Recommended:** strong fast coding model (Claude Sonnet-class, Codex GPT-6/6.1 Sol), elevate to strong reasoning for performance/render bugs.

## Mission
Create genuinely attractive Cities: Skylines-inspired **top-down oblique 3D** from `road_scene.json`, not a generic texture screenshot or 2D sprites. Use Three.js / React Three Fiber with local meter transform shared with SUMO.

## Scene details
- Instanced vehicle meshes with distinct car, van, bus, truck dimensions/colors, scaled realistically to road widths. Trucks absent from cars-only carriageway by engine state, not renderer filtering.
- Road ribbons/meshes follow polyline centerlines and consistent lane boundaries; shoulders, medians, guardrails, arrows, directional signage. Curved interchange flyovers have elevations, supports and underpasses so stacked ramps don't appear to collide.
- Stylized Newark/airport scenery: distinctive EWR runways, parked aircraft silhouettes, airport terminal blocks, cargo yards, Newark Bay and low-detail background roads. **These are non-drivable scenery**, optimized for recognizable orientation, not an aircraft simulator.
- Camera: default 50–65° tilt, smooth pan, dolly zoom, orbit, bounded pitch (can reach top-down), focus/track selected vehicle, one-click return to interchange.
- X-Ray layer: per-lane gradient/ribbon color using streamed lane mean speed, occupancy/density, queue length; legend shows the exact underlying metric and measurement period. Visual wave can be shown by time evolution; do not invent precomputed heatmap values.
- Incidents: subtle icon and stylized prop/VFX for rollover, tree, fictional aircraft obstruction; road physics remain authoritative backend. Don't render graphic injuries or realistic destruction.
- Parallel Universes: render two `<Canvas>` instances if feasible, otherwise use two viewports/scissor, synchronized camera/time; compare visual states side by side. Avoid duplicating GPU resources excessively.

## API boundary
Read-only typed `RoadScene` and `SimulationSnapshot`. Emit lane-selection events `onLaneClick(laneId)` and camera state; **never** alter sim positions directly. Interpolate vehicle positions from two consecutive snapshots by ID, handle despawn/spawn smoothly, avoid extrapolation beyond one tick when no data.

## Performance
- 60 FPS aspirational on ordinary laptop at 300–800 vehicles; benchmark real FPS and draw calls; instancing mandatory at higher volumes.
- Avoid per-car React components/re-renders; update typed arrays or instance matrices imperatively inside animation loop.
- Use low-poly originals or procedurally drawn geometry; no third-party copyrighted game assets or unsafe CDN hotlinks.

## Acceptance
Render 3D scene from shared geometry; recognizable stacked interchange, class-specific vehicles, zoom and pan, click selectable lanes, real physics-driven slowdown, distinct X-Ray layer. Include screenshot and render benchmark. No edits to UI widgets, sim, data or root package manifests.
