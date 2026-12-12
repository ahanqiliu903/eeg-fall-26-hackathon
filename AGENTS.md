# Interstate working agreement

Read interstate_specs/00_MASTER_SPEC.md and your numbered role brief before coding.
Use docs/TECHNICAL.md for wire semantics, commands and entry points. Keep the root README in plain language.
Run directly with Node, uv and Python. Container workflows were removed by
the user and should not be reintroduced. The user manages
each role in a separate session. Work in your own paths and leave unrelated files
and the index intact. Stage explicit files only. Include tests, remaining issues
and any assumptions in your handoff. Never commit credentials or personal data.

| Role | Paths |
| --- | --- |
| Coordinator | Root configs, README, docs, lockfiles, packages/contracts, services/sim/app/contracts.py, apps/web/src top-level files, tests/contracts |
| A | tools/geo, data/roads, data/provenance/road_* |
| B | services/sim/app except contracts.py, services/sim/tests |
| C | tools/traffic, data/traffic, data/provenance/traffic_* |
| D | apps/web/src/scene, apps/web/src/render, apps/web/src/assets/generated |
| E | apps/web/src/ui, apps/web/src/styles |
| F | infra, tests/integration, .github |

Propose contract or dependency changes to the coordinator with an example.
Do not independently edit shared files. Run npm test and .venv/bin/pytest
for contract changes. Keep all source attributions with derived data.
