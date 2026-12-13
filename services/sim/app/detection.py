"""Turns observations into a history of traffic problems.

Pure and driven only by simulated time, so playback speed and batch size cannot
change a result. Connectivity comes from the lane graph, never from map distance.

    detector = Detector(bundle_scene, base=base_scene)
    detector.observe(observation)     # every one, in order, starting with time 0
    detector.alerts(bundle_id)        # wire alerts so far, recovered ones included
    detector.history()                # the same with titles, sentences, tail and trend
    compare(reference.history(), detector.history())  # at the same simulated time

An observation at time 0 reports unreachable trips before anybody sets off.
`base` supplies the name and place of a portal that the design cut off.
"""

from collections import deque
from dataclasses import dataclass, field, replace
from heapq import heappop, heappush
from math import dist, inf
from typing import Literal

from .contracts import Movement, RoadScene, TrafficAlert
from .observations import CADENCE_SEC, Observation

Kind = Literal["queue", "spillback", "entrance_backlog", "unreachable"]
WIRE_MOVEMENTS = 12  # per alert, busiest first
Pair = tuple[str, str]  # origin portal, destination portal
Key = tuple[str, str, str]  # and vehicle class


@dataclass(frozen=True)
class Thresholds:
    # "Slow" is observations.SLOW_MPS. A vehicle pausing on an open road joins nothing.
    lane_vehicles: int = 3  # slow on one lane before it counts. One is enough on a short link.
    short_lane_m: float = 40.
    queue_vehicles: int = 10  # slow in the whole connected queue
    queue_keep_vehicles: int = 5
    waiting_trips: int = 10  # at one entrance
    waiting_keep_trips: int = 4
    open_sec: int = 120  # persistence before an alert
    spillback_sec: int = 120  # persistence on the affected approach
    spillback_vehicles: int = 5  # slow on that approach
    spillback_keep_vehicles: int = 2
    clear_sec: int = 120  # sustained recovery before an alert closes
    trend_sec: int = 180
    trend_share: float = .15  # change between the two halves of that window
    trend_vehicles: float = 4.
    match_m: float = 250.  # how far apart the same problem may sit on two designs
    max_history: int = 200  # closed problems kept


@dataclass(slots=True)
class Problem:
    """Times are simulated seconds and points are [x, y, z] on the tested geometry."""
    id: str
    kind: Kind
    title: str
    segment_id: str  # where it started, or the affected approach or entrance
    onset_sec: int
    opened_sec: int  # when it had lasted long enough to report
    head: list[float]
    tail: list[float]
    movements: tuple[Pair, ...]  # travelers who use this place, or the ones newly affected
    classes: dict[str, tuple[int, int]] = field(default_factory=dict)  # unreachable only: trips due so far, requested
    partial: bool = False  # unreachable only: some other vehicle class still has a route
    portal_id: str | None = None  # the entrance, or the unreachable destination
    parent_id: str | None = None  # the queue behind a spillback
    state: Literal["open", "cleared", "merged"] = "open"
    merged_into: str | None = None
    cleared_sec: int | None = None
    duration_sec: int = 0
    trend: Literal["growing", "steady", "shrinking"] = "steady"
    lane_ids: tuple[str, ...] = ()  # slow right now from the head back, or at the peak once closed
    length_m: float = 0.  # head to the furthest tail along the road
    count: int = 0  # vehicles in the queue, or trips waiting or unreachable so far
    peak: int = 0
    peak_sec: int = 0
    requested: int = 0  # unreachable only: trips over the whole test
    reach: tuple[list[float], ...] = ()  # where the queue has been, for comparing designs
    at_peak: tuple = ()
    sent: tuple = ()  # bundle and wire alerts, once closed

    @property
    def detail(self) -> str:
        """One plain sentence or two. States what was seen, never why."""
        if self.kind == "unreachable":
            who = " and ".join(_PLURAL.get(c, c) for c in self.classes)
            return (f"The roads give {who} no legal way to make this trip. "
                    f"{_n(self.count, 'trip')} due so far, {self.requested:,} over the whole test.")
        cleared = "It then joined another line of cars." if self.state == "merged" else "It then cleared."
        was = "has been" if self.state == "open" else "was"
        time = _minutes(self.duration_sec)
        if self.kind == "entrance_backlog":
            if self.state == "open":
                who = _n(self.count, "driver")
                return f"{who} due to set off cannot get onto the road yet. This has lasted {time}."
            return f"Drivers were held up here for {time}, with up to {self.peak:,} waiting. {cleared}"
        if self.kind == "spillback":
            return (f"The line of slow traffic {was} covering lanes that other drivers use for {time}."
                    + ("" if self.state == "open" else f" {cleared}"))
        text = f"Traffic {was} slow or stopped here for {time}. "
        if self.state == "open":
            return text + f"The line has about {_n(self.count, 'vehicle')} and is {_TREND[self.trend]}."
        return text + f"The line reached about {_n(self.peak, 'vehicle')}. {cleared}"


_PLURAL = {"passenger": "cars", "truck": "trucks", "bus": "buses"}
_TREND = {"growing": "getting longer", "steady": "holding steady", "shrinking": "getting shorter"}


def _n(count, word):
    return f"{count:,} {word}" + ("" if count == 1 else "s")


def _minutes(seconds):
    return "less than a minute" if seconds < 60 else _n(seconds // 60, "minute")


def plain(name: str) -> str:
    return name.replace(" → ", " toward ").replace(" · ", ", ")


def portal_names(scene: RoadScene) -> dict[str, str]:
    names = {lane: plain(s.name) for s in scene.roadSegments for lane in s.laneIds}
    return {p.id: names[p.laneIds[0]] for p in scene.portals}


@dataclass(frozen=True)
class History:
    sim_sec: int
    problems: tuple[Problem, ...]  # by onset, recovered ones included
    dropped: int = 0  # older closed problems beyond max_history


class _Gate:
    """Opens after `open_sec` of evidence and closes after `clear_sec` without it."""
    __slots__ = ("onset", "pressure", "last", "open")

    def __init__(self):
        self.onset, self.pressure, self.last, self.open = None, 0, 0, False

    def update(self, now, dt, load, enter, keep, open_sec, clear_sec):
        """Returns True when it closes."""
        if self.open:
            if load >= keep:
                self.last = now
            elif now - self.last >= clear_sec:
                self.open, self.onset = False, None
                return True
        elif load >= enter:
            if self.onset is None:
                self.onset, self.pressure = now, 0
            else:
                self.pressure += dt
            self.open, self.last = self.pressure >= open_sec, now
        elif self.onset is not None:
            # Wear evidence down instead of resetting it, or stop and go traffic never counts.
            self.pressure -= dt
            if self.pressure < 0:
                self.onset = None
        return False


@dataclass(eq=False, slots=True)
class _Track:
    """One connected queue, reported or not."""
    order: int
    gate: _Gate = field(default_factory=_Gate)
    lanes: list[str] = field(default_factory=list)
    segments: frozenset = frozenset()
    home: str = ""
    reach: set = field(default_factory=set)
    problem: Problem | None = None
    spills: dict = field(default_factory=dict)  # segment -> [gate, problem]
    trend: deque | None = None


class Detector:
    def __init__(self, scene: RoadScene, thresholds: Thresholds = Thresholds(), base: RoadScene | None = None):
        self.thresholds = thresholds
        self.sim_sec = None
        self.unreachable: set[Key] = set()
        self._open: list[Problem] = []
        self._closed: deque[Problem] = deque()
        self._dropped = 0

        self._lane = {lane.id: lane for lane in scene.lanes}
        self._segment = {lane.id: lane.segmentId for lane in scene.lanes}
        self._lanes = {s.id: s.laneIds for s in scene.roadSegments}
        self._length = {s: self._lane[ids[0]].lengthM for s, ids in self._lanes.items()}
        # A road drawn by a player has no name of its own, only its id.
        self._names = {s.id: "your new road" if s.name == s.id else plain(s.name) for s in scene.roadSegments}
        self._portal = {p.id: self._segment[p.laneIds[0]] for p in scene.portals}
        self._portal_lanes = {p.id: tuple(p.laneIds) for p in scene.portals}
        self._places = {}  # portal -> name, point at the map edge
        for source in filter(None, (base, scene)):
            lanes, names = {lane.id: lane for lane in source.lanes}, portal_names(source)
            for portal in source.portals:
                end = 0 if portal.kind == "entry" else -1
                self._places[portal.id] = names[portal.id], list(lanes[portal.laneIds[0]].centerline[end])
        self._need = {lane.id: thresholds.lane_vehicles if lane.lengthM >= thresholds.short_lane_m else 1
                      for lane in scene.lanes}
        self._near = {lane: set(ids) - {lane} for ids in self._lanes.values() for lane in ids}
        self._down = {s: set() for s in self._lanes}
        self._up = {s: set() for s in self._lanes}
        for lane in scene.lanes:
            for nxt in lane.nextLaneIds:
                self._near[lane.id].add(nxt)
                self._near[nxt].add(lane.id)
                self._down[lane.segmentId].add(self._segment[nxt])
                self._up[self._segment[nxt]].add(lane.segmentId)

        self._trees = {}
        self._routed: set[Key] = set()
        self._requested: dict[Pair, int] = {}
        self._segment_users = {s: set() for s in self._lanes}
        self._lane_users = {lane: set() for lane in self._lane}
        self._hot_at: dict[str, int] = {}  # lane -> last time it was slow, kept for clear_sec
        self._groups = []
        self._tracks: list[_Track] = []
        self._made = 0
        self._doors = {}  # entry portal -> [gate, problem, trend]
        self._cut: dict[Pair, Problem] = {}

    def history(self) -> History:
        found = sorted([*self._closed, *self._open], key=lambda p: (p.onset_sec, p.id))
        return History(self.sim_sec or 0, tuple(replace(p) for p in found), self._dropped)

    def alerts(self, bundle_id: str) -> list[TrafficAlert]:
        """The wire form. `movement` is the busiest of `movements`. Treat the result as read-only."""
        found = []
        for p in sorted([*self._closed, *self._open], key=lambda p: (p.onset_sec, p.id)):
            if p.state != "open" and p.sent and p.sent[0] == bundle_id:
                found += p.sent[1]
                continue
            # One vehicle class losing its route is named on its own.
            each = [replace(p, id=f"{p.id}:{cls}", classes={cls: n}, count=n[0], peak=n[0], requested=n[1])
                    for cls, n in p.classes.items()] if p.partial else [p]
            wire = [self._wire(x, bundle_id) for x in each]
            if p.state != "open":
                p.sent = bundle_id, wire
            found += wire
        return found

    def _wire(self, p, bundle_id):
        active = p.state == "open"
        pairs = sorted(p.movements, key=lambda pair: (-self._requested.get(pair, 0), pair))[:WIRE_MOVEMENTS]
        movements = [Movement(origin=a, destination=b) for a, b in pairs]
        extra = {}
        if p.portal_id:
            extra["portalId"] = p.portal_id
        if movements:
            extra["movements"] = movements
            if p.kind != "entrance_backlog":
                extra["movement"] = movements[0]
        if p.partial:
            extra["vehicleClass"], = p.classes
        if p.kind == "queue":
            extra["tail"] = p.tail
        if active and p.kind in ("queue", "entrance_backlog"):
            extra["trend"] = p.trend
        return TrafficAlert(
            id=p.id, kind=p.kind, laneIds=list(p.lane_ids[:256]), location=p.head, bundleId=bundle_id,
            onsetSec=p.onset_sec, clearedSec=p.cleared_sec, durationSec=p.duration_sec, peak=p.peak,
            state="active" if active else "cleared", count=p.count if active else 0,
            title=p.title if len(p.title) <= 128 else p.title[:125] + "...", detail=p.detail, **extra)

    def observe(self, observation: Observation):
        now = observation.sim_sec
        if self.sim_sec is not None and now <= self.sim_sec:
            return
        dt = now - self.sim_sec if self.sim_sec is not None else 0
        self.sim_sec = now
        self._reachability(observation, now)
        self._queues(observation.lanes, now, dt)
        self._backlogs(observation.waiting, now, dt)

    # Routes

    def _tree(self, origin, cls):
        """Fastest class-legal way from one portal to every segment, as the engine chooses it."""
        if (origin, cls) in self._trees:
            return self._trees[origin, cls]
        start = self._portal[origin]
        came, cost, heap = {}, {start: 0.}, [(0., start)]
        while heap:
            so_far, segment = heappop(heap)
            if so_far > cost[segment]:
                continue
            for lane_id in self._lanes[segment]:
                if cls not in self._lane[lane_id].allowedClasses:
                    continue
                for next_id in self._lane[lane_id].nextLaneIds:
                    lane = self._lane[next_id]
                    total = so_far + lane.lengthM / lane.speedLimitMps
                    if cls in lane.allowedClasses and total < cost.get(lane.segmentId, inf):
                        cost[lane.segmentId], came[lane.segmentId] = total, segment
                        heappush(heap, (total, lane.segmentId))
        self._trees[origin, cls] = came
        return came

    def _route(self, key):
        origin, destination, cls = key
        pair = origin, destination
        if origin not in self._portal or destination not in self._portal:
            self.unreachable.add(key)
            return
        came, segment = self._tree(origin, cls), self._portal[destination]
        if segment not in came and segment != self._portal[origin]:
            self.unreachable.add(key)
            return
        following = None
        while segment is not None:
            self._segment_users[segment].add(pair)
            for lane in self._lanes[segment]:
                # A lane that cannot continue on this route is not one the movement relies on.
                if following is None or any(self._segment[n] == following for n in self._lane[lane].nextLaneIds):
                    self._lane_users[lane].add(pair)
            segment, following = came.get(segment), segment

    def _reachability(self, observation, now):
        for key, count in observation.movements.items():
            if key not in self._routed and count.requested:
                self._routed.add(key)
                self._requested[key[:2]] = self._requested.get(key[:2], 0) + count.requested
                self._route(key)
            if count.unreachable:
                self.unreachable.add(key)
        cut = {}
        for key in sorted(self.unreachable):
            cut.setdefault(key[:2], []).append(key)
        for pair, keys in cut.items():
            p = self._cut.get(pair)
            if p is None:
                (start, at), (end, to) = (self._places.get(x, (x, [0., 0., 0.])) for x in pair)
                p = self._cut[pair] = self._add(Problem(
                    id=f"unreachable:{pair[0]}:{pair[1]}", kind="unreachable", title=f"No route from {start} to {end}",
                    segment_id=self._portal.get(pair[1], ""), onset_sec=now, opened_sec=now, head=to, tail=at,
                    movements=(pair,), portal_id=pair[1], lane_ids=self._portal_lanes.get(pair[1], ())))
            counts = {k[2]: observation.movements[k] for k in keys if k in observation.movements}
            p.classes = {cls: (c.unreachable, c.requested) for cls, c in counts.items()}
            p.partial = any(k[:2] == pair and k not in self.unreachable for k in self._routed)
            p.requested = sum(c.requested for c in counts.values())
            self._measure(p, now, now, sum(c.unreachable for c in counts.values()))

    # Queues

    def _queues(self, readings, now, dt):
        t = self.thresholds
        hot_at, queued = self._hot_at, {}
        changed = False
        for lane, r in readings.items():
            if not r.slow or lane not in hot_at and r.slow < self._need[lane]:
                continue
            queued[lane] = r.slow
            changed |= lane not in hot_at
            hot_at[lane] = now
        # A recovered lane keeps holding the queue together until the recovery has lasted.
        for lane in [lane for lane, at in hot_at.items() if now - at >= t.clear_sec]:
            del hot_at[lane]
            changed = True
        if changed:
            self._regroup(now)
        for track in self._tracks:
            self._follow(track, readings, queued, now, dt)

    def _regroup(self, now):
        owner = {lane: track for track in self._tracks for lane in track.lanes}
        left = set(self._hot_at)
        groups = []
        for lane in sorted(left):
            if lane not in left:
                continue
            left.discard(lane)
            group, stack = [], [lane]
            while stack:
                group.append(stack.pop())
                found = self._near[group[-1]] & left
                left -= found
                stack += found
            groups.append(sorted(group))
        # A queue that falls apart carries on at its original place. When queues join, the
        # one reported first carries on. Anything left over starts afresh.
        mine = {}
        for i, group in enumerate(groups):
            for lane in group:
                if lane in owner:
                    mine.setdefault(id(owner[lane]), set()).add(i)
        taken, over = {}, []
        for track in sorted(self._tracks, key=lambda x: (x.problem is None, x.gate.onset is None, x.gate.onset or 0,
                                                         x.order)):
            choices = sorted(mine.get(id(track), ()), key=lambda i: (
                all(self._segment[x] != track.home for x in groups[i]), -len(groups[i]), i))
            free = [i for i in choices if i not in taken]
            if free:
                taken[free[0]] = track
            else:
                over.append((track, choices))
        for i, group in enumerate(groups):
            if i not in taken:
                taken[i] = _Track(self._made, trend=self._window())
                self._made += 1
            taken[i].lanes = group
            taken[i].segments = frozenset(self._segment[x] for x in group)
        for track, choices in over:
            if choices:
                self._merge(track, taken[choices[0]], now)
            else:
                self._end(track)
        self._tracks = sorted(taken.values(), key=lambda x: x.order)

    def _merge(self, old, into, now):
        if old.problem:
            into.reach |= old.reach
            for segment, (gate, problem) in old.spills.items():
                if not problem:
                    continue
                if into.spills.get(segment, [None, None])[1]:
                    self._close(problem, gate.last)
                else:
                    problem.parent_id = into.problem.id
                    into.spills[segment] = [gate, problem]
            old.problem.state, old.problem.merged_into = "merged", into.problem.id
            self._close(old.problem, now)

    def _end(self, track):
        for gate, problem in track.spills.values():
            if problem:
                self._close(problem, gate.last)
        track.spills = {}
        if track.problem:
            self._close(track.problem, track.gate.last)
            track.problem = None

    def _follow(self, track, readings, queued, now, dt):
        t, gate = self.thresholds, track.gate
        slow = {}
        for lane in track.lanes:
            if lane in queued:
                segment = self._segment[lane]
                slow[segment] = slow.get(segment, 0) + queued[lane]
        total = sum(slow.values())
        if gate.update(now, dt, total, t.queue_vehicles, t.queue_keep_vehicles, t.open_sec, t.clear_sec):
            self._end(track)
        if gate.onset is None:
            track.home, track.reach, track.trend = "", set(), self._window()
        if gate.onset is None or not slow:
            return
        track.trend.append(total)
        track.reach.update(slow)

        head = self._head(track.segments, slow)
        if track.home not in track.segments:
            track.home = head
        # Distance from the head back to the downstream end of each connected segment.
        back, heap = {}, [(0., head)]
        while heap:
            far, segment = heappop(heap)
            if segment in back:
                continue
            back[segment] = far
            for previous in self._up[segment]:
                if previous in track.segments and previous not in back:
                    heappush(heap, (far + self._length[segment], previous))
        self._spillback(track, queued, back, now, dt)
        if not gate.open:
            return
        lanes = [x for x in track.lanes if x in queued]
        front = max((x for x in lanes if self._segment[x] == head), key=lambda x: queued[x])
        # Only the rear is measured, so place the front by typical spacing in a slow line.
        r = readings[front]
        stop = min(self._lane[front].lengthM, (r.tail_m or 0.) + r.slow * 10)
        length, rear = max((back[self._segment[x]] + self._lane[x].lengthM - (readings[x].tail_m or 0.), x)
                           for x in lanes if self._segment[x] in back)
        p = track.problem
        if p is None or p.segment_id != track.home:
            road = self._road(track.home, track.segments)
            title = f"Cars backed up on {self._names[road]}"
            movements = tuple(sorted(self._segment_users[track.home]))
            if p is None:
                p = track.problem = self._add(Problem(
                    id=f"queue:{track.home}:{gate.onset}", kind="queue", title=title, segment_id=track.home,
                    onset_sec=gate.onset, opened_sec=now, head=[], tail=[], movements=movements))
            p.title, p.segment_id, p.movements = title, track.home, movements
        p.lane_ids = tuple(sorted(lanes, key=lambda x: (back.get(self._segment[x], inf), x)))
        p.head, p.tail = self._point(front, stop), self._point(rear, readings[rear].tail_m or 0.)
        p.length_m = max(0., length - self._lane[front].lengthM + stop)
        p.reach = tuple(self._point(self._lanes[s][0], inf) for s in sorted(track.reach))
        p.trend = self._trend(track.trend)
        self._measure(p, now, gate.last, total)

    def _head(self, segments, slow):
        """Walk downstream from the fullest road to the last one still slow."""
        segment = head = min(slow, key=lambda s: (-slow[s], s))
        seen = set()
        while segment is not None:
            seen.add(segment)
            if segment in slow:
                head = segment
            segment = min((s for s in self._down[segment] if s in segments and s not in seen),
                          key=lambda s: (-slow.get(s, 0), s), default=None)
        return head

    def _spillback(self, track, queued, back, now, dt):
        """The queue covers an upstream lane needed by travelers who never pass its own location."""
        t, own = self.thresholds, self._segment_users[track.home]
        hit, load = {}, {}
        for lane in track.lanes:
            segment = self._segment[lane]
            if lane in queued and segment in back and not segment.startswith(":"):
                others = self._lane_users[lane] - own
                if others:
                    hit.setdefault(segment, set()).update(others)
                    load[segment] = load.get(segment, 0) + queued[lane]
        told = {pair for _, p in track.spills.values() if p for pair in p.movements}
        for segment in sorted({*hit, *track.spills}, key=lambda s: (back.get(s, inf), s)):
            spill = track.spills.setdefault(segment, [_Gate(), None])
            gate, p = spill
            # One line through several roads is news only where it affects somebody new.
            others = hit.get(segment, set())
            count = load.get(segment, 0) if p or others - told else 0
            if gate.update(now, dt, count, t.spillback_vehicles, t.spillback_keep_vehicles,
                           t.spillback_sec, t.clear_sec) and p:
                self._close(p, gate.last)
            if gate.onset is None:
                del track.spills[segment]
                continue
            if not gate.open or not track.problem or not others:
                continue
            if p is None:
                end = self._point(self._lanes[segment][0], inf)
                p = spill[1] = self._add(Problem(
                    id=f"spillback:{segment}:{gate.onset}", kind="spillback",
                    title=f"Line of cars reaches {self._names[segment]}", segment_id=segment,
                    onset_sec=gate.onset, opened_sec=now, head=end, tail=end, reach=(end,),
                    movements=tuple(sorted(others)), parent_id=track.problem.id))
                told |= others
            p.lane_ids = tuple(x for x in self._lanes[segment] if x in queued)
            self._measure(p, now, gate.last, sum(queued[x] for x in p.lane_ids))

    # Entrances

    def _backlogs(self, waiting, now, dt):
        t = self.thresholds
        for portal in sorted({*waiting, *self._doors}):
            gate, p, window = door = self._doors.setdefault(portal, [_Gate(), None, self._window()])
            count = waiting.get(portal, 0)
            if gate.update(now, dt, count, t.waiting_trips, t.waiting_keep_trips, t.open_sec, t.clear_sec) and p:
                self._close(p, gate.last)
            if gate.onset is None:
                del self._doors[portal]
                continue
            window.append(count)
            if not gate.open:
                continue
            if p is None:
                segment = self._portal[portal]
                at = self._point(self._lanes[segment][0], 0)
                p = door[1] = self._add(Problem(
                    id=f"entrance_backlog:{portal}:{gate.onset}", kind="entrance_backlog",
                    title=f"Drivers waiting to enter at {self._names[segment]}", segment_id=segment,
                    onset_sec=gate.onset, opened_sec=now, head=at, tail=at, reach=(at,), portal_id=portal,
                    lane_ids=self._portal_lanes[portal],
                    movements=tuple(sorted({k[:2] for k in self._routed if k[0] == portal}))))
            p.trend = self._trend(window)
            self._measure(p, now, gate.last, count)

    # Shared

    def _add(self, problem):
        self._open.append(problem)
        return problem

    def _measure(self, p, now, last, count):
        p.count, p.duration_sec = count, last - p.onset_sec
        if count > p.peak:
            p.peak, p.peak_sec = count, now
            p.at_peak = p.lane_ids, p.head, p.tail, p.length_m

    def _close(self, p, at):
        if p.state == "open":
            p.state = "cleared"
        p.cleared_sec, p.duration_sec, p.trend = at, at - p.onset_sec, "steady"
        p.lane_ids, p.head, p.tail, p.length_m = p.at_peak
        self._open.remove(p)
        self._closed.append(p)
        if len(self._closed) > self.thresholds.max_history:
            self._closed.popleft()
            self._dropped += 1

    def _window(self):
        return deque(maxlen=max(2, self.thresholds.trend_sec // CADENCE_SEC))

    def _trend(self, window):
        half = len(window) // 2
        if not half:
            return "steady"
        values = list(window)
        before, after = sum(values[:half]) / half, sum(values[-half:]) / half
        margin = max(self.thresholds.trend_vehicles, before * self.thresholds.trend_share)
        return "growing" if after > before + margin else "shrinking" if after < before - margin else "steady"

    def _road(self, segment, queue):
        """Junction interiors have generic names, so use the nearest road leading in."""
        seen, level = {segment}, [segment]
        while level:
            named = [s for s in level if not s.startswith(":")]
            if named:
                return min(named, key=lambda s: (s not in queue, s))
            level = sorted({u for s in level for u in self._up[s]} - seen)
            seen.update(level)
        return segment

    def _point(self, lane_id, at):
        lane = self._lane[lane_id]
        line = lane.centerline
        left = min(1., max(0., at / lane.lengthM)) * sum(dist(a, b) for a, b in zip(line, line[1:]))
        for a, b in zip(line, line[1:]):
            step = dist(a, b)
            if step and left <= step:
                return [u + (v - u) * left / step for u, v in zip(a, b)]
            left -= step
        return list(line[-1])


@dataclass(frozen=True)
class Match:
    """What became of one problem on the other design."""
    problem_id: str
    status: Literal["active", "cleared", "absent", "moved"]
    other_id: str | None  # the same problem there, or where it moved to


@dataclass(frozen=True)
class Comparison:
    sim_sec: int
    matches: tuple[Match, ...]
    new: tuple[str, ...]  # problems only the other design has had


def compare(previous: History, current: History, thresholds: Thresholds = Thresholds()) -> Comparison:
    """Match by travelers and place, each on its own geometry. Lane ids may differ."""
    at = min(previous.sim_sec, current.sim_sec)
    old, new = ([p for p in h.problems if p.opened_sec <= at and p.state != "merged"] for h in (previous, current))

    def active(p):
        return p.cleared_sec is None or p.cleared_sec > at

    def same(a, b):
        if a.kind != b.kind or not set(a.movements) & set(b.movements) and (a.movements or b.movements):
            return False
        if a.kind in ("entrance_backlog", "unreachable"):
            return a.portal_id == b.portal_id
        # A longer queue elsewhere still covers the old spot, so look along all of it.
        return any(dist(a.head, x) <= thresholds.match_m for x in (b.head, *b.reach))

    found = {a.id: sorted((b for b in new if same(a, b)), key=lambda b: (not active(b), -b.onset_sec, b.id))
             for a in old}
    known = {b.id for group in found.values() for b in group}
    fresh = [b for b in new if b.id not in known]
    matches = []
    for a in old:
        best = found[a.id][0] if found[a.id] else None
        if best and active(best):
            matches.append(Match(a.id, "active", best.id))
            continue
        moved = next((b for b in fresh if b.kind == a.kind == "queue" and active(b)
                      and set(a.movements) & set(b.movements)), None)
        if moved:
            matches.append(Match(a.id, "moved", moved.id))
        else:
            matches.append(Match(a.id, "cleared" if best else "absent", best.id if best else None))
    return Comparison(at, tuple(matches), tuple(b.id for b in fresh))
