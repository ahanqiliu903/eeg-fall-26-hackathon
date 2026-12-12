"""Wire v1. Mirrored by @interstate/contracts. Use model_dump(mode="json")."""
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
Point = Annotated[list[float], Field(min_length=3, max_length=3)]
Polyline = Annotated[list[Point], Field(min_length=2, max_length=10000)]


def _speed(v: int) -> int:
    if v not in (0, 1, 60, 120):
        raise ValueError("Invalid wall-clock multiplier")
    return v


def _instant(v: str) -> str:
    if datetime.fromisoformat(v).tzinfo is None:
        raise ValueError("UTC offset required")
    return v


Speed = Annotated[UInt, AfterValidator(_speed)]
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


class ExperimentDefinition(Wire):
    baseScenarioId: Id
    seed: Seed
    odScheduleHash: str = Field(pattern=r"^[a-f0-9]{64}$")
    changes: list[SimulationEvent] = Field(max_length=128)
    forkSimSec: UInt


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
    type: Obstacle | Literal["SET_SPEED", "HARD_BRAKE", "CLEAR"]
    payload: SpeedPayload | LanePayload | BrakePayload | ClearPayload

    @model_validator(mode="after")
    def match_payload(self) -> Self:
        expected = {"SET_SPEED": SpeedPayload, "HARD_BRAKE": BrakePayload,
                    "CLEAR": ClearPayload}.get(self.type, LanePayload)
        if not isinstance(self.payload, expected):
            raise ValueError("Payload does not match command")
        return self


class SceneSummary(Wire):
    id: Id
    name: Id
    version: Id
    quality: Quality


class SessionRequest(Wire):
    sceneId: Id
    seed: Seed
    startTimeISO: Instant
    speedTarget: Speed
    compare: bool = Field(default=False, exclude_if=lambda v: not v)


class SessionInfo(Wire):
    scenarioId: Id
    sceneId: Id
    sceneVersion: Id
    baselineId: Id | None = Field(default=None, exclude_if=lambda v: v is None)
    odScheduleHash: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$", exclude_if=lambda v: v is None)
    demandQuality: Quality | None = Field(default=None, exclude_if=lambda v: v is None)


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
