# Agent E — Product UI, Game Feel & Interaction

**Read `00_MASTER_SPEC.md` first. Own:** `apps/web/src/ui/**`, `apps/web/src/styles/**` and isolated presentational components only. **Recommended:** Claude Sonnet-class or GPT-6/6.1 Sol; review design with strongest visual coder available.

## Mission
Make INTERSTATE feel like an approachable polished **RTS simulator** without obscuring the map. The map is the hero. Keep all interactions consistent with actual backend state.

## Screens
1. **Home / Road Select:** one hero tile: `NJ TURNPIKE / EXIT 14 — EWR`; mini overview and start button. Future locations visually 'coming later' not false functional buttons. Date, scenario seed and traffic intensity optional advanced drawer.
2. **Main simulation:** map fills viewport, minimal top bar with simulated date and speed control (pause, 1x, 2x; speed semantics explicitly 60x vs wall-clock), road labels and selected lane details.
3. **Compact actions:** `Close lane` via click selection, `Truck rollover`, `Hard brake`, `Chaos` with Fallen Tree and fictional Aircraft Obstruction, `Clear`; clicks require lane target or sensible selected location.
4. **X-Ray / Compare:** X-Ray on/off, legend; `Parallel Universes` baseline/intervention split, locked clock and cameras, fair metrics.
5. **Metrics:** time-windowed completed journeys, queue length, road capacity/served demand and throughput, with tooltips explaining definitions. Show source qualifier 'modeled traffic, calibrated using published counts'.
6. **System status:** loading scenes, backend unavailable, sim falling behind, unavailable data, unsupported lane action. Clearly indicate pause vs snapshot staleness.

## Design
- Premium light or dark UI acceptable, but map should dominate. Familiar RTS controls and restrained panel chrome, modern cartographic labels; compact typography.
- For chaos events, a short cinematic *non-graphic* incident toast / banner and unobtrusive camera focus. No fake exploding vehicle physics.
- Keyboard shortcuts: Space pause/play, + speed, X X-Ray, Esc cancel selection, C compare (when ready).
- Accessible contrast, keyboard navigation for core controls, focus states and reduced-motion support.
- Responsive at laptop video capture size 1440×900, acceptable tablet fallback.

## State boundary
Use orchestrator-provided `useSimulationStore`/command interface. Do not duplicate simulation time in `setInterval`, invent metrics, or apply frontend-only fake lane closures. Call typed `sendCommand`, await confirmed state/error.

## Deliverables
Home screen, simulation HUD, event controls, comparison panels, metrics presentation, component-level smoke tests, demo recording-friendly layout. No root package changes without approval.
