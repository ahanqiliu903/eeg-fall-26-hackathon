"""Small controlled streets with a known right answer, run in both layouts."""

import json
from pathlib import Path
import sys
from xml.etree import ElementTree as ET

import pytest
import traci

from . import demo_trips, signals, trips as trip_file
from .export import PAIR, compare, outcomes, refuse_gridlock
from .features import features
from .network import OUT, stop_line
from .simulate import Places, ledger, simulate
from .street import CROSS, LAYOUTS, PILOT, to_street

both = pytest.mark.parametrize("layout", PAIR)


def trip(key, mode, depart, a, b, **more):
    return dict(id=key, mode=mode, departSec=depart, fromPortalId=a, toPortalId=b, **more)


def bus(key, route, depart, stops=()):
    return trip(key, "bus", depart, "fifth_n", "fifth_s",
                bus=dict(route=route, tripId=key, scheduledSec=depart, stops=[dict(stopId=s, dwellSec=d) for s, d in stops]))


def general(layout):
    return [i for i, s in enumerate(s for s in LAYOUTS[layout] if s.kind in ("bus", "general")) if s.kind == "general"]


def passes(run, key, u):
    """First second at which a southbound traveler is beyond `u`."""
    return next(s for s, (x, y, _) in sorted(run["watch"].frames[key].items()) if to_street(x, y)[0] > u)


def clean(run):
    assert run["exceptions"] == dict(teleports=0, collisions=0, emergencyStops=0)


@both
def test_sumo_shows_the_signals_the_replay_shows(layout):
    net = ET.parse(OUT / f"{layout}.net.xml")
    traci.start([str(Path(sys.executable).parent / "sumo"), "-n", str(OUT / f"{layout}.net.xml"),
                 "-a", str(OUT / f"{layout}.signals.add.xml"), "--no-step-log", "--end", "400"], label=layout)
    link = traci.getConnection(layout)
    try:
        plans = {n: (signals.program(net, n), signals.offset(n)) for n in CROSS}
        for _ in range(2 * signals.CYCLE + 5):
            now = link.simulation.getTime()  # the position file labels a step by its start, TraCI by its end
            link.simulationStep()
            for name, (states, start) in plans.items():
                assert link.trafficlight.getRedYellowGreenState(name) == states[int(now - start) % signals.CYCLE], (name, now)
    finally:
        link.close()


@both
def test_an_ordinary_red_stops_cars_but_is_not_a_blocked_green(layout):
    cars = [trip(f"car.{i}", "car", 30 * i, "51_e", "fifth_s") for i in range(6)]
    cars += [trip(f"south.{i}", "car", 17 * i + 5, "fifth_n", "fifth_s") for i in range(10)]
    run = simulate(layout, cars, 1, 900, film=(0, 900))
    clean(run)
    assert all(run["info"][c["id"]]["arrive"] > 0 for c in cars)
    assert any(sum(run["watch"].stopped[c["id"]].values()) > 5 for c in cars)
    assert run["watch"].blocked == []
    through = next(i for i, l in enumerate(run["watch"].links["50"]) if l[:2] == ("A51", "A50") and l[3] == "vehicle")
    for c in cars:
        crossed = passes(run, c["id"], stop_line("50", -1) + 1)
        assert run["watch"].aspect("50", through, crossed - 1) != "r", c["id"]


@both
def test_a_full_block_wastes_green_upstream(layout):
    lanes = general(layout)
    parked = [trip(f"stall.{i}", "car", 2 * i, "fifth_n", "fifth_s") for i in range(len(lanes))]
    curb = [dict(tripId=f"stall.{i}", edge="A50", u=CROSS["50"] + 40, lane=lane, durationSec=400) for i, lane in enumerate(lanes)]
    queue = [trip(f"car.{i:02}", "car", 10 + 2 * i, "fifth_n", "fifth_s") for i in range(45)]
    run = simulate(layout, parked + queue, 1, 2000, curb=curb)
    clean(run)
    blocked = run["watch"].blocked
    assert len(blocked) > 10
    assert any(lane.startswith("A51_") and target.startswith("A50_") for _, lane, target in blocked)
    assert all(run["info"][t["id"]]["arrive"] > 0 for t in parked + queue)  # clears once the stall ends


@both
def test_a_through_bus_passes_a_bus_at_its_stop(layout):
    trips = [bus("stops", "M1", 0, [("450123", 80)]), bus("passes", "X27", 8)]
    run = simulate(layout, trips, 1, 900)
    clean(run)
    assert [h["id"] for h in run["halts"]] == ["stops"]
    halt = run["halts"][0]
    stop = next(s for s in json.loads((OUT / "features.json").read_text())["stops"] if s["id"] == "450123")
    places = Places(layout)
    assert halt["lane"] == f"{stop['edge']}_{stop['lane']}"
    assert abs(halt["pos"] - places.along(stop["edge"], stop["frontU"])) < 2
    assert halt["ended"] - halt["started"] >= 80
    assert run["info"]["passes"]["arrive"] < run["info"]["stops"]["arrive"]


@both
def test_a_stopped_bus_beside_an_open_lane_is_not_a_blocked_green(layout):
    trips = [bus(f"b{i}", "BxM11", 3 * i, [("450122", 120)]) for i in range(4)] + [bus("through", "X27", 14)]
    run = simulate(layout, trips, 1, 1500)
    clean(run)
    assert len(run["halts"]) == 4
    assert run["watch"].blocked == []


@both
def test_walkers_wait_for_the_walk_signal_and_finish_crossing(layout):
    walkers = [trip(f"walk.{i}", "walk", 11 * i, "walk_50_ws", "walk_50_en") for i in range(16)]
    run = simulate(layout, walkers, 1, 900)
    watch, waits = run["watch"], []
    for w in walkers:
        assert run["info"][w["id"]]["arrive"] > 0
        over = [c for c in watch.walks[w["id"]] if c[0] in ("50.cross.north", "50.cross.south")]
        assert len(over) == 1
        crossing, _, stepped, finished, stood = over[0]
        head = next(i for i, l in enumerate(watch.links["50"])
                    if l[3] == "walk" and signals.crossing_id(watch.places.net, "50", l[1]) == crossing)
        assert "G" in (watch.aspect("50", head, stepped), watch.aspect("50", head, stepped - 1))
        assert finished > stepped
        waits.append(stood)
    assert max(waits) > 5 and min(waits) < 5


@both
def test_opposing_walkers_do_not_lock_together_at_corners(layout):
    ends = [("walk_fifth_nw", "walk_fifth_sw"), ("walk_fifth_ne", "walk_fifth_se"), ("walk_50_wn", "walk_50_en")]
    ends += [pair[::-1] for pair in ends]
    walkers = [trip(f"walk.{i:04}", "walk", 0.7 * i, *ends[i % 6]) for i in range(1700)]
    for seed in (5, 6, 7, 42):  # all but the last locked up with other walking settings
        run = simulate(layout, walkers, seed, 2400)
        assert all(run["info"][w["id"]]["arrive"] > 0 for w in walkers), seed
        assert run["stderr"].count("jammed") < 20, seed


@both
def test_cyclists_cross_50th_on_green_beside_turning_cars(layout):
    bikes = [trip(f"bike.{i}", "bike", 9 * i, "fifth_n", "fifth_s") for i in range(12)]
    cars = [trip(f"turn.{i}", "car", 9 * i + 4, "fifth_n", "50_e") for i in range(12)]
    run = simulate(layout, bikes + cars, 1, 900, film=(0, 900))
    clean(run)
    assert all(run["info"][t["id"]]["arrive"] > 0 for t in bikes + cars)
    watch, lane = run["watch"], ("B51", "B50") if layout == "proposal" else ("A51", "A50")
    head = next(i for i, l in enumerate(watch.links["50"]) if l[:2] == lane)
    for b in bikes:
        assert watch.aspect("50", head, passes(run, b["id"], stop_line("50", -1) + 1) - 1) != "r"


@both
def test_every_stop_is_served_where_it_is_drawn(layout):
    stops = {s["id"]: s for s in features()["stops"]}
    ends = {"S49o": ("49_e", "49_w"), "S50o": ("50_w", "50_e")}
    trips = [trip(key, "bus", 40 * i, *ends.get(s["edge"], ("fifth_n", "fifth_s")),
                  bus=dict(route=s["routes"][0], tripId=key, scheduledSec=0, stops=[dict(stopId=key, dwellSec=20)]))
             for i, (key, s) in enumerate(stops.items())]
    assert trip_file.check(dict(format=1, basis="illustrative", trips=trips)) == []
    run = simulate(layout, trips, 1, 900, film=(0, 900))
    clean(run)
    assert {h["id"]: h["lane"] for h in run["halts"]} == {k: f"{s['edge']}_{s['lane']}" for k, s in stops.items()}
    for halt in run["halts"]:
        x, y, _ = run["watch"].frames[halt["id"]][int(halt["started"]) + 5]
        u, v = to_street(x, y)
        stop = stops[halt["id"]]
        assert abs(v - stop["frontV"] if "frontV" in stop else u - stop["frontU"]) < 2.5, halt
        assert halt["ended"] - halt["started"] >= 20


def test_turning_cars_yield_to_the_raised_bike_lane():
    net = ET.parse(OUT / "proposal.net.xml")
    links = signals.links(net, "50")
    requests = {int(r.get("index")): r.get("response") for r in next(j for j in net.iter("junction") if j.get("id") == "50").findall("request")}
    turn = next(i for i, l in enumerate(links) if l[:2] == ("A51", "S50o"))
    bike = next(i for i, l in enumerate(links) if l[:2] == ("B51", "B50"))
    assert requests[turn][::-1][bike] == "1"
    assert requests[bike][::-1][turn] == "0"


def test_wider_sidewalk_alone_saves_no_time():
    trips = [trip(f"walk.{i}", "walk", 7 * i, "walk_fifth_nw", "walk_50_en") for i in range(30)]
    run = simulate("existing", trips, 1, 1200)
    rows = {r["id"]: r for r in compare({l: run for l in PAIR}, trips, (0, 210), 1200)}
    assert rows["walk.clear_width"]["difference"] == 6.8
    for key in ("walk.trip_time", "walk.crossing_wait"):
        assert rows[key]["matched"] > 0 and rows[key]["difference"] == 0
    assert rows["bike.trip_time"]["difference"] is None  # nobody to compare is not the same as no change


def test_the_reported_change_is_the_average_change_per_traveler():
    trips = demo_trips.trips(400)
    runs = {l: simulate(l, trips, 7, 1300) for l in PAIR}
    a, b = (outcomes(runs[l], trips, (0, 400)) for l in PAIR)
    for row in compare(runs, trips, (0, 400), 1300):
        key = row["id"].removesuffix(".mean")
        if row["statistic"] == "mean" and key in a:
            shared = a[key].keys() & b[key].keys()
            change = sum(b[key][k] - a[key][k] for k in shared) / len(shared)
            assert row["matched"] == len(shared) and abs(row["difference"] - change) < 0.051


@both
def test_every_trip_is_accounted_for_even_when_cut_short(layout):
    trips = demo_trips.trips(300)
    run = simulate(layout, trips, 7, 200)
    groups = ledger(run, trips)
    assert sum(g["requested"] for g in groups) == len(trips)
    for g in groups:
        assert g["requested"] == sum(g[k] for k in ("arrived", "active", "waitingToEnter", "unroutable", "removed")), g
    assert sum(g["active"] for g in groups) > 0 and sum(g["waitingToEnter"] for g in groups) > 0


def test_the_same_seed_gives_the_same_run():
    trips = demo_trips.trips(200)
    a, b = (outcomes(simulate("proposal", trips, 7, 700), trips, (0, 200)) for _ in range(2))
    assert a == b


def test_a_run_with_locked_walkers_is_not_published():
    stuck = "Warning: Person 'walk.1' is jammed on edge ':50_w3', time=5.00.\n"
    refuse_gridlock(dict(layout="existing", stderr=stuck * 20))
    with pytest.raises(RuntimeError, match="locked together"):
        refuse_gridlock(dict(layout="existing", stderr=stuck * 500))


def test_bad_trips_are_refused():
    good = dict(format=1, basis="illustrative", trips=demo_trips.trips(300))
    assert trip_file.check(good) == []
    for wrong in (trip("x", "car", 1, "fifth_s", "fifth_n"), trip("x", "car", 1, "51_w", "51_e"), trip("x", "walk", 1, "walk_50_ws", "nowhere"),
                  trip("x", "bus", 1, "fifth_n", "fifth_s"), trip("x", "car", -1, "fifth_n", "fifth_s"),
                  bus("x", "X27", 1, [("450123", 20)])):
        assert trip_file.check({**good, "trips": [wrong]}), wrong
    twice = trip("x", "car", 1, "fifth_n", "fifth_s")
    assert trip_file.check({**good, "trips": [twice, twice]})
    assert trip_file.digest([twice]) != trip_file.digest([{**twice, "departSec": 2}])
