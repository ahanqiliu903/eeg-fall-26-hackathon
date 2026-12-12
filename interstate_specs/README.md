# INTERSTATE — Agent spec package

Start at [`00_MASTER_SPEC.md`](00_MASTER_SPEC.md), then your assigned role brief.

| File | Purpose |
|---|---|
| `00_MASTER_SPEC.md` | Product, bounds, road facts, stack, shared contracts, acceptance gates |
| `01_AGENT_GEO_ROADS.md` | Official geography and road network |
| `02_AGENT_SIM_ENGINE.md` | SUMO physics, time, incidents, metrics, A/B |
| `03_AGENT_TRAFFIC_DATA.md` | Counts, hourly demand calibration and provenance |
| `04_AGENT_3D_RENDERER.md` | Three.js road meshes, 3D camera, vehicles, X-Ray |
| `05_AGENT_PRODUCT_UI.md` | Menus, controls, time UI, comparison |
| `06_AGENT_INTEGRATION_SECURITY.md` | Netlify/backend deploy, secrets and tests |
| `07_MODEL_ASSIGNMENTS.md` | Codex/Claude assignments and handoff workflow |

Orchestrator should read main spec and model allocation first, establish contracts before parallel coding, and only then invoke role-specific agents.
