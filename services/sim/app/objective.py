"""Test progress, verdict and run report, from counts and alerts alone.

    progress(test, observation, alerts, start, end)                 -> list[ObjectiveProgress]
    build_report(test, bundle, schedule_hash, observation, alerts, start, end)
                                                                    -> RunReport
    verdict(results), limiting(results)                             -> overall answer and the condition behind it
    compare_reports(before, after, names)                           -> Headline

Call the first two at any time up to the cutoff. Every condition stays "pending"
until then. Finish with Engine.observe() taken exactly at `cutoffSec`, because a
later one counts arrivals that came too late and is refused.

Targets count arrivals between `start` and `end`, the observations taken at the two
ends of the measurement window. Without them they count the whole run so far. Report
totals always cover the whole run, and a lost route counts whenever it was needed.
Problems that were over before the window, or began after it, are left out.
"""

from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Literal

from .contracts import (CompiledBundleReference, MovementCounts, MovementTotals, ObjectiveProgress, RunReport,
                        TestDefinition, TrafficAlert)
from .observations import Observation

FIELDS = tuple(MovementTotals.model_fields)
NO_PROBLEMS = "No persistent problems detected during this test"


def _check_clock(test, observation):
    if observation.sim_sec > test.cutoffSec:
        raise ValueError("Evaluate the observation taken at the cutoff")
    return observation.sim_sec == test.cutoffSec


def _cut_off(observation, alerts):
    """Requested trips without a legal route, per pair, including those not due yet."""
    told = {(a.movement.origin, a.movement.destination, a.vehicleClass) for a in alerts
            if a.kind == "unreachable" and a.movement}
    trips = Counter()
    for (origin, destination, cls), count in observation.movements.items():
        if count.unreachable or (origin, destination, cls) in told or (origin, destination, None) in told:
            trips[origin, destination] += count.requested
    return trips


def _holds(result) -> bool:
    return result.observed >= result.required if result.operator == "gte" else result.observed <= result.required


def progress(test: TestDefinition, observation: Observation,
             alerts: Iterable[TrafficAlert] = (), start: Observation | None = None,
             end: Observation | None = None) -> list[ObjectiveProgress]:
    """Observed and required for every condition. Only outcomes count, never how the roads look."""
    final = _check_clock(test, observation)
    cut = _cut_off(observation, alerts)
    completed = Counter()
    for key, count in (end or observation).movements.items():
        completed[key[:2]] += count.completed - (start.movements[key].completed if start else 0)
    groups = {g.id: {(m.origin, m.destination) for m in g.movements} for g in test.movementGroups}
    results = []
    for condition in test.objectives:
        counts = completed if condition.metric == "completed" else cut
        result = ObjectiveProgress(**condition.model_dump(), state="pending",
                                   observed=sum(counts[pair] for pair in groups[condition.movementGroupId]))
        if final:
            result.state = "met" if _holds(result) else "missed"
        results.append(result)
    return results


def verdict(results: list[ObjectiveProgress]) -> Literal["in progress", "met", "missed"] | None:
    """None when the test has no objective."""
    states = {r.state for r in results}
    if not states:
        return None
    return "in progress" if "pending" in states else "missed" if "missed" in states else "met"


def limiting(results: list[ObjectiveProgress]) -> str | None:
    """The condition furthest from its target, or None when all of them hold."""
    def share(r):
        return r.observed / r.required if r.operator == "gte" else r.required / r.observed

    short = [r for r in results if not _holds(r)]
    return min(short, key=share).id if short else None


def build_report(test: TestDefinition, bundle: CompiledBundleReference, schedule_hash: str,
                 observation: Observation, alerts: Iterable[TrafficAlert], start: Observation | None = None,
                 end: Observation | None = None) -> RunReport:
    final = _check_clock(test, observation)
    alerts = list(alerts)
    if any(a.bundleId != bundle.bundleId for a in alerts):
        raise ValueError("Alerts belong to another design")
    rows = {}
    for (origin, destination, _), count in observation.movements.items():
        row = rows.setdefault((origin, destination), Counter())
        row.update({name: getattr(count, name) for name in FIELDS})
    totals = sum(rows.values(), Counter())
    return RunReport(
        test=test, bundle=bundle, seed=test.seed, scheduleHash=schedule_hash,
        status="complete" if final else "partial", simSec=observation.sim_sec,
        totals=MovementTotals(**{name: totals[name] for name in FIELDS}),
        movements=[MovementCounts(origin=pair[0], destination=pair[1], **{name: row[name] for name in FIELDS})
                   for pair, row in sorted(rows.items())],
        alerts=[a for a in alerts if (a.clearedSec is None or a.clearedSec > test.warmupSec)
                and a.onsetSec <= test.warmupSec + test.measureSec],
        objectiveResults=progress(test, observation, alerts, start, end),
    )


def label(report: RunReport) -> str:
    if report.status == "complete":
        return "Final result"
    return f"In progress: {report.simSec // 60} of {report.test.cutoffSec // 60} minutes tested"


def problem_summary(report: RunReport) -> str:
    active = sum(a.state == "active" for a in report.alerts)
    recovered = len(report.alerts) - active
    if not report.alerts:
        return NO_PROBLEMS if report.status == "complete" else "No persistent problems detected so far"
    when = "at the end" if report.status == "complete" else "right now"
    return f"{active} {'problem' if active == 1 else 'problems'} {when}, {recovered} recovered earlier"


@dataclass(frozen=True)
class Headline:
    arrived_before: int
    arrived_after: int
    delta: int
    partial: bool
    summary: str
    improvement: str | None  # the movement that gained the most arrivals
    regression: str | None  # and the one that lost the most


def compare_reports(before: RunReport, after: RunReport, names: dict[str, str] | None = None) -> Headline:
    """What changed for scheduled travelers. `names` is detection.portal_names(base scene)."""
    if (before.test, before.scheduleHash, before.simSec) != (after.test, after.scheduleHash, after.simSec):
        raise ValueError("Compare the same test, schedule and simulated time")
    names = names or {}
    old, new = ({(m.origin, m.destination): m for m in report.movements} for report in (before, after))
    if {k: m.requested for k, m in old.items()} != {k: m.requested for k, m in new.items()}:
        raise ValueError("Requested trips differ")

    def sentence(pair):
        a, b = old[pair].completed, new[pair].completed
        where = " to ".join(names.get(x, x) for x in pair)
        text = f"{where}: {_change(b - a)} ({b:,} instead of {a:,})."
        lost = new[pair].unreachable - old[pair].unreachable
        return text + (f" {lost:,} more had no legal route." if lost > 0 else "")

    gain = {pair: new[pair].completed - old[pair].completed for pair in sorted(old)}
    best = max(gain, key=gain.get, default=None)
    worst = min(gain, key=gain.get, default=None)
    a, b = before.totals.completed, after.totals.completed
    partial = after.status == "partial"
    scope = "So far, " if partial else ""
    return Headline(
        a, b, b - a, partial,
        f"{scope}{b:,} of {after.totals.requested:,} scheduled travelers arrived. That is {_change(b - a)}.",
        sentence(best) if best and gain[best] > 0 else None,
        sentence(worst) if worst and gain[worst] < 0 else None,
    )


def _change(delta):
    return "the same number" if not delta else f"{abs(delta):,} {'more' if delta > 0 else 'fewer'}"
