# Model / agent assignment strategy (Codex and Claude)

**Rule:** Match difficulty and test coverage to model. Model tier labels and access change, so avoid assuming a product label guarantees speed or context window. No model can make reliable road topology without source material and validation.

## Suggested assignments

| Role | Preferred | Alternate | Effort / reason |
|---|---|---|---|
| Orchestrator, contracts, architecture | **Claude Opus 5.5**, medium/high | strongest available **Codex GPT-6.1 / GPT-6** high | hardest cross-subsystem consistency decisions |
| A Geo / OSM ↔ SUMO mapping | **Claude Opus 5.5** medium/high | strongest Codex high | tricky ramps, grade separation, precise lane permissions |
| B Simulation backend | **Codex GPT-6.1 or GPT-6** high | Claude Opus 5.5 high | SUMO integration/debug/tests are long-running code tasks |
| C Historical counts/calibration | **Claude Opus 5.5** medium/high | Codex GPT-6.1 high | must read NJTA figures and avoid false quantitative claims |
| D Three.js/R3F | **Codex GPT-6.1 Sol or GPT-6 Sol** medium | Claude Sonnet-class medium | visually iterative code and performance optimization |
| E UI/UX | **Claude Sonnet-class** medium | Codex GPT-6 Sol medium | fast UI iterations and product design |
| F Infrastructure/security/tests | **Codex GPT-6 / GPT-6.1 Sol** medium/high | Claude Sonnet-class medium | reliable build, integrations and test automation |
| Final independent reviewer | model **different from primary author**, high | strongest remaining | catch road topology, deterministic seed, numerical and security bugs |

**If user menu offers GPT-5.6-Luna / Sol / Terra, GPT-6-Astra / Luna / Sol, GPT-6.1-Terra / Sol:** do NOT treat names as verified benchmarks. Test a 10-minute isolated task (e.g. a correct R3F lane mesh or a SUMO closure test); promote the model that succeeds. Reserve highest-effort reasoning for geometry, sim engine, calibration and cross-system integration. Keep other tasks medium for throughput.

## Practical concurrency
1. Coordinator boots skeleton, shared types, ownership rules and initial dummy scene/snapshots.
2. In parallel: A road network, B engine using tiny stand-in network, C data, D renderer using fixture JSON, E UI with mock store, F deployment/test harness.
3. Integration stage 1: A network → B + D; C demand → B; D snapshots → E; F tests full stack.
4. Integration stage 2: one strong reviewer audits correctness, another checks visuals. Have coordinator own resolution of shape mismatches.

## Handoff protocol between Claude/Codex
Each agent records in its PR/commit: files changed, interfaces implemented, one command to test, known failures, remaining work. Never rely on chat context or implicit agent memory. Use small commits and stable branch names such as `feat/geo`, `feat/sim`, `feat/renderer`, `feat/data`, `feat/ui`, `chore/integration`. Avoid cherry-picking unreviewed root configs.

## What not to do
- Do not spawn dozens of agents fighting over the same files.
- Do not ask fast UI models to make up road geometry or historical counts.
- Do not wait for all agents before implementing contract-driven fixtures.
- Do not use a model's confident claims as a substitute for SUMO tests or official traffic-count tables.
