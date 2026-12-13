import pytest
from pydantic import ValidationError

from app.contracts import CompiledBundleReference, RunReport, TrafficAlert
from app.contracts import TestDefinition as Definition  # pytest collects names starting with Test
from app.objective import (build_report, compare_reports, label, limiting, problem_summary, progress, verdict)
from app.observations import MovementCount, Observation

TEST = Definition.model_validate({
    "id": "t", "version": "1", "sceneId": "s", "startTimeISO": "2026-12-14T07:30:00-05:00", "seed": 1,
    "warmupSec": 60, "measureSec": 540, "cutoffSec": 600, "routingPolicy": "fastest",
    "movementGroups": [{"id": "exit", "movements": [{"origin": "a", "destination": "x"}, {"origin": "b", "destination": "x"}]},
                       {"id": "through", "movements": [{"origin": "a", "destination": "y"}]}],
    "objectives": [
        {"id": "exit-arrivals", "movementGroupId": "exit", "metric": "completed", "operator": "gte", "required": 50},
        {"id": "through-arrivals", "movementGroupId": "through", "metric": "completed", "operator": "gte", "required": 40},
        {"id": "exit-route", "movementGroupId": "exit", "metric": "unreachable", "operator": "lte", "required": 0}]})
HASH = "b" * 64


def bundle(key="a"):
    return CompiledBundleReference(bundleId=key * 64, designId="d", revisionId="r", sceneVersion="v", portalMap={},
                                   roadLaneMap={}, splitLineage={}, compilerVersion="1", compilerOptions=[], diagnostics=[])


def seen(sec=600, ax=30, bx=20, truck=5, ay=40, cut=False):
    """Completed trips per movement. `cut` removes the truck route from a to x."""
    def count(done, requested):
        return MovementCount(requested, requested, requested - 3, 0, 3, requested - 3 - done, done)

    return Observation(sec, {}, {}, {
        ("a", "x", "passenger"): count(ax, 60), ("b", "x", "passenger"): count(bx, 40),
        ("a", "x", "truck"): MovementCount(10, 10, 0, 10, 0, 0, 0) if cut else count(truck, 10),
        ("a", "y", "passenger"): count(ay, 80)})


def alert(key="a", **changes):
    return TrafficAlert(**{"id": "q", "kind": "queue", "laneIds": ["l_0"], "location": [0., 0., 0.], "bundleId": key * 64,
                           "onsetSec": 100, "clearedSec": 300, "durationSec": 200, "peak": 12, "state": "cleared", **changes})


def test_pending_until_the_cutoff():
    early = progress(TEST, seen(300))
    assert [(r.observed, r.required, r.state) for r in early] == [(55, 50, "pending"), (40, 40, "pending"), (0, 0, "pending")]
    assert verdict(early) == "in progress"
    final = progress(TEST, seen())
    assert {r.state for r in final} == {"met"} and verdict(final) == "met" and limiting(final) is None
    assert verdict([]) is None
    with pytest.raises(ValueError, match="cutoff"):
        progress(TEST, seen(605))


def test_equal_outcomes_get_equal_verdicts():
    """Who arrives counts. Which entrance they used, or which roads, does not."""
    one, two = progress(TEST, seen(ax=30, bx=20)), progress(TEST, seen(ax=15, bx=35))
    assert one == two


def test_warm_up_arrivals_do_not_count_toward_targets():
    warm = seen(60, ax=5, bx=1, truck=0, ay=2)
    assert [r.observed for r in progress(TEST, seen(), start=warm)] == [49, 38, 0]
    assert [r.observed for r in progress(TEST, seen(), start=warm, end=seen(500, ax=10))] == [29, 38, 0]
    report = build_report(TEST, bundle(), HASH, seen(), [], start=warm)
    assert report.totals.completed == 95 and report.objectiveResults[0].observed == 49


def test_limiting_condition():
    close = progress(TEST, seen(ax=24, ay=10))  # 49 of 50 and 10 of 40
    assert verdict(close) == "missed" and limiting(close) == "through-arrivals"
    assert [r.state for r in close] == ["missed", "missed", "met"]


def test_every_class_needs_a_route():
    results = progress(TEST, seen(ax=40, cut=True))
    assert [(r.id, r.observed, r.state) for r in results][::2] == [
        ("exit-arrivals", 60, "met"), ("exit-route", 10, "missed")]
    assert limiting(results) == "exit-route"
    # The alert tells at time 0, before any of those trips is due.
    start = Observation(0, {}, {}, {("a", "x", c): MovementCount(10, 0, 0, 0, 0, 0, 0) for c in ("passenger", "truck")})
    told = alert(kind="unreachable", movement={"origin": "a", "destination": "x"}, onsetSec=0, clearedSec=None,
                 state="active", durationSec=0)
    assert progress(TEST, start, [told])[2].observed == 20
    assert progress(TEST, start, [told.model_copy(update={"vehicleClass": "truck"})])[2].observed == 10


def test_report_keeps_recovered_problems():
    report = build_report(TEST, bundle(), HASH, seen(cut=True), [alert(), alert(id="early", onsetSec=0, clearedSec=50, durationSec=50)])
    assert report.status == "complete" and label(report) == "Final result"
    assert [a.id for a in report.alerts] == ["q"]  # the other was over before the measurement
    assert problem_summary(report) == "0 problems at the end, 1 recovered earlier"
    assert (report.totals.requested, report.totals.unreachable, report.totals.waiting) == (190, 10, 9)
    assert [(m.origin, m.destination, m.requested) for m in report.movements] == [("a", "x", 70), ("a", "y", 80), ("b", "x", 40)]
    assert RunReport.model_validate_json(report.model_dump_json()) == report
    with pytest.raises(ValueError, match="another design"):
        build_report(TEST, bundle(), HASH, seen(), [alert("c")])
    with pytest.raises(ValidationError):
        build_report(TEST, bundle(), "not a hash", seen(), [])


def test_partial_and_quiet_reports():
    partial = build_report(TEST, bundle(), HASH, seen(300), [])
    assert partial.status == "partial" and label(partial) == "In progress: 5 of 10 minutes tested"
    assert problem_summary(partial) == "No persistent problems detected so far"
    assert problem_summary(build_report(TEST, bundle(), HASH, seen(), [])) == "No persistent problems detected during this test"


def test_compare_leads_with_arrivals():
    names = {"a": "I-1 East", "b": "Bridge Street", "x": "Harbor", "y": "Downtown"}
    before = build_report(TEST, bundle(), HASH, seen(), [])
    after = build_report(TEST, bundle("c"), HASH, seen(bx=32, ay=35), [])
    result = compare_reports(before, after, names)
    assert (result.arrived_before, result.arrived_after, result.delta, result.partial) == (95, 102, 7, False)
    assert result.summary == "102 of 190 scheduled travelers arrived. That is 7 more."
    assert result.improvement == "Bridge Street to Harbor: 12 more (32 instead of 20)."
    assert result.regression == "I-1 East to Downtown: 5 fewer (35 instead of 40)."

    same = compare_reports(before, before)
    assert same.improvement is same.regression is None and "the same number" in same.summary
    cut = build_report(TEST, bundle("c"), HASH, seen(ax=10, cut=True), [])
    assert compare_reports(before, cut, names).regression.endswith("(10 instead of 35). 10 more had no legal route.")
    with pytest.raises(ValueError, match="same"):
        compare_reports(before, build_report(TEST, bundle("c"), HASH, seen(300), []))
