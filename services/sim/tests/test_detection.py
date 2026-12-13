"""Short hand-written traces on a small map.

    west --- a ---:j--- b --- exit      a: lane 0 can only exit, lane 1 can do both
                    \\-- c --- through
    over --------- bridge --- far       crosses b at the same x and y, 8 m up
"""
import pytest

from app.contracts import Lane, Portal, RoadScene, RoadSegment
from app.detection import Detector, History, Thresholds, compare
from app.observations import LaneReading, MovementCount, Observation

BUNDLE = "a" * 64
EXIT, THROUGH, OVER = ("west", "exit"), ("west", "through"), ("over", "far")


def road(name, points, following, lanes=1, classes=("passenger", "truck")):
    """`following` lists the next lanes of each lane."""
    length = sum(((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) ** .5 for a, b in zip(points, points[1:]))
    return [Lane(id=f"{name}_{i}", segmentId=name, centerline=[list(map(float, p)) for p in points], widthM=3.5,
                 lengthM=length, speedLimitMps=20., allowedClasses=list(classes), nextLaneIds=list(following[i]),
                 surface="asphalt", bridge=False) for i in range(lanes)]


def scene(prefix="", exit_x=0., cut=(), exit_classes=("passenger", "truck")):
    def n(*names):
        return [prefix + x if x[0] != ":" else x for x in names]

    roads = {
        "a": road(prefix + "a", [(-600, 0, 0), (-300, 0, 0)], [n("m_0"), n("m_1")], 2),
        "m": road(prefix + "m", [(-300, 0, 0), (-20, 0, 0)], [n(":j_0"), n(":j_0", ":k_0")], 2),
        ":j": road(":j", [(-20, 0, 0), (0, 0, 0)], [n("b_0")]),
        ":k": road(":k", [(-20, 0, 0), (0, 10, 0)], [n("c_0")]),
        "b": road(prefix + "b", [(0, 0, 0), (300 + exit_x, 0, 0)], [[]], classes=exit_classes),
        "c": road(prefix + "c", [(0, 10, 0), (300, 200, 0)], [[]]),
        "o": road(prefix + "o", [(150, -300, 8), (150, 0, 8)], [n("p_0")]),
        "p": road(prefix + "p", [(150, 0, 8), (150, 300, 8)], [[]]),
    }
    names = {"a": "I-1 East", "m": "I-1 East · Split", "b": "I-1 East → Harbor", "c": "I-1 East · Through",
             "o": "Bridge Street", "p": "Bridge Street · North", ":j": "Generated junction", ":k": "Generated junction"}
    portals = {"west": ("entry", "a"), "over": ("entry", "o"), "exit": ("exit", "b"),
               "through": ("exit", "c"), "far": ("exit", "p")}
    return RoadScene(
        version="v", originLatLon=[40., -74.], metersPerUnit=1, scenery=[],
        roadSegments=[RoadSegment(id=ls[0].segmentId, name=names[k], laneIds=[x.id for x in ls]) for k, ls in roads.items()],
        lanes=[x for ls in roads.values() for x in ls],
        portals=[Portal(id=k, kind=kind, laneIds=[x.id for x in roads[r]]) for k, (kind, r) in portals.items()
                 if k not in cut])


def count(requested=100, due=0, unreachable=0):
    return MovementCount(requested, due, due - unreachable, unreachable, 0, due - unreachable, 0)


MOVEMENTS = {(*pair, "passenger"): count() for pair in (EXIT, THROUGH, OVER)}


def at(sec, slow=None, waiting=None, movements=MOVEMENTS):
    """`slow` maps lanes to slow vehicles, with the line starting 50 m into the lane."""
    lanes = {k: LaneReading(vehicles=n, halting=0, mean_speed=1.5, tail_m=50. if n else None, slow=n)
             for k, n in (slow or {}).items()}
    return Observation(sec, lanes, waiting or {}, movements)


def run(detector, *phases):
    """Each phase is (until, slow lanes[, waiting])."""
    sec = 0 if detector.sim_sec is None else detector.sim_sec + 5
    for until, *state in phases:
        while sec <= until:
            detector.observe(at(sec, *state))
            sec += 5
    return detector.history().problems


def test_brief_stop_stays_quiet():
    assert run(Detector(scene()), (60, {}), (150, {"b_0": 30}), (900, {})) == ()


def test_player_built_road_is_not_called_by_its_id():
    drawn = scene()
    drawn.roadSegments[4].name = drawn.roadSegments[4].id
    (alert,) = run(Detector(drawn), (600, {"b_0": 30}))
    assert "on your new road" in alert.title


def test_sustained_queue_gives_one_alert():
    detector = Detector(scene())
    jam = {"b_0": 25}
    # Moving up for a moment neither delays nor repeats the alert.
    found = run(detector, (55, {}), (150, jam), (165, {}), (400, jam), (460, {}), (600, jam))
    assert [(p.kind, p.state, p.onset_sec) for p in found] == [("queue", "open", 60)]
    assert 180 <= found[0].opened_sec <= 220
    assert found[0].title == "Cars backed up on I-1 East toward Harbor"
    assert found[0].head == [300, 0, 0] and found[0].tail == [50, 0, 0] and found[0].length_m == 250
    assert found[0].detail == ("Traffic has been slow or stopped here for 9 minutes. "
                               "The line has about 25 vehicles and is holding steady.")

    closed, = run(detector, (715, {}))
    assert closed.state == "open"
    closed, = run(detector, (1500, {}))
    assert (closed.state, closed.cleared_sec, closed.duration_sec, closed.peak) == ("cleared", 600, 540, 25)
    assert closed.id == found[0].id and closed.lane_ids == ("b_0",)
    later = run(detector, (1800, jam))
    assert [p.state for p in later] == ["cleared", "open"] and later[0].id != later[1].id


def test_queue_keeps_one_identity_as_it_grows_and_shrinks():
    detector = Detector(scene())
    near, whole = {"b_0": 20}, {"b_0": 25, ":j_0": 2, "m_0": 20, "a_0": 20}
    first, = run(detector, (300, near))
    grown, = run(detector, (400, {**near, ":j_0": 2, "m_0": 15}), (500, whole))
    assert grown.id == first.id and grown.trend == "growing"
    assert grown.lane_ids == ("b_0", ":j_0", "m_0", "a_0")  # from the head back
    assert grown.tail == [-550, 0, 0] and grown.length_m == 850
    shrunk, = run(detector, (600, near))
    assert shrunk.id == first.id and shrunk.trend == "shrinking" and shrunk.peak == 67


def test_queue_starting_inside_a_junction_takes_the_road_before_it():
    found, = run(Detector(scene()), (300, {":j_0": 12}))
    assert found.title == "Cars backed up on I-1 East, Split"


def test_joining_queues_become_one():
    detector = Detector(scene())
    run(detector, (200, {"b_0": 20}), (500, {"b_0": 20, "a_0": 20}))
    found = run(detector, (1000, {"b_0": 20, "a_0": 20, "m_0": 20, ":j_0": 1}))
    old, young, spill = found
    assert (spill.kind, spill.segment_id, spill.parent_id) == ("spillback", "a", old.id)
    assert (old.state, old.segment_id, old.count) == ("open", "b", 61)
    assert (young.state, young.merged_into) == ("merged", old.id)
    wire = {a.id: a for a in detector.alerts(BUNDLE)}
    assert wire[young.id].detail.endswith("It then joined another line of cars.")
    assert wire[young.id].state == "cleared" and wire[old.id].state == "active"


def test_spillback_needs_a_lane_the_other_movement_uses():
    detector = Detector(scene())
    queue = {"b_0": 20, ":j_0": 2, "m_0": 20}  # m_0 only leads to the exit
    assert [p.kind for p in run(detector, (400, queue))] == ["queue"]
    parent, spill = run(detector, (800, {**queue, "m_1": 15, "a_1": 15}))
    assert (spill.kind, spill.segment_id, spill.onset_sec) == ("spillback", "m", 405)
    assert spill.movements == (THROUGH,) and spill.parent_id == parent.id
    assert spill.head == [-20, 0, 0]
    found = run(detector, (1200, {}))
    assert [p.state for p in found] == ["cleared", "cleared"]


def test_crossing_on_another_level_is_a_separate_matter():
    detector = Detector(scene())
    found = run(detector, (400, {"b_0": 20, "o_0": 20, "p_0": 4}))
    assert [p.kind for p in found] == ["queue", "queue"]
    assert {p.lane_ids for p in found} == {("b_0",), ("p_0", "o_0")}


def test_entrance_backlog():
    detector = Detector(scene())
    assert run(detector, (100, {}, {"west": 30}), (300, {})) == ()
    found, = run(detector, (700, {}, {"west": 42}), (710, {}, {"west": 2}))
    assert (found.kind, found.state, found.peak, found.onset_sec) == ("entrance_backlog", "open", 42, 305)
    assert found.title == "Drivers waiting to enter at I-1 East"
    found, = run(detector, (1000, {}, {"west": 2}))
    assert found.state == "cleared" and found.cleared_sec == 700


def test_cut_off_destination_is_known_at_time_zero():
    key = (*EXIT, "passenger")
    detector = Detector(scene(cut=["exit"]), base=scene())
    detector.observe(at(0))
    found, = detector.history().problems
    assert found.title == "No route from I-1 East to I-1 East toward Harbor"
    assert found.head == [300, 0, 0] and (found.count, found.requested) == (0, 100)
    detector.observe(at(5, movements={**MOVEMENTS, key: count(due=7, unreachable=7)}))
    alert, = detector.alerts(BUNDLE)
    assert (alert.kind, alert.peak, alert.portalId, alert.laneIds) == ("unreachable", 7, "exit", [])
    assert alert.state == "active" and alert.vehicleClass is None
    assert detector.unreachable == {key}


def test_only_some_classes_cut_off():
    movements = {(*EXIT, "passenger"): count(), (*EXIT, "truck"): count(20, 3, 3)}
    detector = Detector(scene(exit_classes=["passenger"]))
    detector.observe(at(0, movements=movements))
    alert, = detector.alerts(BUNDLE)
    assert (alert.vehicleClass, alert.peak) == ("truck", 3)
    assert alert.detail == ("The roads give trucks no legal way to make this trip. "
                            "3 trips due so far, 20 over the whole test.")


def test_wire_alerts_and_repeated_observations():
    detector = Detector(scene())
    run(detector, (400, {"b_0": 20}), (600, {}))
    before = detector.alerts(BUNDLE)
    detector.observe(at(300, {"a_0": 50}))  # A replayed tick changes nothing.
    assert detector.alerts(BUNDLE) == before
    alert, = before
    assert alert.movement.model_dump() == {"origin": "west", "destination": "exit"}
    assert alert.clearedSec == alert.onsetSec + alert.durationSec == 400


def test_wire_text_follows_the_alert():
    detector = Detector(scene())
    run(detector, (800, {"b_0": 20, ":j_0": 1, "m_0": 10, "m_1": 10}, {"over": 15}))
    active = {a.kind: a for a in detector.alerts(BUNDLE)}
    queue, spill, door = active["queue"], active["spillback"], active["entrance_backlog"]
    assert (queue.title, queue.count, queue.trend) == ("Cars backed up on I-1 East toward Harbor", 41, "steady")
    assert queue.tail == [-250, 0, 0] and queue.location == [250, 0, 0]  # 20 cars from 50 m in
    assert (door.count, door.trend, door.tail) == (15, "steady", None)
    assert spill.trend is None and spill.count == 20
    assert all("has been" in a.detail or "cannot" in a.detail for a in active.values())

    run(detector, (1200, {}))
    cleared = detector.alerts(BUNDLE)
    assert len(cleared) == 3
    for alert in cleared:
        assert (alert.state, alert.count, alert.trend) == ("cleared", 0, None)
        assert alert.detail.endswith("It then cleared.") and "has been" not in alert.detail
    assert detector.alerts(BUNDLE) == cleared
    assert {a.bundleId for a in detector.alerts("b" * 64)} == {"b" * 64}


def test_wire_lists_and_text_are_bounded():
    many = scene()
    many.portals += [Portal(id=f"in{i}", kind="entry", laneIds=["a_0"]) for i in range(20)]
    next(s for s in many.roadSegments if s.id == "b").name = "R" * 128
    detector = Detector(many)
    movements = {(f"in{i}", "exit", "passenger"): count(i + 1) for i in range(20)}
    for sec in range(0, 300, 5):
        detector.observe(at(sec, {"b_0": 20}, movements=movements))
    alert, = detector.alerts(BUNDLE)
    assert [m.origin for m in alert.movements] == [f"in{i}" for i in range(19, 7, -1)]
    assert alert.movement == alert.movements[0]
    assert len(alert.title) == 128 and alert.title.endswith("...")


def test_history_is_bounded():
    detector = Detector(scene(), Thresholds(max_history=3))
    for i in range(6):
        run(detector, (i * 600 + 200, {"b_0": 20}), (i * 600 + 595, {}))
    history = detector.history()
    assert len(history.problems) == 3 and history.dropped == 3


@pytest.mark.parametrize("phases, expected", [
    ([(600, {"new_b_0": 20})], "active"),
    ([(300, {"new_b_0": 20}), (600, {})], "cleared"),
    ([(600, {})], "absent"),
    ([(600, {"new_a_0": 20})], "moved"),
    ([(600, {"new_o_0": 20})], "absent"),  # other travelers
])
def test_compare_matches_by_place_and_travelers(phases, expected):
    before, after = Detector(scene()), Detector(scene("new_", exit_x=30))  # no lane id in common
    run(before, (600, {"b_0": 20}))
    run(after, *phases)
    result = compare(before.history(), after.history())
    match, = result.matches
    assert match.status == expected
    assert (match.other_id is None) == (expected == "absent")
    assert bool(result.new) == any(k in str(phases) for k in ("new_a", "new_o"))


def test_compare_ignores_what_came_later():
    before, after = Detector(scene()), Detector(scene())
    run(before, (300, {"b_0": 20}))
    run(after, (500, {}), (900, {"b_0": 20}))
    assert compare(before.history(), after.history()).matches[0].status == "absent"
    assert compare(History(0, ()), after.history()).matches == ()
