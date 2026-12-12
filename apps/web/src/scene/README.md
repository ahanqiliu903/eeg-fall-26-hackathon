# Renderer and UI development

Run without SUMO, on a synthetic interchange with toy car-following:

```sh
node apps/web/src/scene/dev/mock-server.mjs            # wire v1 on port 8010
VITE_API_BASE_URL=http://localhost:8010 npm run dev
```

`SCENE=data/roads/road_scene.json` previews a real scene with the toy traffic model.
The mock also serves a [Lower Manhattan preview](scenarios/fdr/README.md).
The mock is for development only and labels everything it serves as synthetic.

- `render/` holds geometry, motion, lighting and materials without React. `scene/` mounts them.
- `render/view.ts` carries camera requests from the UI. `render/xray.ts` defines the X-Ray metric once
  for both the ribbons and the legend.
- `render/motion.ts` moves vehicles along lane centerlines between two reported positions. It never
  extrapolates, so a silent engine means still traffic.
- Incident props stand at mid-lane because that is where the engine blocks. The wire has no position field.
- Sedan or van is cosmetic, chosen from the vehicle id. At 60x and above, trails show distance per drawn frame.
- In development `window.__interstate` exposes frame count, draw calls and vehicle count for benchmarks.
