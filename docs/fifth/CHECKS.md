# Fifth Avenue 49th-51st pilot checks

Registered by Agent 2 on 2026-12-13 before receiving or viewing pilot results.
Evaluate the 49th-51st pilot only. Record observed check outcomes in HANDOFF.md.

## Fixed example and reported cohorts

- Open at Fifth Avenue and 50th Street. Use the verified marked crossing in the
  feature register. If there are multiple crossings across Fifth at 50th, use
  the north leg. If that crossing is unverified or unavailable in either
  layout, report a failed opening-view check.
- Open at 5:05:00 p.m. New York time, five minutes into the 5–6 p.m. measurement
  hour. Keep this same clock and camera on the layout switch. The selection is
  fixed before inspecting any outcome or recorded frame.
- For event review only, select the earliest requested pedestrian explicitly
  assigned to the chosen crossing with departure at or after 5:05 p.m. and
  before 6 p.m. Break ties by ascending stable trip ID. Use the same ID in
  both layouts. If the request is missing, never reaches the crossing, or has
  no lifecycle record, report that failure with its state. The browser pilot
  uses the fixed intersection view.
- Report median simulated wait in seconds for pedestrian requests assigned to
  the selected crossing and completing that crossing in both layouts by cutoff.
  Measure wait from joining the crossing approach while unable to proceed to
  entering the crossing, summing stationary waits attributable to that crossing.
  A traveler who crosses without waiting contributes zero.
- Report median simulated trip time in seconds for southbound through bicycle
  requests that arrive in both layouts by cutoff. Use arrival minus actual
  insertion for the in-network measure and count waiting-to-enter separately.
  Include only requests with desired departures in the 5–6 p.m. hour in both
  cohorts. Display matching sample sizes and disclose the number excluded and
  cutoff. Our one paired seed provides one simulated comparison.

## Independent observations

No held-out observation with matching mode, endpoints and time window was
available when registering these checks. Site 65's 4–7 p.m. sidewalk screenline
count and the daily 51st Street bicycle count are demand inputs. A scheduled
bus service record provides expected service. It does not supply measured
trip time or dwell. No empirical tolerance can be assigned to crossing wait,
bike travel time, bus dwell, or queue length. Present operating outcomes as
illustrative simulated results and retain that wording even when the demand
estimate is source-backed.

## Tolerances and controls

| Check | Expected evidence and tolerance |
| --- | --- |
| Input identity | Exactly the same request hash, seed, origin, measurement window and cutoff. A mismatched pair is rejected before display. |
| Camera and clock | Same camera transform and displayed clock through a paused switch, with zero tolerance. Selected replay frame is the most recent at or before the shared cursor. |
| Actors and signals | IDs and phases agree exactly at sampled frame times. Decoded positions differ from the export by at most its stated coordinate precision. All four modes are evidenced in each run. |
| Trip accounting | Zero unexplained requests or duplicate IDs by mode. At cutoff, reconcile arrived, active, awaiting admission, unreachable and exceptional trips, with exclusive counts. Report teleports and removals separately. Check 6 p.m. backlog separately from cutoff. |
| Verified behaviors | Logs show the selected pedestrian waiting for and completing the crossing, a bike negotiating an intersection, a car completing a permitted turn, a scheduled bus serving the correct stop and registering nonzero dwell, and a through bus bypassing it. Use a separate controlled bus fixture if the pilot lacks a verified served stop. |
| Width-only control | At identical length and occupancy, clear width changes from 15 to 21.8 ft per side. Density changes in the ratio 15/21.8. With identical times (within a simulation step), the report must show added space and no measured time saved. |
| Ordinary red control | A queue waits solely for red. Exactly zero blocked-green seconds. For a controlled obstruction with demand and green, count only simulation intervals when downstream prevents entry, within one simulation step of total. A dwelling bus alongside usable open capacity must not itself count as a blocked green. |
| Null and empty cohorts | Values within one simulation step are shown as little or no change, with the cohort size and window visible. Exactly equal times show zero difference. An empty cohort displays an unavailable result and sample size zero. |
| Boundary conditions | Replay manifest records open-exit and intermittent blockage cases under equal external conditions across layouts. Flag simulated queues reaching the edge of the modeled network. |
| Uncoached browser check | In 45 seconds from the pilot entry, an unfamiliar person switches layouts and explains what space changed, who saw a difference or little difference, and that the outcome was simulated. Record answers and friction before expanding the corridor. |

Withhold any directional time claim if its sensitivity run reverses the sign or
the shift is within one simulation step. Before claiming the operating benefit
is robust, vary signal timing and at least the major local assumption for the
reported mode. Record each tested alternative and magnitude.
