| Specification | Decision |
|---|---|
| Status | Proposed specification for team review |
| Initial construction environment | New Jersey Turnpike Exit 14 |
| Product direction | Redesign a real interchange, run a repeatable traffic test, and see who benefited or is still waiting. |
| Proposed hackathon target | One editable interchange, one rush-hour test, and one optional objective with two demonstrably different solutions. |

## 1. Product Vision

INTERSTATE lets players reshape a real interchange by drawing roads, removing connections, rearranging lanes and testing whether their designs improve traffic.

**Observe → form an idea → build → simulate → compare → revise.**

Players can create practical improvements, attempt unconventional designs or deliberately cause chaos. Construction and free experimentation are the primary experience. Players can build immediately, pin an objective when they want direction, dismiss it midway, and keep working on the same map. Additional traffic tests and optional budgets can give experienced players tighter constraints.

The original interchange provides the starting environment. The player’s redesign provides ownership. A matched baseline simulation reveals the consequences.

### Optional objectives

A traffic test defines who wants to travel, when they depart, and when the run ends. An objective names an outcome for that test. The team authors the traffic situation, the affected travelers, and a measurable target. Any legal redesign that meets the target qualifies. The same construction tools and traffic observations are available throughout sandbox play.

**Proposed first objective — Keep Exit 14 moving.** Get a published number of northbound Turnpike drivers to the eastbound extension by the end of the morning test, while serving at least as many northbound through drivers as the original interchange. Show both arrival counts and their targets. The map already contains both movements. Set the numbers after measuring the baseline and demonstrating two distinct ways to meet them. [Exit 14 movement definitions](https://github.com/ahanqiliu903/eeg-fall-26-hackathon/blob/4c054f36c00ddaeb5bf1d567d1a92e405fcf0f96/data/roads/README.md)

An alert describes something the simulation observed. An objective describes something the player may choose to accomplish. An unattended queue can be interesting even in a sandbox where the player deliberately caused it. At the end of a run, the game reports what happened during that specific test. The player decides whether the design is finished.

### Success criteria

A first-time player can do the following.

- Identify a congested movement from a map alert and inspect where those drivers are headed.
- Draw a road that connects to the network.
- Understand whether a crossing connects or passes overhead.
- Run vehicles through their design.
- Recognize who benefited, who is still waiting and whether a queue moved elsewhere.
- Revise the design and return to the same moment in the rush hour with one retest action.
- Ignore, pin or dismiss the optional objective and continue building.

## 2. Core Technical Principle

**INTERSTATE supplies the construction interface. SUMO supplies network compilation and traffic simulation.**

The construction pipeline uses SUMO’s editable network representations, compiler and supporting tools.

**Player edit → editable design → SUMO source files or patches → NETCONVERT → compiled network → matching 3D scene → simulation**

### Responsibility boundary

| Responsibility | Owner |
|---|---|
| Drawing, selection, snapping and previews | INTERSTATE |
| Player-facing road configurations | INTERSTATE |
| Translating edits into SUMO-compatible input | INTERSTATE |
| Compiling the simulation network | SUMO NETCONVERT |
| Default lane geometry and junction geometry | SUMO network builder |
| Default lane connections | SUMO network builder, subject to explicit overrides |
| Right-of-way and internal junction paths | SUMO network builder |
| Driving, lane changing and traffic simulation | SUMO |
| Browser undo/redo, saving and revisions | INTERSTATE |
| 3D surfaces, markings, scenery and bridge presentation | INTERSTATE |
| Player-facing validation messages | INTERSTATE, informed by SUMO output |
| Experiment setup, revision identity and result comparison | INTERSTATE |
| Persistent congestion alerts, affected-trip accounting and optional objective evaluation | INTERSTATE, using SUMO observations |

After compilation, INTERSTATE checks the rendered geometry, the requested journeys and the game’s construction rules. A compiled design can still strand travelers or move congestion to another entrance.

## 3. SUMO Components to Reuse

### NETCONVERT

Run NETCONVERT on the backend for the following operations.

- Compile editable network descriptions.
- Apply supported modifications to existing networks.
- Generate lane and junction geometry.
- Compute default connections.
- Build right-of-way information and internal junction paths.
- Process supported road splits and lane transitions.

Pin the executable version and compiler options for reproducible builds.

### Editable SUMO network files

Use SUMO’s plain XML representation as the compiler interface.

- Nodes define junction positions, elevations and controls.
- Edges define directed roads, shapes and road properties.
- Lanes carry lane-specific properties.
- Connections define permitted movements between edges or lanes.
- Traffic-light definitions supply signal programs when supported.

Use supported split and deletion instructions where appropriate. Treat each generated `.net.xml` as a compiled artifact. Make persistent edits through the source description or supported patches. [SUMO plain XML](https://sumo.dlr.de/docs/Networks/PlainXML.html)

### Supporting tools

- Use **sumolib** to read accepted networks, inspect geometry and connections, and support routing and network queries.
- Use **netcheck** to supplement connectivity, reachability and right-of-way checks. Verify the trips actually requested by each scenario separately.
- Use **netdiff** when debugging differences between revisions.
- Evaluate **ramp-generation options** for specific merge and diverge templates. An option that adds lanes must correspond to a visible construction choice.

### NETEDIT

Use NETEDIT in three ways.

- A reference for established editing behavior.
- A development tool for inspecting generated networks.
- A source of examples for splitting, reversing, lane editing and connection management.

NETEDIT exposes these operations in its desktop editor. INTERSTATE implements browser gestures and edit history against its authored design, then uses NETCONVERT on the server. [NETEDIT editing modes](https://sumo.dlr.de/docs/Netedit/editModesNetwork.html)

### TraCI

Continue using TraCI for simulation control and supported runtime changes such as speed limits and permissions.

New roads, deleted roads, altered lane counts and reconstructed junctions use the compile-and-restart pipeline. Collect traffic measurements in simulation time so alert detection works at every playback speed.

## 4. Product Scope

### Full construction experience

- Draw straight and curved roads.
- Connect new roads to existing roads.
- Delete roads and junction branches.
- Reshape existing road segments.
- Configure lane count, direction, speed and restrictions.
- Edit lane-to-lane connections.
- Build elevated roads and bridges.
- Inspect routes and bottlenecks.
- Save designs, undo changes and restore the original.
- Compare a redesign against the original or a previous revision using matched demand.
- Locate persistent traffic problems and inspect which travelers are affected.
- Track an optional objective or freely retest a design of the player’s choosing.

### Outside the initial scope

- Buildings, zoning and population growth.
- Utilities and municipal services.
- Pedestrian, bicycle and public transit networks.
- Terrain sculpting and tunnels.
- Structural certification of bridges.
- Multiplayer construction.
- Continuous topology rebuilding beneath moving vehicles.

## 5. Core Modes

| Mode | Purpose | Simulation behavior |
|---|---|---|
| Observe | Inspect roads and traffic | Run, pause or accelerate |
| Build | Modify a proposed network | Pause and collect edits in a draft |
| Test | Run the compiled redesign | Start from the common scenario time and offer fast-forward |
| Compare | View the redesign beside the original or a previous revision | Match demand, camera and simulated time |
| Review | Examine results and plan another edit | Preserve tested results |

Entering Build keeps the camera at the area under investigation. Label the last tested results **Previous design** and give the draft its own revision. The player can make several edits before pressing **Retest** once.

Each tested layout starts its own vehicles from the common scenario start, including any warm-up. Pinning or dismissing an objective is a display action. If it requires a different traffic test, offer an explicit action to run that test while keeping the design.

## 6. Construction Interface

### Main tools

- Select / inspect.
- Draw road.
- Reshape road.
- Configure road.
- Edit lane connections.
- Demolish.
- Undo / redo.
- Test design.
- Compare with the original or previous design.
- Jump the camera to a traffic problem or fast-forward to its previous onset.

### Construction panel

- Road preset.
- Straight or curved placement.
- Lane arrangement.
- Speed limit.
- Elevation.
- Snapping options.
- Parallel-road placement when supported.

### Interaction principles

- Preview structural and destructive changes.
- Show travel direction while editing.
- Keep camera movement available.
- Explain invalid placement at the relevant location.
- Allow cancellation without losing committed edits.
- Distinguish draft geometry from accepted compiled geometry.
- Remember the last road settings and supply usable preset defaults. Drawing a typical ramp takes a start, a path and an attachment. Lane-by-lane editing is available when the player wants a particular movement.

A top-down view is the default construction view. Players can orbit into 3D to inspect crossings and bridges.

### Traffic inspection panel

A compact problem list shows the affected road or movement, start time and current state. Selecting a row focuses the map, outlines the affected lanes and opens the relevant route or entrance counts. A pinned objective has its own progress row with current counts, targets and the remaining test time. An informational alert stays dismissible in the interface and remains available in the run history.

## 7. Road Drawing

### Workflow

1. Choose a road configuration.
2. Select the start.
3. Position the endpoint and curve controls.
4. Inspect the preview.
5. Confirm the segment.
6. Continue drawing or finish.

### Placement modes

- In **Straight** mode, the start and endpoint define the path.
- In **Curved** mode, control points define a smooth path.
- In **Continuous** mode, placement continues from the previous endpoint.

The browser converts curved authoring geometry into sampled road shapes suitable for SUMO input. It retains the original control points for later editing.

### Preview

The preview includes the following details.

- Approximate road footprint.
- Lane directions.
- Proposed attachments.
- Elevation and slope.
- Crossing behavior.
- Placement errors.

Preview geometry is provisional. After compilation, the accepted scene uses SUMO’s generated lane and junction geometry.

### Snapping

Support the following snap targets.

- Endpoints and junctions.
- Existing road paths.
- Direction and tangent alignment.
- Common angles.
- Compatible elevations.

Snapping establishes a proposed attachment. The design must separately record whether that attachment creates an actual traffic connection.

### Mid-segment attachment

Attaching midway along a road introduces a junction and splits the affected road.

Use SUMO’s split instructions where suitable, or emit explicit replacement segments when required by the design representation.

INTERSTATE records the relationship between the original road and its resulting pieces so selection, history and saved designs remain understandable. Preview which carriageway and direction will split. Child segments inherit the road properties, existing through movement and surviving explicit connections. Flag any ambiguous lane reference at the junction. Undo removes the attachment and restores the parent in one action.

## 8. Geometry and Elevation

### Reshaping

Players can adjust road control points and junction positions.

Moving a shared junction previews changes to all attached roads. Moving an internal control point changes the selected road’s path.

NETCONVERT recomputes affected lane and junction geometry when the design is tested.

### Elevation

- Junctions and road-shape points carry elevation.
- Connected endpoints must meet at compatible elevations.
- Players can create rising, level and descending sections.
- Display grade and crossing clearance.
- Validate against documented project limits.

SUMO stores and processes elevation geometry. INTERSTATE supplies elevation controls, crossing interpretation and game-specific clearance validation.

### Crossing rules

| Situation | Behavior |
|---|---|
| Compatible at-grade crossing | Preview a junction and explicitly add its topology |
| Sufficient vertical separation | Overpass with no traffic connection |
| Insufficient clearance | Invalid placement |
| Intentional elevated attachment | Explicit connection at matching elevation |

Record a shared junction only when the design explicitly joins the roads. Inspect the elevation of both roads at the actual crossing point.

### Bridges

Render bridge decks, barriers and supports from accepted road geometry and presentation metadata.

Bridge supports and visual structures are INTERSTATE presentation features. Clearance and grade limits are game rules expressed in meters and percent grade.

## 9. Road Configuration

### Editable properties

- Lane count.
- One-way, two-way or asymmetric direction allocation.
- Speed limit.
- Lane width.
- Vehicle permissions.
- Widening side or anchor.
- Road preset.

A player-facing two-way road may compile into multiple directed SUMO edges. The interface should preserve one understandable road selection where appropriate.

### Lane width

Lane width affects road footprint and generated geometry. Any capacity or driving-behavior effect attributed to lane width requires an explicitly configured and tested simulation relationship.

### Lane arrangement

Show a cross-section with a clearly indicated reference direction.

Players can add or remove lanes, change directions and modify permissions. Identify left and right relative to the displayed travel direction. Show which existing lane continues, ends or changes assignment when the arrangement changes.

Changes must regenerate the corresponding SUMO inputs and trigger connection validation.

### Widening

Allow left, right or centered widening.

Translate the chosen anchor into the reference geometry, offsets and lane-spread settings used by SUMO. Show the resulting footprint before committing.

### Runtime versus design changes

Speed and permission changes may use TraCI during a running experiment.

Persistent construction settings must also be stored in the design so recompiling and rerunning reproduces them.

## 10. Junctions and Lane Connections

### Automatic connections

Delegate ordinary connection generation to SUMO.

INTERSTATE determines the intended topology and junction settings, then inspects the compiled output for missing or unintended movements. The browser previews the intended movement and displays the accepted SUMO connections after compilation.

### Manual overrides

The connection tool displays incoming and outgoing lanes.

Players can add or remove permitted movements. Store those choices as explicit SUMO connection definitions or deletions.

When a road edit invalidates an override, highlight the junction and identify which incoming or outgoing lane changed. Let the player repair the movement or explicitly restore the generated defaults. Apply each override to the intended logical lane and preserve unrelated legal movements.

### Highway behavior

Support these motorway movements.

- Ramp entries and exits.
- Lane additions and drops.
- Dedicated merge lanes.
- Multiple incoming movements.

SUMO’s splitting, connection and ramp-building capabilities provide the underlying network machinery.

An acceleration lane or a dropping lane may deliberately end, requiring drivers to merge before its end. Validate whether the requested travelers can reach their destinations under the lane-change and vehicle-class rules. Use observed traffic to reveal a legal merge that performs poorly. Preview any compiler option that adds capacity and verify its effect on the accepted network. [SUMO motorway modeling](https://sumo.dlr.de/docs/Simulation/Motorways.html)

### At-grade controls

The full product may expose the following controls.

- Priority junctions.
- Stop-controlled junctions.
- Traffic lights.

Use SUMO’s supported junction and signal definitions. Advanced signal-phase editing is deferred.

## 11. Demolition

- Highlight the exact segment before deletion.
- Remove associated connection definitions.
- Preserve shared junctions still in use.
- Allow splitting before partial demolition.
- Make the operation undoable.

SUMO supports edge, lane and connection deletion instructions. INTERSTATE translates player selection into those operations and tracks their consequences.

Disconnected drafts are permitted during editing. Before simulation, report disconnected entrances, unreachable destinations and affected requested journeys.

Protect the scenario identities of entry and exit portals. Deleting the road serving a portal keeps the entrance or destination visible. When a structurally valid design cuts off requested trips, report those trips and run the journeys that still have legal routes. A compiler or mapping failure gets a build diagnostic.

## 12. Traffic Demand and Routing

### Stable boundaries

Entry and exit portals retain stable scenario identities.

Freeze trip requests from the scenario before examining a redesign’s connectivity. Construction changes the routes available between portals. The same travelers still want to make the trip.

### Route generation

For each compiled design, perform these steps.

- Map portals to accepted network edges or lanes.
- Compute legal routes by vehicle class.
- Identify unreachable journeys.
- Preserve the frozen departure schedule and vehicle characteristics.

Reuse SUMO routing tools or sumolib where appropriate. The current engine selects a fastest path per origin, destination and vehicle class. Recompute legal paths on each design under the same policy and expose the path used. A new parallel road can legitimately receive little traffic. Evaluate congestion-aware rerouting as a separate routing-policy decision. [Current route selection](https://github.com/ahanqiliu903/eeg-fall-26-hackathon/blob/4c054f36c00ddaeb5bf1d567d1a92e405fcf0f96/services/sim/app/engine.py#L68)

### Unserved demand

At the observation time, classify each trip whose requested departure is due.

- Unreachable journeys.
- Journeys waiting to enter.
- Vehicles still traveling.
- Completed journeys.
- Terminal failures or exceptional removals.

Each due trip occupies exactly one of these categories. Report admissions as a separate count. A trip lacking a legal route counts as unreachable. A routable trip still waiting at its entrance counts in the source backlog. Reconcile the totals for the whole map and for each objective movement.

### Route inspection

Selecting a road should expose relevant origins, destinations and movement volumes.

Selecting a vehicle should expose its destination and planned route. Selecting a queue should show the upstream approach and downstream movements so the player can investigate where the restriction starts.

## 13. Testing and Comparison

### Test workflow

1. Validate the draft.
2. Generate SUMO source files or patches.
3. Run NETCONVERT.
4. Read the accepted compiled network.
5. Validate connectivity and intended edits.
6. Generate the matching scene.
7. Resolve routes, account for unreachable requests and start a fresh simulation.
8. Evaluate traffic problems during the run and produce a revision-specific report at the cutoff.

### Comparison

Original and redesign use separate compiled network bundles. Both receive the same experimental inputs.

- Requested journeys, stable trip identities and departure schedule.
- Vehicle characteristics, driver parameter assignments and scenario seed.
- Scenario start time, warm-up, measurement window and cutoff.
- Routing policy and scenario-defined incident conditions.

An incident triggered on only one side creates a separately labeled experiment. If an authored incident can no longer be located on a redesigned road, surface the mismatch before scoring a comparison that requires it.

Routes may differ because the networks differ. An objective always uses its published reference and targets. The player may separately compare the current design to their previous attempt.

### Fast retesting and Parallel Universes

1. From the spot the player is inspecting, **Retest** submits the draft, displays progress and keeps the previous report available.
2. **Run to previous problem** offers a specific time, such as *08:12, exit queue reached the through lanes*. Run the new layout from the common start at accelerated speed. Evaluate every measurement interval and retain earlier events encountered on the new layout.
3. At the selected time, pause or resume normal playback. Link cameras and clocks in the two live views. If the player removed the original ramp, show its former location on the reference and highlight the relevant travelers or corridor on the redesign.
4. Show whether the earlier problem is active, cleared, absent so far, or replaced by a problem elsewhere. The player can continue to the cutoff for a final result.

The current Parallel Universes implementation advances two engines together with one frozen schedule, and both engines load the same network. Extend the session to accept a distinct compiled network and scene for each side. Reuse a matching reference report and timestamped observations immediately. Visual replay at arbitrary times requires a recorded trace or a fresh run to that time. Full recording and scrubbing are later work. [Current paired-session implementation](https://github.com/ahanqiliu903/eeg-fall-26-hackathon/blob/4c054f36c00ddaeb5bf1d567d1a92e405fcf0f96/services/sim/app/sessions.py#L49)

### Detecting and explaining problems

| Condition | Evidence and player feedback |
|---|---|
| Persistent or growing queue | Measure slow or stopped traffic over a configured interval. Highlight the connected queue and show where its tail is moving. |
| Spillback into another movement | Verify that the queue has reached a connected upstream lane used by another movement. Mark the affected approach and the first time it was affected. |
| Entrance backlog | Count travelers due to depart who still cannot enter. Mark the entrance even when few cars are visible on the map. |
| Unreachable destination | Name the entrance, destination and affected vehicle class. Show the number of requested trips that lost a legal route. |
| A problem moved | In Compare, identify where one persistent queue cleared and another appeared. Let the player inspect both locations and their time histories. |

For traffic alerts, evaluate in simulation time, apply a persistence threshold, group related lanes on one movement, and require sustained recovery to clear the alert. Keep onset, duration, peak, location and final state. Check reachability as soon as routes are resolved. The repo already exposes lane queue counts, speeds, backlog and rolling trip metrics. The game layer adds the detection rules, whole-run history and map explanations. [Current simulation measurements](https://github.com/ahanqiliu903/eeg-fall-26-hackathon/blob/4c054f36c00ddaeb5bf1d567d1a92e405fcf0f96/packages/contracts/src/types.ts#L50)

### Evaluating optional objectives

An objective specifies a test version, movement groups identified by stable origins and destinations, a cutoff, and visible thresholds. For *Keep Exit 14 moving*, count arrivals for both the exit-bound and the through group. For this objective, each requested origin, destination and vehicle-class combination in those two groups must retain a legal route. Display that reachability condition with the arrival targets. Replacing an entire ramp still gives the player credit for getting those drivers to their intended exit.

Show progress during the run. At the cutoff, display the observed and required counts for every condition, including the one that limited a missed target. A run with a recovered queue keeps that queue in its report. “No persistent problems detected during this test” is a valid observation when the detector found none across the measurement window.

### Results

Lead with the number of scheduled travelers who arrived and the most important improvement or regression by movement. The detail view includes the following measures.

- Requested, admitted and completed journeys.
- Unreachable and unfinished journeys.
- Source backlog.
- Waiting and delay.
- Queue lengths.
- Completed-trip travel times.

Show completed-trip averages alongside unfinished and unserved counts. Distinguish elapsed time from requested departure, time waiting to enter, and delay relative to the route’s free-flow time. A redesign can change route length and therefore its own free-flow reference.

For example, a result could read *The exit queue stayed clear at 08:12. By the cutoff, 18 more exit-bound drivers arrived and five fewer through drivers arrived.* The numbers here illustrate the presentation. In play, the sentence and the underlying counts come from the two runs.

Label partial-run results and associate all results with their exact design revision.

## 14. Editable Design and Compiled Artifacts

### Editable design

The browser needs an authoring representation for the following data.

- Road control points.
- Player-facing road groups.
- Junction attachments.
- Lane configurations.
- Explicit connection overrides.
- Elevation and bridge metadata.
- Protected portal mappings.
- Edit history, revision identity and original-to-split road relationships.

This representation preserves player intent and supplies the interface and persistence layer over SUMO-compatible concepts.

### Compiler inputs

Generate complete plain XML files, patches against a pinned base network, or a documented combination.

Choose a reproducible strategy and capture its inputs. Every accepted compiled network must be reproducible from those inputs.

### Compiled bundle

Each accepted revision contains these artifacts.

- SUMO network.
- Matching road scene.
- Editable-to-generated ID mappings.
- Portal mappings.
- Compiler version and options.
- Validation report.
- Input/content hashes.

Retain SUMO’s generated internal lanes in the accepted scene and identify them as generated when inspecting a junction.

### Run record

Store the design and test versions, schedule and routing-policy identifiers, seed, incident conditions, observation window, aggregate and per-movement counts, timestamped alerts, and any objective result. Mark each report as partial or complete. Key a cached reference by the design and experimental inputs that produced it. Keep alert locations in the tested geometry so an old lane identifier cannot select an unrelated lane in a new design.

## 15. Compilation, Validation and Recovery

### Backend

- Run bounded, isolated compilation jobs.
- Validate submitted design data.
- Set process time and resource limits.
- Capture warnings and errors.
- Preserve the pinned base network.
- Cache identical builds.
- Clean temporary artifacts.
- Return revision-matched bundles and bind every run to its own network and scene.
- Measure compile time and time to the selected traffic timestamp on the demo host.

### Frontend

- Perform fast placement checks.
- Show provisional previews.
- Submit design revisions.
- Display compilation progress.
- Translate diagnostics into actionable feedback.
- Apply a response only to the revision that requested it. Keep the selected problem or geographic location available when moving between tests.

### Failure behavior

After a failed build, the player retains access to the following items.

- The editable draft.
- The last successful compiled revision.
- Previous results.
- Undo/redo history.

Control compiler transformations through explicit options. If the accepted network unexpectedly removes an authored road, changes its permitted movement, or alters another part of the design, identify the discrepancy and block publication of that bundle. A valid design with poor traffic performance can still run.

### Validation layers

1. **Editor checks** cover placement, attachment, grade and clearance.
2. **SUMO compilation** produces the network and diagnostics.
3. **Post-build checks** verify expected roads, connections, portals and permissions.
4. **Demand checks** verify legal routes and complete journey accounting.
5. **Presentation checks** verify alignment between the rendered map, simulated vehicles and alert locations.

## 16. Undo, Saving and Identity

Undo/redo operates on player-authored state, including dependent topology changes.

A split action includes the attachment, resulting segments, property inheritance and connection changes.

Use NETEDIT’s undo behavior as a reference. INTERSTATE owns browser edit history.

Save the following information with each design.

- Format version.
- Base map revision.
- Editable design.
- Portal identities.
- Compiler configuration reference.
- Scenario settings.

Compiled artifacts and results reference the saved design revision.

Support local draft recovery, duplicate design and restore original. Reopening a design restores its editable controls and portal identities. Display its previous test result with the exact tested revision. A later edit creates a new draft.

Sharing is a later feature.

## 17. Delivery Milestones

### Milestone 1 — Reusable SUMO build pipeline

- Export or reconstruct editable inputs from the baseline.
- Pin compiler options.
- Compile without intentional changes.
- Generate a matching scene.
- Check geometry, permissions, connections and portals.
- Freeze one Exit 14 test schedule, establish movement counts, and measure the unedited run on the intended demo host.

This milestone is complete when the reusable pipeline preserves the baseline within documented tolerances and the team can reproduce its movement counts and locate a traffic condition worth showing the player.

### Milestone 2 — Connected construction

- Straight and curved drawing.
- Endpoint and mid-segment attachment.
- SUMO-backed splitting.
- Default connection generation.
- Demolition and undo/redo.
- Traffic using newly constructed roads.

Demonstrate that a player-created route compiles, renders and carries vehicles, and that undo restores the original movement. Test a newly attached ramp and the existing through road in the same run.

### Milestone 3 — Configuration and comparison

- Lane count and direction.
- Speed and permissions.
- Widening controls.
- Explicit lane connections.
- Separate original/redesign network bundles.
- Matched demand and unserved-trip accounting.
- A persistent problem list, map focus and basic route inspection.
- One-action retest, accelerated return to the previous problem, and synchronized Parallel Universes views.
- One dismissible objective with per-movement progress and final results.

This milestone is complete when a first-time player can tell who benefited and who is still waiting. Demonstrate two materially different redesigns that satisfy the same objective under identical demand. Measure the time from pressing Retest to reaching the previous trouble spot.

### Milestone 4 — Expanded interchange editing

- Elevation and bridges.
- Reshaping.
- Additional junction controls.
- Route inspection.
- Save/load and recovery improvements.

Demonstrate that a player can build, test, save and reopen a substantial redesign entirely through the game.

### Milestone 5 — Extended sandbox

- Parallel-road placement.
- Sharing.
- Additional maps.
- Optional budgets and additional authored objectives or traffic tests.

The proposed hackathon demonstration draws from milestones 1–3. Preserve existing overpass geometry from the first build. Decide the earliest milestone for constructing new flyovers after trying two plausible solutions on the actual map. The appendix assigns the work in increments so the team can demonstrate one complete turn early.

## 18. Acceptance Scenarios

1. Draw a curved ramp and observe vehicles using it.
2. Attach midway along a road without breaking existing through movements.
3. Add a lane and validate downstream connections.
4. Reverse a road and flag incompatible movements.
5. Delete a connection without losing requested journeys from accounting.
6. Build an overpass without creating an unintended junction.
7. Reject insufficient clearance with an understandable explanation.
8. Undo a split or deletion completely.
9. Preserve the draft after compilation failure.
10. Compare different networks with identical requested demand.
11. Save and reload an equivalent editable design.
12. Prevent stale compilation results from replacing newer revisions.
13. Confirm rendered lane geometry matches the accepted SUMO network.
14. Surface unexpected compiler modifications rather than silently accepting them.
15. Ignore, pin, dismiss and resume an objective while keeping access to the map, draft and construction tools.
16. Pass the same objective with two materially different designs. Both must satisfy the published arrival target and the through-traffic condition.
17. Let a brief slowdown clear quietly. Extend it into a persistent queue, issue one grouped alert, and keep its history after recovery.
18. Detect a queue extending into a connected upstream movement. A road crossing on another level must stay outside the highlighted queue.
19. Cut off a destination and separately back up an entrance. Show unreachable and waiting-to-enter trips in distinct counts, with all due trips reconciled.
20. Run a legal acceleration-lane merge with an ending lane and demonstrate that the intended vehicle classes can continue.
21. Fast-forward a redesign to the previous problem time. Match normal-speed outcomes at that timestamp and include any problem that arose earlier.
22. Compare two distinct geometries at the same simulated time. If the old ramp was demolished, keep its old alert anchored to its tested layout.
23. Mark a partial test as in progress and show final objective counts at the published cutoff. Retain any earlier recovered problems.
24. Give a new player the map and a completed retest. They can point to where a change helped, identify a tradeoff when present, and choose what they want to try next.

## 19. Open Review Items

The sandbox, optional objectives, visible problem reports and accelerated retesting are product decisions for this draft. The following items need evidence from the baseline or a player session.

- **Success presentation.** Calibrate the Exit 14 arrival targets, the through-traffic condition, and the thresholds for persistent queues, spillback and recovery. Check that players can explain the result.
- **Road identity.** Finalize split lineage, widening anchors and lane-identity rules across removals, reversals and explicit overrides.
- **First-release boundary.** Establish which construction tools are needed for two genuinely different solutions and whether a minimum elevation tool moves earlier.
- **Iteration time.** Measure build time and wall-clock time to the previous trouble spot. Set a target on the demo hardware and choose a useful rush-hour window.
- **Routing and delay.** Confirm the routing policy used for scored tests and the free-flow reference for any displayed delay comparison.
- **Persistence.** Decide how soon local draft recovery must survive a browser reload and how much test history a saved design retains.
- **Delivery.** Confirm the demonstration environment, available SUMO processes, team capacity and behavior when a second live comparison is unavailable.

## 20. Product Definition

**INTERSTATE is a road construction sandbox built on SUMO’s network-building and simulation capabilities.**

Players express a design through an accessible construction interface. SUMO compiles and simulates that design. INTERSTATE shows what happened to the travelers, takes the player back to the moment their change mattered, and gives them the choice of what to build next.

## Appendix A — Subagent implementation tasks

These are assignable work packages. Each brief names a deliverable another agent can consume and a check that demonstrates it works. The lettering expresses dependencies, so a small team can run several briefs sequentially.

### A. Design and experiment contracts

**Own** the shared TypeScript and Python contracts. Define the minimum fields for a design revision, a logical road and lane, attachment and split relationships, build diagnostics, a compiled bundle reference, a test definition, a timed traffic observation and a run report. Keep existing scenario and incident sessions readable.

**Start with** the current road scene and session request. Publish one unchanged design, one mid-road ramp edit, and one example report with an affected movement. These examples let the editor, compiler and results agents agree on IDs, units, time and revision boundaries.

**Hand off when** both languages accept the same examples, an invalid reference produces an identifiable diagnostic, and a consumer can distinguish the draft, the last tested design and the comparison reference. [Browser contracts](https://github.com/ahanqiliu903/eeg-fall-26-hackathon/blob/4c054f36c00ddaeb5bf1d567d1a92e405fcf0f96/packages/contracts/src/types.ts) · [Service contracts](https://github.com/ahanqiliu903/eeg-fall-26-hackathon/blob/4c054f36c00ddaeb5bf1d567d1a92e405fcf0f96/services/sim/app/contracts.py)

### B. SUMO construction compiler and scene export

**Own** the conversion from an authored revision to a compiled network, matching scene, ID mapping and validation report. Generalize the existing Exit 14 builder so newly authored roads can be exported. Implement the unchanged round trip first, then split, attach, delete, properties and explicit connections.

**Depends on** A’s design and bundle examples. Supply D with base and changed bundles and C with accepted geometry or road-specific diagnostics.

**Hand off when** one curved ramp and its through movement both survive compilation, an undo-equivalent input rebuilds the baseline, existing flyovers stay separated, and an unintended compiler transformation is reported. [Road builder](https://github.com/ahanqiliu903/eeg-fall-26-hackathon/blob/4c054f36c00ddaeb5bf1d567d1a92e405fcf0f96/tools/geo/build.py) · [Scene validator](https://github.com/ahanqiliu903/eeg-fall-26-hackathon/blob/4c054f36c00ddaeb5bf1d567d1a92e405fcf0f96/tools/geo/validate_scene.py)

### C. Browser construction editor

**Own** selection, road drawing, snapping, mid-road attachment, previews, lane configuration, demolition and atomic undo/redo. Keep the viewport usable while drawing. First deliver a gesture that creates a connected ramp. Add manual lane assignment, widening, reshaping and elevation in milestone order.

**Depends on** A’s examples. Work against those while B builds the compiler. Hand B the authored revision and hand F the selected road, map location and draft revision.

**Hand off when** a player can attach to the intended carriageway, see the existing through movement, change a property, delete a segment, and reverse a split with one undo. Demonstrate the same gesture on B’s actual compiled geometry and recover the draft after a rejected edit. [Map controls](https://github.com/ahanqiliu903/eeg-fall-26-hackathon/blob/4c054f36c00ddaeb5bf1d567d1a92e405fcf0f96/apps/web/src/ui/MapTools.tsx) · [Scene picking](https://github.com/ahanqiliu903/eeg-fall-26-hackathon/blob/4c054f36c00ddaeb5bf1d567d1a92e405fcf0f96/apps/web/src/scene/Picker.tsx)

### D. Demand, routing and revision-aware sessions

**Own** service integration. Wire the compiled bundle into a fresh session, freeze requested trips before route filtering, compute legal paths per layout, and report every due traveler’s state by movement. Give each Parallel Universes engine its own network and scene. Implement accelerated advance to a target simulated time.

**Depends on** A’s experiment contract and B’s bundles for real-network verification. Provide fixed-cadence observations and trip counts to E, and clock, revision and progress updates to F. D owns integration into the shared simulation loop.

**Hand off when** both networks run the same requested travelers, disconnecting a destination preserves its trip count, and advancing to a timestamp produces the same observations as running that design at normal speed. [Demand scheduling](https://github.com/ahanqiliu903/eeg-fall-26-hackathon/blob/4c054f36c00ddaeb5bf1d567d1a92e405fcf0f96/services/sim/app/demand.py) · [Simulation sessions](https://github.com/ahanqiliu903/eeg-fall-26-hackathon/blob/4c054f36c00ddaeb5bf1d567d1a92e405fcf0f96/services/sim/app/sessions.py)

### E. Traffic detection and objective evaluation

**Own** the rules that turn traffic observations into a problem history and a test result. Implement queue persistence and recovery, connected upstream spillback, entrance backlog, unreachable movements, and outcome-based objectives. Return the location, first time, evidence and affected group for each reportable problem.

**Depends on** A’s report examples. Develop against short sample traces, then integrate with D’s actual observations and G’s calibrated test definition. Hand F timestamped alerts and per-condition progress.

**Hand off when** a brief stop clears quietly, a sustained queue opens and closes one alert, a grade-separated crossing stays uninvolved, and two designs with equal qualifying traveler outcomes receive the same verdict. Verify the same history at normal and accelerated speeds.

### F. Parallel Universes, alerts and results interface

**Own** the problem list, map focus, optional objective tracker, Retest action, previous-problem time control, synchronized comparison and review screens. Carry the camera and selected area through rebuilding. Display the old result under its tested revision as soon as a new draft exists.

**Depends on** A’s examples for the first UI pass, C’s selection interface, D’s clocks, and E’s alert and objective reports. F owns the comparison controls and their connection to the main interface.

**Hand off when** one action takes the player from an edited road to the earlier trouble spot, both live views show the same time on their own geometry, and dismissing an objective lets the player continue from the same place. [Comparison interface](https://github.com/ahanqiliu903/eeg-fall-26-hackathon/blob/4c054f36c00ddaeb5bf1d567d1a92e405fcf0f96/apps/web/src/ui/Compare.tsx) · [Results interface](https://github.com/ahanqiliu903/eeg-fall-26-hackathon/blob/4c054f36c00ddaeb5bf1d567d1a92e405fcf0f96/apps/web/src/ui/Metrics.tsx)

### G. Exit 14 traffic test and objective design

**Own** the playable situation. Identify two stable traveler groups, find a short repeatable rush-hour window with an observable bottleneck, and calibrate arrival and through-traffic targets. Record the original layout and two materially different viable redesigns. Keep these solutions as verification examples.

**Can start immediately** on the existing baseline. Use B and D for final redesign measurements and E for the objective verdict. Hand the team the exact demand, time window, thresholds, observed outcomes and two reference designs.

**Hand off when** the original layout exhibits a problem a player can locate, both distinct fixes pass, and a design that merely cuts off exit traffic visibly misses the target. If the current traffic never creates an interesting choice, revise the test demand or window and rerun all three layouts.

### H. Independent integration and playtest verification

**Own** end-to-end verification of the player’s normal path from Observe through Build, Retest, Compare and Review. Check the acceptance scenarios in §18 against the milestone being demonstrated. Test with a fresh player where available and record which observations come from a person versus an automated check.

**Can start immediately** by preparing the acceptance matrix. Run the integrated checks after B–G deliver the relevant pieces. Exercise build failure, stale responses, a disconnected destination, a moved queue, and a previous alert on a demolished road.

**Hand off when** the team has reproducible pass/fail evidence, measured build and retest times on the stated host, and a record of whether a player could identify a tradeoff and choose another edit. Flag any check that still needs a human playtest. [Existing integration tests](https://github.com/ahanqiliu903/eeg-fall-26-hackathon/tree/4c054f36c00ddaeb5bf1d567d1a92e405fcf0f96/tests/integration)

### Coordination and first integration

Start A, G’s baseline work and H’s acceptance matrix together. Once A publishes its examples, B, C, D, E and F can progress on their respective inputs. For the first integration, connect C’s single ramp edit to B’s compiler, run it through D, surface one real alert from E in F, and have H verify that the player can retest the same rush hour. Expand the toolset after that turn works end to end.

A owns shared schema changes. B owns compilation and export. D owns integration into the service and simulation loop. F owns the comparison interface. Each handoff identifies its revision, inputs, observed result and remaining limitations so downstream agents can reproduce it.
