"""Wire v1. Mirrored by @interstate/contracts. Use model_dump(mode="json")."""
from collections.abc import Iterable
from datetime import date, datetime
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, HttpUrl, model_validator, AfterValidator


class Wire(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, serialize_by_alias=True,
                              validate_by_name=True, strict=True)


Id = Annotated[str, Field(min_length=1, max_length=128)]
Ids = Annotated[list[Id], Field(min_length=1, max_length=256)]
UInt = Annotated[int, Field(ge=0, le=9007199254740991)]
Seed = Annotated[int, Field(ge=0, le=2147483647)]
Positive = Annotated[float, Field(gt=0)]
Nonnegative = Annotated[float, Field(ge=0)]
Ratio = Annotated[float, Field(ge=0, le=1)]
VehicleClass = Literal["passenger", "truck", "bus"]
Quality = Literal["observed", "estimated", "synthetic"]
TravelMode = Literal["walk", "bike", "bus", "car", "taxi"]
LayoutId = Literal["existing", "proposal"]
Point = Annotated[list[float], Field(min_length=3, max_length=3)]
Polyline = Annotated[list[Point], Field(min_length=2, max_length=10000)]


def _instant(v: str) -> str:
    if datetime.fromisoformat(v).tzinfo is None:
        raise ValueError("UTC offset required")
    return v


Speed = Annotated[int, Field(ge=0, le=120)]
Instant = Annotated[str, Field(pattern=r"^\d{4}-\d{2}-\d{2}T\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$"),
                    AfterValidator(_instant)]
Day = Annotated[str, Field(pattern=r"^\d{4}-\d{2}-\d{2}$"), AfterValidator(lambda v: date.fromisoformat(v).isoformat())]
Url = HttpUrl


class ProvenanceRecord(Wire):
    sourceUrl: Url | None
    dateRetrieved: Day
    sourcePeriod: Id
    location: str = Field(min_length=1, max_length=512)
    quality: Quality
    assumptions: list[Annotated[str, Field(max_length=2048)]] = Field(max_length=128)


class Lane(Wire):
    id: Id
    segmentId: Id
    centerline: Polyline
    widthM: Positive
    lengthM: Positive
    speedLimitMps: Positive
    allowedClasses: list[VehicleClass] = Field(min_length=1, max_length=3)
    nextLaneIds: list[Id] = Field(max_length=256)
    surface: Id
    bridge: bool


class RoadSegment(Wire):
    id: Id
    name: Id
    laneIds: Ids


class Portal(Wire):
    id: Id
    kind: Literal["entry", "exit"]
    laneIds: Ids


class Scenery(Wire):
    id: Id
    kind: Id
    footprint: Polyline
    heightM: Nonnegative


class RoadScene(Wire):
    version: Id
    originLatLon: list[float] = Field(min_length=2, max_length=2)
    metersPerUnit: Literal[1]
    roadSegments: list[RoadSegment] = Field(min_length=1, max_length=20000)
    lanes: list[Lane] = Field(min_length=1, max_length=50000)
    portals: list[Portal] = Field(min_length=2, max_length=512)
    scenery: list[Scenery] = Field(max_length=20000)

    @model_validator(mode="after")
    def origin_bounds(self) -> Self:
        lat, lon = self.originLatLon
        if abs(lat) > 90 or abs(lon) > 180:
            raise ValueError("Invalid WGS84 origin")
        return self


class VehicleState(Wire):
    id: Id
    vehicleClass: VehicleClass = Field(alias="class")
    laneId: Id
    x: float
    y: float
    yaw: float
    speedMps: Nonnegative
    lengthM: Positive


class LaneState(Wire):
    laneId: Id
    closed: bool
    meanSpeedMps: Nonnegative | None
    occupancy: Ratio
    densityVehPerKm: Nonnegative
    queued: UInt


class Metrics(Wire):
    windowSec: UInt
    entries: UInt
    exits: UInt
    completedTrips: UInt
    backlog: UInt
    meanTripSec: Nonnegative | None
    meanDelaySec: Nonnegative | None
    meanSpeedMps: Nonnegative | None
    maxQueueVeh: UInt
    throughputVehPerHour: Nonnegative | None


Obstacle = Literal["LANE_CLOSURE", "TRUCK_ROLLOVER", "FALLEN_TREE", "AIRCRAFT_OBSTRUCTION"]


class SimulationEvent(Wire):
    id: Id
    type: Obstacle | Literal["HARD_BRAKE", "CLEAR"]
    startSimTime: UInt
    durationSec: UInt = Field(le=86400)
    affectedLaneIds: Ids
    severity: Ratio
    seed: Seed
    fictional: bool
    provenance: ProvenanceRecord
    vehicleId: Id | None = Field(default=None, exclude_if=lambda v: v is None)

    @model_validator(mode="after")
    def check_target(self) -> Self:
        if self.type == "AIRCRAFT_OBSTRUCTION" and not self.fictional:
            raise ValueError("Aircraft obstructions are fictional")
        if self.type == "HARD_BRAKE" and not self.vehicleId:
            raise ValueError("Vehicle required")
        return self


ContentHash = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
LaneIndex = Annotated[int, Field(ge=0, le=11)]
LaneCount = Annotated[int, Field(ge=1, le=12)]
Endpoint = Literal["start", "end"]
WideningSide = Literal["left", "right", "center"]


def _unique_classes(classes: list[VehicleClass]) -> list[VehicleClass]:
    if len(set(classes)) != len(classes):
        raise ValueError("Duplicate vehicle class")
    return classes


RoadClasses = Annotated[list[VehicleClass], Field(min_length=1, max_length=3),
                        AfterValidator(_unique_classes)]


class RoadGeometry(Wire):
    shape: Literal["straight", "curved"]
    controlPoints: list[Point] = Field(min_length=2, max_length=128)


class AddRoad(RoadGeometry):
    type: Literal["addRoad"]
    roadId: Id
    laneCount: LaneCount
    speedLimitMps: Positive
    allowedClasses: RoadClasses


class EndpointTarget(Wire):
    kind: Literal["endpoint"]
    endpoint: Endpoint


class MidRoadTarget(Wire):
    kind: Literal["mid"]
    distanceM: Positive


class LaneJoin(Wire):
    roadLane: LaneIndex
    targetLane: LaneIndex


class AttachRoad(Wire):
    type: Literal["attachRoad"]
    roadId: Id
    endpoint: Endpoint
    targetRoadId: Id
    target: Annotated[EndpointTarget | MidRoadTarget, Field(discriminator="kind")]
    laneJoins: list[LaneJoin] = Field(min_length=1, max_length=144)
    join: Literal["existing", "own_lane"]


class DeleteRoad(Wire):
    type: Literal["deleteRoad"]
    roadId: Id


class SetRoad(Wire):
    type: Literal["setRoad"]
    roadId: Id
    laneCount: LaneCount = Field(default=None, exclude_if=lambda v: v is None)
    speedLimitMps: Positive = Field(default=None, exclude_if=lambda v: v is None)
    allowedClasses: RoadClasses = Field(default=None, exclude_if=lambda v: v is None)
    wideningSide: WideningSide = Field(default=None, exclude_if=lambda v: v is None)

    @model_validator(mode="after")
    def check_properties(self) -> Self:
        if (self.laneCount is not None and self.wideningSide is None or
                self.laneCount is None and self.speedLimitMps is None and self.allowedClasses is None):
            raise ValueError("Provide a road property and a widening side for lane count changes")
        return self


class ReshapeRoad(RoadGeometry):
    type: Literal["reshapeRoad"]
    roadId: Id


class LogicalLane(Wire):
    roadId: Id
    laneIndex: LaneIndex


class SetConnection(Wire):
    type: Literal["setConnection"]
    fromLane: LogicalLane = Field(alias="from")
    toLane: LogicalLane = Field(alias="to")
    action: Literal["add", "remove"]


DesignEdit = Annotated[AddRoad | AttachRoad | DeleteRoad | SetRoad | ReshapeRoad | SetConnection,
                       Field(discriminator="type")]


class DesignRevision(Wire):
    formatVersion: Literal[1]
    designId: Id
    revisionId: Id
    parentRevisionId: Id | None
    baseSceneId: Id
    baseSceneVersion: Id
    edits: list[DesignEdit] = Field(max_length=256)


SplitLineage = dict[Id, Annotated[list[Id], Field(min_length=2, max_length=256)]]


class BuildDiagnostic(Wire):
    code: Id
    severity: Literal["warning", "error"]
    message: str = Field(min_length=1, max_length=2048)
    revisionId: Id
    roadId: Id = Field(default=None, exclude_if=lambda v: v is None)
    location: Point = Field(default=None, exclude_if=lambda v: v is None)


def validate_design_references(design: DesignRevision, base_road_ids: Iterable[str]) -> list[BuildDiagnostic]:
    used = set(base_road_ids)
    active = used.copy()
    diagnostics = []

    for number, edit in enumerate(design.edits, 1):
        def error(code, road_id, reason):
            diagnostics.append(BuildDiagnostic(code=code, severity="error", revisionId=design.revisionId,
                                               roadId=road_id, message=f'Edit {number}: road "{road_id}" {reason}.'))

        if isinstance(edit, AddRoad):
            if edit.roadId in used:
                error("DUPLICATE_ROAD", edit.roadId, "already has an assigned ID")
            else:
                used.add(edit.roadId)
                active.add(edit.roadId)
            continue
        if isinstance(edit, SetConnection):
            roads = (edit.fromLane.roadId, edit.toLane.roadId)
        elif isinstance(edit, AttachRoad):
            roads = (edit.roadId, edit.targetRoadId)
        else:
            roads = (edit.roadId,)
        for road_id in dict.fromkeys(roads):
            if road_id not in active:
                error("UNKNOWN_ROAD", road_id, "is unavailable")
        if isinstance(edit, DeleteRoad):
            active.discard(edit.roadId)
    return diagnostics


class CompiledBundleReference(Wire):
    bundleId: ContentHash
    designId: Id
    revisionId: Id
    sceneVersion: Id
    portalMap: dict[Id, Annotated[list[Id], Field(max_length=256)]]
    roadLaneMap: dict[Id, Ids]
    splitLineage: SplitLineage
    compilerVersion: Id
    compilerOptions: list[Annotated[str, Field(min_length=1, max_length=512)]] = Field(max_length=128)
    diagnostics: list[BuildDiagnostic] = Field(max_length=512)


class Movement(Wire):
    origin: Id
    destination: Id


class MovementTotals(Wire):
    requested: UInt
    due: UInt
    unreachable: UInt
    waiting: UInt
    traveling: UInt
    completed: UInt
    removed: UInt
    admitted: UInt

    @model_validator(mode="after")
    def reconcile(self) -> Self:
        if (self.due > self.requested or
                self.due != self.unreachable + self.waiting + self.traveling + self.completed + self.removed or
                not self.traveling + self.completed <= self.admitted <= self.traveling + self.completed + self.removed):
            raise ValueError("Movement counts do not reconcile")
        return self


class MovementCounts(MovementTotals, Movement):
    pass


class MovementGroup(Wire):
    id: Id
    movements: list[Movement] = Field(min_length=1, max_length=512)


class ObjectiveCondition(Wire):
    id: Id
    movementGroupId: Id
    metric: Literal["completed", "unreachable"]
    operator: Literal["gte", "lte"]
    required: UInt


class ObjectiveProgress(ObjectiveCondition):
    observed: UInt
    state: Literal["pending", "met", "missed"]


class TestDefinition(Wire):
    id: Id
    version: Id
    sceneId: Id
    startTimeISO: Instant
    seed: Seed
    warmupSec: UInt = Field(le=86400)
    measureSec: UInt = Field(ge=1, le=86400)
    cutoffSec: UInt = Field(ge=1, le=86400)
    routingPolicy: Literal["fastest"]
    movementGroups: list[MovementGroup] = Field(max_length=128)
    objectives: list[ObjectiveCondition] = Field(max_length=128)

    @model_validator(mode="after")
    def check_test(self) -> Self:
        if self.warmupSec + self.measureSec > self.cutoffSec:
            raise ValueError("Measurement window exceeds cutoff")
        groups = {group.id for group in self.movementGroups}
        if (len(groups) != len(self.movementGroups) or len({o.id for o in self.objectives}) != len(self.objectives)
                or any(o.movementGroupId not in groups for o in self.objectives)):
            raise ValueError("Invalid objective or movement group ID")
        return self


class TrafficAlert(Wire):
    id: Id
    kind: Literal["queue", "spillback", "entrance_backlog", "unreachable"]
    laneIds: list[Id] = Field(max_length=256)
    portalId: Id = Field(default=None, exclude_if=lambda v: v is None)
    movement: Movement = Field(default=None, exclude_if=lambda v: v is None)
    vehicleClass: VehicleClass = Field(default=None, exclude_if=lambda v: v is None)
    location: Point
    bundleId: ContentHash
    onsetSec: UInt
    clearedSec: UInt | None
    durationSec: UInt
    peak: Nonnegative
    state: Literal["active", "cleared"]
    title: Id = Field(default=None, exclude_if=lambda v: v is None)
    detail: str = Field(default=None, min_length=1, max_length=512, exclude_if=lambda v: v is None)
    count: UInt = Field(default=None, exclude_if=lambda v: v is None)
    trend: Literal["growing", "steady", "shrinking"] = Field(default=None, exclude_if=lambda v: v is None)
    tail: Point = Field(default=None, exclude_if=lambda v: v is None)
    movements: list[Movement] = Field(default=None, exclude_if=lambda v: v is None)

    @model_validator(mode="after")
    def check_clock(self) -> Self:
        if (self.clearedSec is not None if self.state == "active"
                else self.clearedSec != self.onsetSec + self.durationSec):
            raise ValueError("Invalid alert clock")
        return self


class RunReport(Wire):
    test: TestDefinition
    bundle: CompiledBundleReference
    seed: Seed
    scheduleHash: ContentHash
    status: Literal["partial", "complete"]
    simSec: UInt
    totals: MovementTotals
    movements: list[MovementCounts] = Field(max_length=65536)
    alerts: list[TrafficAlert] = Field(max_length=65536)
    objectiveResults: list[ObjectiveProgress] = Field(max_length=128)

    @model_validator(mode="after")
    def check_objectives(self) -> Self:
        expected = {condition.id: condition.model_dump() for condition in self.test.objectives}
        actual = {result.id: result.model_dump(exclude={"observed", "state"})
                  for result in self.objectiveResults}
        if actual != expected or len(actual) != len(self.objectiveResults):
            raise ValueError("A report must include the observed and required value for every objective condition")
        return self



class Cyclist(Wire):
    id: Id
    x: float
    y: float
    yaw: float
    speedMps: Nonnegative


# [id, east, north, yaw], front center. There can be a thousand, so they are kept short.
Walker = tuple[Id, float, float, float]


class SignalState(Wire):
    """G or g is go (g must yield), y is clearing, r is stop. `id` names a `signal:` scenery item."""
    id: Id
    state: Literal["G", "g", "y", "r"]


class ModeProgress(Wire):
    """So far, for trips requested since the measured hour began."""
    mode: TravelMode
    requested: UInt
    arrived: UInt
    waitingToEnter: UInt
    meanTripSec: Nonnegative | None
    meanCrossingWaitSec: Nonnegative | None


class SimulationSnapshot(Wire):
    scenarioId: Id
    simTimeISO: Instant
    simSec: UInt
    speedTarget: Speed
    catchingUp: bool
    vehicles: list[VehicleState] = Field(max_length=5000)
    laneState: list[LaneState] = Field(max_length=50000)
    metrics: Metrics
    events: list[SimulationEvent] = Field(max_length=128)
    movements: list[MovementCounts] = Field(default=None, max_length=65536, exclude_if=lambda v: v is None)
    alerts: list[TrafficAlert] = Field(default=None, max_length=65536, exclude_if=lambda v: v is None)
    objectiveProgress: list[ObjectiveProgress] = Field(default=None, max_length=128, exclude_if=lambda v: v is None)
    walkers: list[Walker] = Field(default=None, max_length=5000, exclude_if=lambda v: v is None)
    cyclists: list[Cyclist] = Field(default=None, max_length=5000, exclude_if=lambda v: v is None)
    signals: list[SignalState] = Field(default=None, max_length=512, exclude_if=lambda v: v is None)
    modes: list[ModeProgress] = Field(default=None, max_length=5, exclude_if=lambda v: v is None)


class ExperimentDefinition(Wire):
    baseScenarioId: Id
    seed: Seed
    odScheduleHash: str = Field(pattern=r"^[a-f0-9]{64}$")
    changes: list[SimulationEvent] = Field(max_length=128)
    forkSimSec: UInt


class AdvancePayload(Wire):
    simSec: UInt


class SpeedPayload(Wire):
    speedTarget: Speed


class LanePayload(Wire):
    laneId: Id
    durationSec: int = Field(ge=1, le=86400)


class BrakePayload(Wire):
    vehicleId: Id
    durationSec: int = Field(ge=1, le=30)


class ClearPayload(Wire):
    eventId: Id | None = Field(default=None, exclude_if=lambda v: v is None)


class SimulationCommand(Wire):
    commandId: Id
    scenarioId: Id
    issuedAt: Instant
    type: Obstacle | Literal["SET_SPEED", "HARD_BRAKE", "CLEAR", "ADVANCE_TO"]
    payload: SpeedPayload | LanePayload | BrakePayload | ClearPayload | AdvancePayload

    @model_validator(mode="after")
    def match_payload(self) -> Self:
        expected = {"SET_SPEED": SpeedPayload, "HARD_BRAKE": BrakePayload,
                    "CLEAR": ClearPayload, "ADVANCE_TO": AdvancePayload}.get(self.type, LanePayload)
        if not isinstance(self.payload, expected):
            raise ValueError("Payload does not match command")
        return self


class SceneWindow(Wire):
    startTimeISO: Instant
    durationSec: UInt = Field(ge=1)
    openSec: UInt


class SceneSummary(Wire):
    id: Id
    name: Id
    version: Id
    quality: Quality
    layouts: list[LayoutId] = Field(default=None, min_length=2, max_length=2, exclude_if=lambda v: v is None)
    window: SceneWindow = Field(default=None, exclude_if=lambda v: v is None)


class SessionRequest(Wire):
    sceneId: Id
    seed: Seed
    startTimeISO: Instant
    speedTarget: Speed
    compare: bool = Field(default=False, exclude_if=lambda v: not v)
    layout: LayoutId = Field(default=None, exclude_if=lambda v: v is None)
    bundleId: ContentHash = Field(default=None, exclude_if=lambda v: v is None)
    referenceBundleId: ContentHash = Field(default=None, exclude_if=lambda v: v is None)
    testId: Id = Field(default=None, exclude_if=lambda v: v is None)


class SessionInfo(Wire):
    scenarioId: Id
    sceneId: Id
    sceneVersion: Id
    baselineId: Id | None = Field(default=None, exclude_if=lambda v: v is None)
    layout: LayoutId = Field(default=None, exclude_if=lambda v: v is None)
    odScheduleHash: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$", exclude_if=lambda v: v is None)
    demandQuality: Quality | None = Field(default=None, exclude_if=lambda v: v is None)
    bundleId: ContentHash = Field(default=None, exclude_if=lambda v: v is None)
    referenceBundleId: ContentHash = Field(default=None, exclude_if=lambda v: v is None)
    referenceSceneVersion: Id = Field(default=None, exclude_if=lambda v: v is None)


class CommandAck(Wire):
    commandId: Id
    appliedAtSimSec: UInt


class TripRelease(Wire):
    model_config = ConfigDict(frozen=True)
    id: Id
    departSec: UInt
    vehicleClass: VehicleClass = Field(alias="class")
    fromPortalId: Id
    toPortalId: Id


class TrafficEvidence(Wire):
    id: Id
    sourceName: str = Field(min_length=1, max_length=256)
    sourceUrl: HttpUrl
    sourceYear: int = Field(ge=1900, le=9999)
    retrievedAt: Instant
    retrievedWith: Literal['string'] | None
    quality: Quality
    metric: Literal['AADT', 'peak_hour_volume', 'hourly_count', 'speed']
    value: Nonnegative
    units: str = Field(min_length=1, max_length=128)
    direction: str = Field(default=None, max_length=128, exclude_if=lambda v: v is None)
    segment: str = Field(default=None, max_length=512, exclude_if=lambda v: v is None)
    evidenceNote: str = Field(max_length=4096)


class TrafficProfileInfo(Wire):
    roadId: Id
    roadName: str = Field(min_length=1, max_length=256)
    profileId: Id
    basis: Literal['calibrated', 'illustrative']
    metricLabel: str = Field(min_length=1, max_length=128)
    scope: str = Field(min_length=1, max_length=1024)
    weekdayHourlyVehPerHour: list[Nonnegative] = Field(min_length=24, max_length=24)
    weekendHourlyVehPerHour: list[Nonnegative] = Field(min_length=24, max_length=24)
    assumptions: list[Annotated[str, Field(max_length=4096)]] = Field(max_length=128)
    evidence: list[TrafficEvidence] = Field(max_length=2)
    retrievedAt: Instant | None
    modelFingerprint: ContentHash
