# Interstate

**Cause a traffic jam on a real highway, and watch it spread.**

Interstate is a 3D traffic simulator that runs in your web browser. Pick a real road, flip a truck or close a lane, and see how one small problem grows into a long backup.

![An overturned car on FDR Drive, with stopped traffic shown in red](docs/images/traffic-jam.jpg)

## Pick a road

| New Jersey Turnpike, Exit 14 | FDR Drive, Lower Manhattan | Fifth Avenue, 49th to 51st Street |
| --- | --- | --- |
| ![Exit 14 beside Newark Airport](docs/images/exit14.jpg) | ![FDR Drive and the East River bridges](docs/images/fdr.jpg) | ![Fifth Avenue today beside the city's proposal](docs/images/fifth.jpg) |
| A tangle of ramps beside Newark Airport. | The East River highway and three famous bridges. | Today's street beside the city's proposed redesign, with people, bikes, buses and cars. |

## What you can do

- **Cause trouble.** Close a lane, overturn a vehicle, make a driver slam the brakes or drop a tree on the road.
- **See the jam.** X-Ray colors every lane by speed: green is moving, red is stopped.
- **Compare two worlds.** Run the same road side by side, one with your incident and one without.
- **See a street before and after.** On Fifth Avenue, the same people travel on today's street and on the city's proposal, at the same time. Anything you block is blocked on both.
- **Speed up time.** Watch an hour of traffic in one minute, or in 30 seconds.
- **See where the traffic estimates come from.** Open **Traffic Data** beside the clock for the hourly profile, published counts and sources retrieved with String.

## Try this first

1. Choose **FDR Drive** and press **Start simulation**.
2. Open **Go to road** and pick **FDR Drive North · at Brooklyn Bridge**.
3. Press **Overturned car**, then **X-Ray**.
4. Wait about ten seconds. The road behind the crash turns red.
5. Press **Clear all** and watch traffic recover.

Drag to move around and scroll to zoom. The left and right arrow keys turn the view. To ride along, click a car and choose **Vehicle POV**. Press Escape to leave. The sliders button under the compass changes keys and mouse speed. The house button at the top left takes you back to choose another road.

## Is it real?

| | |
| --- | --- |
| **Roads** | Based on real maps. Bridge and ramp heights are estimates. |
| **Traffic** | Estimated from published traffic counts, some of them several years old. It is not live and does not predict the future. |
| **Drivers** | Every vehicle has its own destination. It follows the car ahead, changes lanes and brakes by itself. Nothing is pre-recorded. |
| **Incidents** | Made up. They only happen when you cause them. |

The driving is calculated by [SUMO](https://eclipse.dev/sumo/), a free traffic simulator used by researchers. We built the 3D world, the controls and the traffic estimates around it.

## Run it on your computer

You need [Node.js](https://nodejs.org) 24 and [uv](https://docs.astral.sh/uv/). In the project folder, run:

```sh
npm ci
uv sync --locked
npm run dev:all
```

Then open http://localhost:5173.

## Learn more

- [Technical guide](docs/TECHNICAL.md): how it is built and tested
- [Fifth Avenue before and after](docs/fifth/RESULTS.md): what the comparison found and what it cannot tell you
- [Exit 14 traffic](data/traffic/calibration_report.md) and [FDR Drive traffic](data/traffic/fdr_lower_manhattan/calibration_report.md): where the numbers come from

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/).
