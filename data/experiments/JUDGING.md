# Exit 14 table objectives

Choose **NJ Turnpike**, then pick an **Objective**. **Morning rush** is the original objective. Both table objectives use a fixed Monday rush from 5:00 to 5:20 p.m. with seed 42. Start building opens the original roads each time. **Skip to first jam** looks for the problem on the roads named in the objective.

**The westbound split** begins with drivers waiting to enter from the Bay Extension. The original lanes put I-78 Express and I-95 South arrivals behind the same approach lane. Give each its own lane and preserve the exits toward I-95 North, I-78 Local and US 1&9. One tempting lane link makes 63 more Express drivers arrive and costs 163 southbound arrivals.

**A northbound shortcut** asks for a direct route onto the eastbound Bay Extension from the Turnpike's northbound All Vehicles roadway. Check that traffic from the Cars Only roadway and Newark still gets through. The morning widening design helps Newark in the afternoon and falls short on All Vehicles arrivals.

| Objective | Arrival counts in tracker order | Original | Passing design |
| --- | --- | --- | --- |
| Westbound split | Express / I-95 South / other westbound destinations | 199 / 254 / 180 | 281 / 340 / 181 |
| Northbound shortcut | All Vehicles / Cars Only / Newark | 172 / 133 / 499 | 179 / 133 / 581 |

## Rehearse the edits

**Westbound split.** Widen *I-78 West · Newark Bay Extension* from two lanes to three on the left. Test the design once to expose the new lane markers, then edit the design. On the approach, remove the link from the middle lane to the left lane of *I-78 West → Exit 14*. Link the new left lane to that same receiving lane. At the next fork, remove the link from the right lane of *I-78 West → Exit 14* to the right lane of the Express branch. That leaves the right lane feeding the southbound ramp. [Reference design](exit14-westbound/design.json)

**Northbound shortcut.** Draw a curved ramp with **Own merge lane** on. Start on the right lane of *Exit 14 · All Vehicles* near 150 m and join the right lane of *I-78 East · Newark Bay Extension* near 560 m. The scene coordinates are approximately `(-265.6, -593.8)` and `(757.7, -372.4)`. Add a link from the right lane at the end of *I-78 East → Newark Bay* to the right lane at the start of the extension. [Reference design](exit14/designs/northbound-bypass.json)

After the edits, test the design and choose **Compare with original** to score both roads at 5:20. The background trips and seed stay fixed. The arrival counts come from a model using [estimated demand](../traffic/calibration_report.md). Both layouts assume added lanes can be accommodated at the edge of the modeled network. Road data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).

### Westbound plaza follow-up for Northbound shortcut

Add this link after building the shortcut and its Newark approach link. It gives Express-bound drivers another way out of the westbound plaza.

1. Open **Edit this design** and choose **Go to road → Exit 14 · Westbound plaza**.
2. Choose **Lane links → Add**. Click the end marker on the **second lane from the right** of *Exit 14 · Westbound plaza*.
3. Click the start marker on the **rightmost lane** of *I-78 West · Express link*.
4. Retest and check the result at **5:20 PM**.

In the seed 42 test, the reference shortcut had a persistent plaza queue that peaked at 39 vehicles. With this link, no persistent plaza queue was detected and 21 more drivers arrived across the map. The objective still passed with 179 All Vehicles, 135 Cars Only, and 583 Newark arrivals.
