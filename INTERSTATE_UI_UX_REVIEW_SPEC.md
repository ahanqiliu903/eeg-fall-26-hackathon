# INTERSTATE — UI/UX Review & Implementation Brief

**For:** UI/UX teammate / agent F (Phase 2)  
**Status:** Implementation-ready review brief; adapt to the current repository state  
**Dependencies:** Agents A (contracts), B (construction compiler), C (editor) completed. Do **not** rewrite their architecture.  
**Primary judging target — Vert:** **“The project with the best designed, most intuitive experience wins.”** Optimize task success, discoverability, feedback, error recovery, and clarity before decoration.  
**Goal:** An uncoached first-time player can **Observe → Build → Test → Compare → Revise** on a real road in **under 60 seconds of hands-on actions**, excluding clearly labeled backend compile/simulation wait. The complete result should be understandable within a three-minute demo.

## 0. Vert judging rubric — make intuitiveness provable

Vert is explicitly judging **the best designed, most intuitive experience**. Treat that as a product constraint, not a request for gradients, animations or a visually dense HUD.

**Five non-negotiable experience outcomes:**

1. **Discoverability (≤5 seconds):** On first entry, players identify the primary action without reading instructions. The scene answers *What am I looking at? What's wrong? What can I change?*
2. **Learnability (≤60 seconds):** A person unfamiliar with SUMO, traffic engineering or the project completes a valid road edit, initiates a test, and locates the result without coaching; record active interaction time separately from backend waiting.
3. **Predictable control:** Road attachments snap where expected; the preview shows whether a connection permits actual travel. Undo reverses one complete edit. Camera controls never conflict with road drawing.
4. **Immediate, understandable feedback:** At every step the player knows whether an action is a draft, compiling, rejected, accepted, testing, or finished. Results tell a human story *and* reconcile completed/unserved trips.
5. **Forgiving experimentation:** Invalid connections explain how to fix them; failures never erase work; retrying the same rush hour is one action.

**Priority order:** P0 task success and correctness → P0 clear feedback and recoverability → P1 readable visual hierarchy → P2 aesthetics/cinematics. A polished but confusing 3D scene is not a Vert win.

**Required evidence for final submission:** Record three uncoached player sessions (or as many as available), time first road edit, count misclicks/invalid attempts, and ask users to explain the result. A short clip of an unfamiliar person completing the flow is more persuasive than a voiceover claiming the UX is intuitive.

## 1. Product identity and first-impression test

INTERSTATE is **a sandbox for redesigning real roads and testing the consequences**, not a traffic-monitoring dashboard and not a level-based city builder. Optional missions provide direction, but never gate editing.

The homepage currently says **“Close a lane, block a road, then watch the backup grow.”** Replace this chaos-first pitch with something like **“Redesign a real interchange. See if you made traffic better.”** Use one bold call to action: **Start building** / **Explore Exit 14**. Road selection should be easy; start date, seed, and data provenance can live under **Advanced** or **What’s real**.

**First-time user test:** Within 5 seconds of loading the playable scene, users should know (a) where traffic is struggling, (b) how to edit a road, and (c) how to see what changed. Show one dismissible prompt pointing to a specific congested movement, not a full-screen tutorial. Give users a clear *Draw road* affordance and one contextual hint only when they first pick it; never gate free play.

## 2. Highest-priority changes (P0)

### P0-A — Build → Test → Compare is the primary navigation

- **Observe**: large, unobstructed 3D map; compact clock/time controls; selected road and bottleneck information available on click.
- **Build**: persistent contextual editing toolbar (select, draw connector, reshape/configure if stable, demolish, undo/redo). Pause the run and clearly label **Draft / Untested changes**. The existing selected lane and editor actions must remain usable.
- **Test**: visually dominant **Test design** (first run) or **Retest design** (subsequent runs) button. Display progress states **Validating → Compiling roads → Starting traffic → Running to test time**; never make a compilation delay look like a frozen interface.
- **Compare**: original versus latest tested revision, synced cameras/time. Default to a simple verdict and highlighted bottleneck; advanced tables expand on demand.
- **Revise**: **Edit this design** brings the user back to the same camera location, preserves the draft, and lets them rerun the identical test with one click.

Preserve existing simulation/session contracts. UI owns presentation state; backend owns traffic facts.

### P0-B — Make road creation impossible to misunderstand

- Hover highlights exactly which road/carriageway/lane will be selected. Show travel-direction arrows in Build mode.
- Draw connector: select start → aim/curve → snap endpoint → review preview → commit. Differentiate **connected at-grade junction** from **passes overhead** visibly; crossings must never imply a turn exists if SUMO will not permit it.
- Preview uses ghost geometry with a **shape/icon/text cue in addition to color**: valid/connected, warning, invalid. Explain failures next to the relevant endpoint (e.g., “Different elevation—this crosses over but does not connect”). Never rely solely on green/red.
- Distinguish **draft geometry** from **compiled/accepted geometry** and expose why a proposed design was rejected. On failure, preserve current draft and last successful run.
- Show the next expected step directly at the cursor (e.g., “Select start”, “Drag to destination”, “Release to connect”). Esc cancels; no accidental build on camera drag.
- Make undo/redo and reset easy to find. Don't place destructive actions next to Play/Retest without confirmation or a reversible design state.

### P0-C — Change the reward from “numbers improved” to “I fixed this”

A first result should read in plain language, e.g. **“More drivers reached the eastbound exit; the northbound queue moved upstream.”** This is a *template*, not a claimed result; all statements and counts must derive from actual observed run outputs.

First-screen results should show only **(1) completed trips / requested trips**, **(2) total delay or backlog**, **(3) biggest relocated/resolved bottleneck**. Label whether the result **improved**, **worsened**, or is **inconclusive**; keep the comparison label visible. All metrics must use identical demand and test window, with unfinished/unreachable/never-admitted trips clearly counted. Do not celebrate higher average speed when fewer journeys are served. Keep the existing detailed Metrics table behind **Details**.

The current `Metrics.tsx` definitions/tooltips and fairness guard for differing windows are good; retain them.

### P0-D — Traffic X-Ray and map explanations

- X-Ray should be a **one-click view toggle**, not a separate mode or complex chart. Use an explicit speed/density legend and explain what grey/closed/no-data mean.
- Selecting a congestion alert highlights the affected movement and queue tail on the map. Allow **Jump to problem time** so the user doesn't sit through an hour of uneventful simulated traffic.
- Show a before/after focus marker: **Where the queue was / where it is now**. If there is no measurable difference, say so rather than animating a fake success.

### P0-E — Be honest about simulation state

- Always show **Simulated date/time**, **Paused/Playing**, **speed factor**, **Original / Draft / Tested Revision**.
- During testing, show that the engine replays **the same requested travelers, seed, and observation window**. The same road geometry may generate different routes; this is expected.
- Distinguish observed historical counts, calibrated model assumptions, and fictional incidents in small accessible text. Don't call results “real traffic” or “traffic forecast.”

## 3. Layout recommendation

**Prioritize the scene:** 75–85% of the viewport should remain visible while observing/testing.

- **Top bar:** INTERSTATE, selected road, simulated clock, speed/pause, return to map selection.
- **Left contextual rail:** Build tools while building; otherwise a compact **Problems / Optional objective** card. Dismissible, never blocks camera interaction.
- **Bottom center:** Mode-dependent primary action, especially **Build → Retest design → Compare → Revise**. One obvious CTA at a time.
- **Right contextual inspector:** Selected lane/road, vehicle, or problem; hidden by default. Do not permanently expose eight data tiles.
- **Results overlay:** brief readable outcome, then two side-by-side views and optional full technical metrics.
- **Chaos controls:** tucked behind **Events / Sandbox extras**; don't let aircraft incidents dominate the construction pitch.

Use game-like visual feedback but not an elaborate HUD. Maintain keyboard and accessible button labels; make touch targets reasonable. Support a 1366×768 laptop viewport without clipping controls.

## 4. UX friction audit — teammate tasks in priority order

**P0 / fix before layout polish**

- **Home:** One sentence of purpose, one primary **Start building** action, visible playable road selection. Hide seed and optional configuration. If a map is unavailable, say why rather than leaving a dead card.
- **First viewport:** Begin focused on one meaningful traffic problem; visually indicate it on the *road*, not only in a floating panel. Keep navigation accessible, and avoid full-screen onboarding.
- **Editor:** Preview real connectivity, not merely geometric overlap. Make starting/drawing/snapping/cancel/undo obvious without prose documentation.
- **Testing:** One large, mode-specific CTA. Provide honest progress and elapsed simulated time; compilation may take time, but should never appear frozen.
- **Outcome:** Plain-language change and where it happened; two or three primary numbers; optional detail expansion. Show unserved demand so breaking a highway never appears to "solve" traffic.
- **Error states:** Test invalid attachments, compilation errors, network disconnects and old asynchronous responses. Preserve draft and last successful revision.

**P1 / after a successful first-player test**

- Use visual hierarchy to distinguish **Explore, Build, Test, Compare**, with one dominant action at any given time. Avoid four equally prominent buttons.
- Ensure color-blind-readable congestion states and contrast on light/dark scenery, including small laptops.
- Check hover, keyboard, touch/trackpad and cursor states; precise 3D selection should have generous hit targets.
- Provide a short, optional camera focus/zoom transition that preserves context and can be interrupted.

**P2 / only if remaining time:** Scenery detailing, sound design, cinematic event transitions, animations not needed to interpret traffic.

## 5. P1 polish (only after P0 works)

- A clear 2-second visual transition from **draft** to **accepted simulation**. No abrupt teleportation without explanation.
- Camera ease-to-focus on selected bottleneck; matched camera framing in Parallel Universes.
- Optional objective **Keep Exit 14 moving**, shown as a small pinnable/dismissible tracker with both exit-bound and through-trip targets. Avoid “Level 1.”
- A simple **Replay same rush hour** option, plus side-by-side comparison to last revision rather than only the original.
- Subtle traffic sound/feedback if licensing and performance permit; not necessary for submission.

## 6. Specifically avoid

- Replacing the renderer or rebuilding the backend for presentation reasons.
- Adding social sharing, achievements, missions menus, five alert types, weather, or elaborate cinematic incidents before the core loop works.
- Treating an uncompiled ghost road as a functioning route.
- A green “Success” screen based solely on faster mean speed or lower on-map vehicle counts.
- Opening ten panels at once or asking users to read engineering jargon before their first edit.
- A tutorial that requires completing multiple steps before users can try editing.

## 7. Code integration notes

Review the *current* repo before changing files (paths may have evolved):

- `apps/web/src/ui/Home.tsx` — onboarding and headline; retains road selector and provenance.
- `apps/web/src/ui/MapTools.tsx` — camera and X-Ray legend; coordinate with existing editor toolbar.
- `apps/web/src/ui/Metrics.tsx` — compact outcome card vs. expanded detailed metrics.
- `apps/web/src/ui/Compare.tsx` and `apps/web/src/ui/compare/` — synchronized views and revision labels.
- `apps/web/src/ui/control.ts` — presentation flow, speed, incidents; do not move physics into UI.
- `apps/web/src/scene/Picker.tsx` — hover/picking and camera interaction; coordinate with agent C before touching.

**Ownership rule:** UI teammate owns pages, copy, flow, layout, result presentation, and supporting CSS. Changes to road-editor gestures and the shared authoring contract require agreement with agent C / A. Backend scoring and traffic-demand logic belong to D/E/G; request missing data rather than inventing it in the UI.

Implement against mock typed snapshots if downstream integration is incomplete, but do not present mock metrics in the final live demo. Keep the UI resilient to loading, unavailable metrics, failed compile, offline engine, and stale async responses.

## 8. Acceptance / playtest checklist

- [ ] In ≤5 seconds, an uncoached player can identify the bottleneck and find the Build action.
- [ ] First new connection can be started in ≤2 clicks; each step has clear visual feedback; no confusion between panning and road drawing.
- [ ] Three first-time players complete a valid edit → test → result interpretation with ≤60 seconds of active interaction per player, or blockers are documented and fixed. Track engine waiting separately.
- [ ] A user can cancel a half-drawn road, undo a completed road, and recover from a failed build without guidance.
- [ ] The editor shows legal attachment and crossing behavior, including elevated non-connections.
- [ ] A failed compile preserves the design and tells the user what to fix.
- [ ] Clicking **Retest** advances to the relevant time without resetting camera or losing the previous result.
- [ ] A player can find **completed / requested / unserved trips** and recognize if congestion simply moved elsewhere.
- [ ] Comparison labels distinguish **Original**, **Previous tested**, and **Current tested**; timestamp and demand basis are visible.
- [ ] With no explanation, a player can describe in one sentence whether the new design helped and what they'd try next.
- [ ] Status and congestion markings remain legible without relying on color alone; keyboard focus indicators are present.
- [ ] UI works at 1366×768 and screenshot capture for a 3-minute demo shows the map rather than panels.
- [ ] No fake success, invented traffic totals, or unverified historical claims.

**Suggested uncoached test:** Give three people the Exit 14 map and say only, **“Try to get more cars through this interchange.”** Do not instruct or point to controls. Time first meaningful click, valid edit, test invocation and result comprehension; count misclicks, hesitations and failed attempts. Ask **“What changed? Did it help? What would you try next?”** Write down exactly where they struggled. Fix confusion in that order, rather than starting from color/style critiques. A first-time success clip can be used in the Vert demo if recording permission is obtained.

## 9. Three-minute demo-oriented UX target

- **0:00–0:20:** Recognizable real highway; one visible bottleneck; understandable CTA.
- **0:20–1:05:** Draw one useful connector and visibly show its attachment.
- **1:05–1:40:** Retest; clearly communicate compilation/simulation; fast-forward to traffic consequence.
- **1:40–2:30:** Show vehicles using the road, highlight congestion/queue behavior, then open matched comparison.
- **2:30–3:00:** Summarize actual trip outcome, reveal a tradeoff, and show how to revise once more.

**Definition of done (Vert):** An unfamiliar person can *use* INTERSTATE as a playable design experiment without narration, instead of merely admiring an engineering monitoring console. The experience communicates **“I changed the road, traffic changed for a reason, I want to try another idea.”**

## References

- Team Phase 2 specification: `phase2.md` (especially §§1, 5–6, 12–13, 17–18 and Agent F handoff).
- Public repository: https://github.com/ahanqiliu903/eeg-fall-26-hackathon
- Source code reviewed: `Home.tsx`, `MapTools.tsx`, `Metrics.tsx`, `Compare.tsx`, `control.ts`, `Picker.tsx`. Repository may have moved since review; inspect the current branch before implementation.
