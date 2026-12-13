# Phase 2 acceptance checklist

Owner: phase H. Plan written on December 12, 2026 at commit 591c1de. Results added the same day,
after phases A to F were joined.

Letters here are the **phase** letters in phase2.md Appendix A. They are not the role
letters in AGENTS.md (there, A is geo and C is traffic). Say "phase B" in messages.

## Where it stands

**The loop works.** Starting on the original roads, a player can find the jam, widen the exit, relink two lanes,
test, compare and see "Goal met", using only the mouse. `tests/integration/design.spec.ts` does this
with the real compiler and real SUMO.

| Still open | Who |
| --- | --- |
| Playtest with three people (section 5). An agent must not fill this in | A person |
| One teammate looks at scenarios 1 and 22 on screen, and asks someone to explain 7 | A person |
| The default **Curved** ramp was refused in all 30 places tried, because it runs under 5 m from another road. Straight works in some places | C, B |
| No single ramp that the editor draws today met the goal, in 6 tried. Widening plus two lane links does. The winning flyover is a prepared file | C, G |
| A build that takes too long is tested, but nobody checked that no NETCONVERT process is left running | B |
| Old compiled designs are never deleted from the cache folder | B, D |

Sections 1 and 4 are the original plan, kept for the record.

## 1. What to start with

| Phase | Start now? | Waits for | Already in the repo |
| --- | --- | --- | --- |
| A contracts | **Yes, first** | Nothing | `contracts.py` and `types.ts` have no design, bundle, alert or report types. `ExperimentDefinition` exists but nothing uses it. |
| G traffic test | **Yes** | B for real redesign numbers | Frozen schedule (`demand.py:146`), movements by portal. A lab script is in progress in `tools/experiments/exit14`. |
| H checks | **Yes** | B–G for integrated runs | This file. |
| D sessions | **Yes, most of it** | A for wire types, B for real bundles | One scene and network per session (`sessions.py:71`). Two-network support and trip accounting can use a hand-made second network. |
| E alerts | **Yes, rules** | D's live observations, G's numbers | Draft input types in `services/sim/app/observations.py`. Test with short made-up traces. |
| F interface | **Yes, plumbing** | A for types, C for selection, D and E for live data | `Compare.tsx`, `twin.ts`. Do scene-per-side, camera and keep-old-result first. |
| B compiler | Refactor now | A's design example | `tools/geo/build.py` rebuilds the baseline byte for byte in 0.4 s. It only knows the roads in `alignment.py`. |
| C editor | Gesture prototype now | A's design example, B for a real build | `Picker.tsx` picks lanes. There is no drawing code. |

**The main blocker is A, then B.** Ask A for three JSON examples first (unchanged design, one
ramp, one report). Full types can follow. Until B works, D and F use a hand-compiled
network plus scene.

### Claims in phase2.md

| Claim | Result |
| --- | --- |
| One fastest path per origin, destination and class | True. `engine.py:63-77` |
| Both compare engines load the same network | True. `sessions.py:71-73`, one `scene` and one `scenario.network` |
| One frozen schedule for both sides | True. `sessions.py:56`, with a hash in `SessionInfo` |
| Repo exposes queues, speeds, backlog, rolling metrics | True but thin. Backlog is one total for the map (`engine.py:349`). There is nothing per movement. History is 300 s (`engine.py:24`). |
| "Continue using TraCI" for speed limits and permissions | **Misleading.** No such command exists. `SET_SPEED` is playback speed. A lane closure places a stopped object (`engine.py:183`). |
| The Exit 14 builder can be generalized | True, with work. Roads are looked up in a fixed table (`build.py:85`, `:163`) and output goes to `data/roads`. |
| netcheck and netdiff are available | True, inside the installed `sumo/tools/net` package |

### Code facts the spec does not mention

Fix these early. Each can break the first joint run.

| # | Fact | Evidence | Who |
| --- | --- | --- | --- |
| 1 | **Any cut-off trip stops the run from starting.** The schedule check, the portal check and the engine each raise an error. Freeze trips against the original scene, then mark unreachable trips per design. | `demand.py:108`, `demand.py:166`, `engine.py:66-70` | D |
| 2 | **Skipping a cut-off trip changes the other drivers.** The vehicle variant comes from one shared random stream, and SUMO draws each speed factor in load order. Test: removing 1 of 40 cars changed the speed factor of 34 of the other 39. Derive both values from the seed and trip ID, and write them per vehicle. | `engine.py:40`, `engine.py:80` | D |
| 3 | **The baseline has slow queues, not stopped ones.** "Queued" means below 0.1 m/s. From 07:30, the largest lane queue in the prior 5 minutes was 4 cars at 08:12, with lanes crawling at 1–3 m/s. At 08:12, 170 cars were waiting at `hce_wb_in`. Detection needs a speed limit near walking pace, plus entrance backlog. | `engine.py:338` | E, G |
| 4 | **Starting a session throws the old one away first.** Scene, snapshot, selection and server session are gone before the new one succeeds. A failed Retest loses the previous result. | `simulation.ts:152`, `simulation.ts:169` | F |
| 5 | **A new scene resets the camera** in the main view. This also happens with an identical road, because each start fetches a new scene object and the cache is keyed by object. | `CameraRig.tsx:44-61`, `build.ts:12` (render) | F |
| 6 | **Both sides use one scene in the browser.** The baseline view draws the main scene and checks lane IDs against it. With two networks, every baseline frame is rejected. | `Compare.tsx:36`, `:48`, `twin.ts:84`, `control.ts:165` | F |
| 7 | **Capacity is tight.** 4 engines in total, so two compares fill the server. 8 starts per minute. Old sessions close in the background, so quick repeated Retests or a second open tab give 503 or 429. | `sessions.py:22`, `:179`, `:184`, `simulation.ts:71` | D |
| 8 | **A design may not fit in a request.** POST bodies over 8,192 bytes get 413. | `main.py:62` | D, with A |
| 9 | **The browser gives up after 15 s.** Build and session start should be separate requests. | `simulation.ts:47` | D, F |
| 10 | **Scenes load only at startup.** A new bundle has no way to be found or fetched. | `main.py:37`, `main.py:46` | D |
| 11 | **A lane missing from the scene kills the session.** Scene and network must come from the same build, internal junction lanes included. | `engine.py:320` | B |
| 12 | **Error reasons are hidden.** Startup failures all become "Simulation startup failed" and the UI says "Unable to start simulation". | `sessions.py:200`, `simulation.ts:169` | D, F |
| 13 | **Portals come from road names.** Any road ID ending in `_in` or `_out` becomes a portal. Splitting a portal road changes its ID. | `build.py:200` | B |
| 14 | **Delay and backlog need care.** Delay ignores time waiting at the entrance. Backlog is due minus admitted, so it would count unreachable trips as waiting. | `engine.py:300`, `engine.py:349` | D |
| 15 | **There is no test end.** Sessions run for one simulated day. A cutoff and final report are new work. | `sessions.py:92` | D, E |
| 16 | **Gridlock never clears by itself.** SUMO teleporting is off. Test drawn merges for cars that can never change lanes in time. | `engine.py:138` | B, G |

Two more notes for B. Compile from source files, as `build.py` does. Feeding the finished
`.net.xml` back into NETCONVERT reported a 52% grade on `hxt`, against a true maximum of about 8%.
Lane IDs can change after a split, so tests and alerts must not rely on IDs such as `s_e_0`.

## 2. The 24 scenarios

Kinds of check: **py** = pytest, **web** = Vitest, **e2e** = Playwright with real SUMO, **human** = a real person.
"Partly" means a current test proves part of it on the original road only.

| # | Scenario | Milestone | Demo? | Owner | Check | Pass when | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Draw a curved ramp, cars use it | 2 | **In** | C, B | e2e + quick look by a person | At least 10 vehicles are seen on the new road's lanes and at least 1 reaches its exit | **Partly.** A hand-placed ramp builds and runs in the browser (`design.spec.ts`). Vehicles on it were not counted, and a person still has to look. Curved ramps are refused |
| 2 | Attach mid-road, through traffic survives | 2 | **In** | B | py, e2e | Every movement that had a route still has one, per class. Through cars cross the split in the run | **Pass.** `test_compiler.py` (mid-road ramp), `test_advance.py` |
| 3 | Add a lane | 3 | **In**, if G's second design needs it | C, B | py | The lane exists after build, connects downstream or is shown as ending, and other roads are unchanged | **Pass.** `test_compiler.py`, `design.spec.ts` (widening with the mouse) |
| 4 | Reverse a road | 3 | Later | C, B | py, web | Broken movements are listed by name before the test runs | Not started |
| 5 | Delete a connection, keep the trips counted | 3 | Data only, no tool | B, D | py | Requested trip IDs are identical before and after. Lost trips are counted as unreachable | **Pass.** `test_bundles.py` (deleted exit keeps its trips) |
| 6 | Overpass makes no junction | 4 | Existing bridges only | B | py | Crossing roads at least 5 m apart share no node or connection after an edit | **Pass.** `test_compiler.py` (crossing makes no junction) |
| 7 | Reject low clearance with a clear reason | 4 | Reject only, no height tool | B, C | py + **human** | A road crossing under 5 m is refused, with the spot marked. A person can say why | **Pass for the refusal.** `test_compiler.py`, `design.spec.ts`. A person still has to explain it |
| 8 | Undo a split or delete fully | 2 | **In** | C, B | web, py | One undo gives a design equal to the one before, and it builds to the same hash | **Pass** for the draft. `editor.test.ts`. The build hash after undo is not checked |
| 9 | Draft survives a failed build | 2 | **In** | C, F | web, e2e | After failure: draft, undo history, last good design and last result are unchanged | **Pass.** `design.spec.ts`, `retest.test.ts` |
| 10 | Different roads, same demand | 3 | **In** | D | py | Two networks. Same schedule hash, and each shared trip ID has the same departure, class, variant and speed factor | **Pass.** `test_bundles.py`, and the lab stops if any driver differs |
| 11 | Save and reload a design | 4 | Later | C | web | Reloaded design equals the saved one and builds to the same hash | Not started |
| 12 | Old build result cannot replace a newer one | 2 | **In** | C, F | web | Answer 1 arrives after answer 2. The screen stays on 2 | **Pass.** `retest.test.ts`, `design.spec.ts` |
| 13 | Drawn lanes match the SUMO network | 1 | **In** | B | py | Every lane has the same ID, centerline, classes and next lanes in scene and network, for an edited design too | **Pass.** `test_compiler.py` |
| 14 | Report unexpected compiler changes | 1 | **In** | B | py | A fixture whose road or movement disappears is refused, naming that road | **Partly.** The builder reports its own errors. A fixture with a vanished road is not there |
| 15 | Ignore, pin, dismiss, resume the objective | 3 | **In** | F | web, e2e | After each action: camera, draft, clock and tools are unchanged | **Partly.** `review.test.tsx` covers pin, dismiss and resume. Camera and draft were not checked after each one |
| 16 | Two different designs pass one objective | 3 | **In** | G, E | py | Both reach the published exit and through counts. The original and the cut-off design miss | **Pass.** `widen-extension` and `i95-south-flyover` pass, the original and `close-northbound-ramp` miss. Same verdicts for seeds 42 to 51 |
| 17 | Short slowdown is quiet, long queue gives one alert | 3 | **In** | E | py | Slowdown shorter than the limit: 0 alerts. Longer: exactly 1, with start, peak and end kept after recovery | **Pass.** `test_detection.py` |
| 18 | Queue reaches another movement | 3 | Data and highlight if time allows | E | py | Alert names the upstream lane and first time. A road above or below is never included | **Pass** for the data. `test_detection.py` |
| 19 | Cut-off and waiting trips are separate | 3 | **In** | D, E | py | At every observation: due = unreachable + waiting + traveling + completed + removed, for the map and per movement | **Pass.** `test_accounting.py`, `test_detection.py` |
| 20 | Merge from a lane that ends | 3 | Later, unless a demo ramp uses one | B, G | py | All intended classes pass the merge and no car is stuck at the lane end for 5 minutes | Not checked |
| 21 | Fast-forward equals normal speed | 3 | **In** | D, E | py | Observations and alerts up to the target time are equal at 1× batches and at fastest batches, including earlier alerts | **Pass.** `test_advance.py` |
| 22 | Two road shapes at one time | 3 | **In** | D, F | e2e + quick look by a person | Both views show the same simulated time, each with its own lanes. An old alert stays on the old layout | **Pass for the clocks and lanes.** `retest.test.ts`, `design.spec.ts`. A person still has to look |
| 23 | Partial and final results | 3 | **In** | E, F | py, web | Before the cutoff the report says "in progress". At the cutoff counts stop changing. Recovered problems stay listed | **Pass.** `test_objective.py`, `review.test.tsx` |
| 24 | New player understands the result | 3 | **In** | H | **human** | See section 5. At least 2 of 3 players pass all three questions | **Open.** Needs three people |

**Needs a real person:** 24 fully, and the "can they explain it" part of 7. For 1 and 22,
one teammate looks at the screen. An agent must not mark these as passed.

## 3. Five extra exercises

Use the Exit 14 map, Monday December 14, 2026, 07:30, seed 42, until G publishes the
official test. Record design revision, time, what was shown, and pass or fail.

| Exercise | Result |
| --- | --- |
| 3.1 Build failure | **Pass**, using a ramp that runs too close to another road. The timeout half is only tested in the compiler |
| 3.2 Stale response | **Pass.** A newer draft, a late failure and an edit without a second test are all covered |
| 3.3 Disconnected destination | **Pass.** One card says "No way to I-78 East, Newark Bay Extension", and undo brings everyone back |
| 3.4 Moved queue | **Pass** with `squeezed-flyover`: "The jam on I-78 East → Newark Bay is gone. There is a new problem on your new road." Verdict: Worsened |
| 3.5 Alert on a demolished road | **Partly.** Removing the road under the jam runs to the same time without errors, and old alerts are matched by place, not lane ID. A person should look at the old marker |

### 3.1 Build failure

1. Test a working ramp. Note its result and revision.
2. Edit the ramp again. Then send a design that NETCONVERT refuses: the same design with a
   connection to lane 9 of a two-lane road. This exits with code 1 and names the bad connection.
   B should keep it as a fixture. Do not use a placement error, because the editor stops those earlier.
3. **Pass:** a message names the road. The draft, undo, last good design and last result are all
   still there. Undo, then Retest works without a page reload.
4. Repeat with a compiler that takes too long (a fake that sleeps past the limit). Same pass rule,
   and no SUMO or NETCONVERT process is left running.

### 3.2 Stale response

1. In a web test, submit revision 1 and hold its answer.
2. Change the draft and submit revision 2. Let 2 answer, then release 1.
3. **Pass:** road, results and session all belong to revision 2. Any session from 1 is closed.
4. Repeat with 1 failing late. No error from 1 appears.
5. Repeat with an edit but no second submit. Revision 1 may load, but it is marked **Previous design**.

### 3.3 Disconnected destination

1. Note the requested trips for every movement to `hce_eb_out`.
2. Delete both roads that lead into `hce_eb_out`: `n_e` and `th_merge`. Keep the portal. Retest.
3. **Pass:** the run starts. The destination stays on the map and is named in the problem list.
   Requested trips are the same as in step 1. All due trips to it are unreachable and none are
   waiting. Other movements still run. The objective shows as missed.
4. Reconnect or undo, then Retest. Unreachable returns to 0.

### 3.4 Moved queue

1. Use a G design that clears the original queue but creates one elsewhere. If none exists,
   make the exit ramp faster to enter and keep the merge after it at one lane.
2. Run both sides to the cutoff in Compare.
3. **Pass:** the original alert is cleared or absent on the new side. A separate alert appears
   at the new place with its own start time. The player can open both. The summary mentions the
   new problem and does not only report the improvement.

### 3.5 Previous alert on a demolished road

1. Run the original until an alert opens on the exit ramp. Note lane ID, place and time.
2. Demolish that ramp, draw another one, then Retest and choose "run to previous problem".
3. **Pass:** the clock reaches the same time. The old alert is drawn on the old layout only.
   The new side marks the former location or the affected travelers. No new lane is highlighted
   only because it has the same lane ID. Nothing crashes.

## 4. Path to the first joint milestone

One ramp edit → build → session → one alert → Retest. Skip the objective, compare view and
styling until this works.

- [ ] **A** (person 2): three JSON examples agreed and accepted in both languages. *Everything waits for this.*
- [ ] **G** (person 1): fix the start time, length and seed. Name one problem that shows up every run.
- [ ] **B** (person 2): `build(design)` returns network, scene, ID mapping and report in its own folder. Unchanged design gives the current baseline.
- [ ] **B** (person 2): one hand-written ramp design builds, splits the road and keeps through traffic.
- [ ] **D** (person 1): a session can run a given bundle, and cut-off trips no longer stop it (facts 1, 2, 10).
- [ ] **D** (person 1): observations every 5 simulated seconds, taken inside the step loop so playback speed does not matter.
- [ ] **E** (person 1): one alert from those observations, with place, start and state.
- [ ] **F** (person 1): old result and camera survive a new session (facts 4, 5). Show one alert and focus on it.
- [ ] **C** (person 2): one gesture makes the same ramp design as the hand-written file. One undo removes it.
- [ ] **D + F** (person 1): Retest sends the draft, shows progress and runs to the earlier time.
- [ ] **H** (person 1): run the full path twice from a clean start, plus exercises 3.1 and 3.2. Fill in section 6.

**Stop and test together here.** Then add in this order: compare with two networks, objective,
second design, lane count. Do not wait for C to test the rest: the hand-written ramp file covers
every other step.

## 5. Playtest script (one page)

Three people who have not seen the game. 10 minutes each. One host, one note taker.
Start on Exit 14 at the G test, with alerts on. Read only the lines in quotes.

1. "This is a real highway interchange in morning traffic. Say out loud what you are thinking."
   Wait one minute.
2. "Find a place where traffic has a problem. Where are those drivers trying to go?"
3. "Try to help them by changing the road." Give no hints for 2 minutes. After that, one hint
   at most, and write it down.
4. "Test your change."
5. When the result is ready, ask these three questions:
   - "Show me where your change helped."
   - "Did anyone end up worse off?"
   - "What would you change next?"
6. "Was anything confusing?"

If drawing fails twice, load the prepared ramp design, note it, and continue from step 4.

| Record | Player 1 | Player 2 | Player 3 |
| --- | --- | --- | --- |
| Design revision and computer | | | |
| Time to find the problem | | | |
| Named the drivers' destination? | | | |
| Time from first click to a connected road | | | |
| Hints given (exact words) | | | |
| Understood if the road connects or passes over? | | | |
| Pointed to where it helped? | | | |
| Named a tradeoff, if the numbers show one? | | | |
| Chose a next edit without help? | | | |
| Errors or dead ends | | | |
| Best quote | | | |

A player passes scenario 24 with yes on the last three yes/no rows. If the numbers show no
tradeoff, "nobody, as far as I can see" counts as yes. Record no names.

## 6. Timing

Measure on the computer used for the demo, plugged in, other apps closed. Take three runs and
write the middle value. "Retest" starts at the click and ends when the map shows the earlier
problem time on the new road.

| Step | Design | Run 1 | Run 2 | Run 3 | Middle | Proposed limit |
| --- | --- | --- | --- | --- | --- | --- |
| Build, wider road | widen-extension | 0.6 s | 1.1 s | 1.0 s | 1.0 s | 3 s |
| Build, one ramp | squeezed-flyover | 0.5 s | 2.1 s | 1.9 s | 1.9 s | 3 s |
| Same build again (cached) | widen-extension | 0.01 s | 0.01 s | 0.02 s | 0.01 s | 0.5 s |
| Session start, two engines | widen-extension | 0.4 s | 0.5 s | 0.6 s | 0.5 s | 4 s |
| First jam, from the start | original | 2.8 s | 2.4 s | 2.8 s | 2.8 s | none set |
| Test to the previous problem, one engine | squeezed-flyover | 2.4 s | 4.4 s | 4.0 s | 4.0 s | 20 s |
| Full test to the cutoff, one engine | widen-extension | 5.8 s | 6.4 s | 7.4 s | 6.4 s | none set |
| Full test to the cutoff, compare | widen-extension | 6.9 s | 11.6 s | 12.9 s | 11.6 s | 60 s |

Measured in Chrome on an Apple M3 with 8 GB, plugged in, with other apps open and the build cache emptied before
each run. Repeat on the demo computer. If the laptop sleeps during a test, the test waits until it wakes.

Limits are proposals for the team to accept or change.

Early reference on an Apple M3 with 8 GB, without browser or network: road build 0.4 s;
freezing a full day of trips 0.9 s; starting two engines 0.8 s; two engines from 07:30 to 08:12
in 14.2 s (about 177×). Player speed stops at 120×, which gives at least 21 s for the same stretch.
To go faster, fast-forward needs its own command that ignores the 120× clock. A shorter warm-up helps most.

## 7. Cut line for the demo

| In | Why |
| --- | --- |
| Draw and attach one ramp, delete, undo | This is the product |
| Build errors that keep the draft | A live demo will hit one |
| Persistent queue and entrance backlog alerts | The current rush hour already shows both kinds of delay |
| Cut-off trips counted | Without this the session does not even start |
| Compare with two different roads | Shows the effect at a glance |
| Retest and run to the earlier time | The loop we want to show |
| One objective, two prepared winning designs | Makes the result easy to judge |
| Add a lane, as a simple +1 | Likely the cheapest second design. Drop it if G finds two ramp designs |

| Out | Why |
| --- | --- |
| Height and bridge tool | Interpolate the height between the two ends and refuse bad crossings. **Move it in only if G finds that no useful ramp avoids a crossing.** Decide this before C builds the gesture |
| Reversing roads, widening anchors, lane width | Much identity work, little to see |
| Manual lane connection editor | Use SUMO's defaults, checked after build. B may set them in prepared designs |
| Vehicle permission and speed limit tools | Not needed for the two winning designs |
| Reshaping a finished road | Delete and redraw does the job |
| Save, load, sharing | One session is enough. Keep prepared designs as files |
| Spillback sentence, full problem-moved explanation | Two alerts on the map already show it. Add if time allows |
| Player-built roads on FDR Drive | One map is enough. Only check that FDR still runs |

If time runs short, cut in this order: add a lane, pinning the objective, compare view for new
designs. Never cut: draft kept after failure, trip counts that add up, the same drivers on both sides.
