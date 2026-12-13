import { z } from 'zod'
import { id, ids, instant, nonnegative, point, positive, quality, seed, speed, uint, vehicleClass } from './primitives'
import { ContentHash, MovementCounts, ObjectiveProgress, TrafficAlert } from './construction'
import { layoutId, travelMode } from './replay'
export * from './construction'
export * from './replay'

// Wire v1. Local coordinates are [east, north, elevation] in meters.
// Yaw is radians counterclockwise from east. Vehicle positions are front centers.
export type VehicleClass = z.infer<typeof vehicleClass>
export type Point = z.infer<typeof point>

export const ProvenanceRecord = z.strictObject({
  sourceUrl: z.httpUrl().nullable(), dateRetrieved: z.iso.date(), sourcePeriod: id,
  location: z.string().min(1).max(512), quality,
  assumptions: z.array(z.string().max(2048)).max(128),
})
export type ProvenanceRecord = z.infer<typeof ProvenanceRecord>

export const Lane = z.strictObject({
  id, segmentId: id, centerline: z.array(point).min(2).max(10000),
  widthM: positive, lengthM: positive, speedLimitMps: positive,
  allowedClasses: z.array(vehicleClass).min(1).max(3), nextLaneIds: z.array(id).max(256),
  surface: id, bridge: z.boolean(),
})
export type Lane = z.infer<typeof Lane>
export const RoadScene = z.strictObject({
  version: id,
  originLatLon: z.tuple([z.number().min(-90).max(90), z.number().min(-180).max(180)]),
  metersPerUnit: z.literal(1),
  roadSegments: z.array(z.strictObject({ id, name: id, laneIds: ids })).min(1).max(20000),
  lanes: z.array(Lane).min(1).max(50000),
  portals: z.array(z.strictObject({ id, kind: z.enum(['entry','exit']), laneIds: ids })).min(2).max(512),
  scenery: z.array(z.strictObject({
    id, kind: id, footprint: z.array(point).min(2).max(10000), heightM: nonnegative,
  })).max(20000),
})
export type RoadScene = z.infer<typeof RoadScene>
export const VehicleState = z.strictObject({
  id, class: vehicleClass, laneId: id, x: z.number(), y: z.number(), yaw: z.number(),
  speedMps: nonnegative, lengthM: positive,
})
export type VehicleState = z.infer<typeof VehicleState>
export const LaneState = z.strictObject({
  laneId: id, closed: z.boolean(), meanSpeedMps: nonnegative.nullable(),
  occupancy: z.number().min(0).max(1), densityVehPerKm: nonnegative, queued: uint,
})
export type LaneState = z.infer<typeof LaneState>
export const Metrics = z.strictObject({
  windowSec: uint, entries: uint, exits: uint, completedTrips: uint, backlog: uint,
  meanTripSec: nonnegative.nullable(), meanDelaySec: nonnegative.nullable(),
  meanSpeedMps: nonnegative.nullable(), maxQueueVeh: uint, throughputVehPerHour: nonnegative.nullable(),
})
export type Metrics = z.infer<typeof Metrics>

const eventKind = z.enum(['LANE_CLOSURE','TRUCK_ROLLOVER','HARD_BRAKE','FALLEN_TREE','AIRCRAFT_OBSTRUCTION','CLEAR'])
export const SimulationEvent = z.strictObject({
  id, type: eventKind, startSimTime: uint, durationSec: uint.max(86400),
  affectedLaneIds: ids, severity: z.number().min(0).max(1), seed,
  fictional: z.boolean(), provenance: ProvenanceRecord, vehicleId: id.optional(),
}).refine(e => e.type !== 'AIRCRAFT_OBSTRUCTION' || e.fictional)
  .refine(e => e.type !== 'HARD_BRAKE' || e.vehicleId !== undefined)
export type SimulationEvent = z.infer<typeof SimulationEvent>
// City streets also carry people on foot, bicycles and signals. Only roads that have them send these.
export const Cyclist = z.strictObject({ id, x: z.number(), y: z.number(), yaw: z.number(), speedMps: nonnegative })
export type Cyclist = z.infer<typeof Cyclist>
/** [id, east, north, yaw], front center. There can be a thousand, so they are kept short. */
export const Walker = z.tuple([id, z.number(), z.number(), z.number()])
export type Walker = z.infer<typeof Walker>
/** G or g is go (g must yield), y is clearing, r is stop. `id` names a `signal:` scenery item. */
export const SignalState = z.strictObject({ id, state: z.enum(['G', 'g', 'y', 'r']) })
export type SignalState = z.infer<typeof SignalState>
/** So far, for trips requested since the measured hour began. Means are null until somebody finishes. */
export const ModeProgress = z.strictObject({
  mode: travelMode, requested: uint, arrived: uint, waitingToEnter: uint,
  meanTripSec: nonnegative.nullable(), meanCrossingWaitSec: nonnegative.nullable(),
})
export type ModeProgress = z.infer<typeof ModeProgress>
export const SimulationSnapshot = z.strictObject({
  scenarioId: id, simTimeISO: instant, simSec: uint, speedTarget: speed,
  catchingUp: z.boolean(), vehicles: z.array(VehicleState).max(5000),
  laneState: z.array(LaneState).max(50000), metrics: Metrics, events: z.array(SimulationEvent).max(128),
  movements: z.array(MovementCounts).max(65536).optional(), alerts: z.array(TrafficAlert).max(65536).optional(),
  objectiveProgress: z.array(ObjectiveProgress).max(128).optional(),
  walkers: z.array(Walker).max(5000).optional(), cyclists: z.array(Cyclist).max(5000).optional(),
  signals: z.array(SignalState).max(512).optional(), modes: z.array(ModeProgress).max(5).optional(),
})
export type SimulationSnapshot = z.infer<typeof SimulationSnapshot>
export const ExperimentDefinition = z.strictObject({
  baseScenarioId: id, seed, odScheduleHash: z.string().regex(/^[a-f0-9]{64}$/),
  changes: z.array(SimulationEvent).max(128), forkSimSec: uint,
})
export type ExperimentDefinition = z.infer<typeof ExperimentDefinition>

// Session id is also the scenario id. Commands are applied by the server.
const envelope = { commandId: id, scenarioId: id, issuedAt: instant }
const durationSec = uint.min(1).max(86400)
export const SimulationCommand = z.discriminatedUnion('type', [
  z.strictObject({ ...envelope, type: z.literal('ADVANCE_TO'), payload: z.strictObject({ simSec: uint }) }),
  z.strictObject({ ...envelope, type: z.literal('SET_SPEED'), payload: z.strictObject({ speedTarget: speed }) }),
  z.strictObject({ ...envelope, type: z.enum(['LANE_CLOSURE','TRUCK_ROLLOVER','FALLEN_TREE','AIRCRAFT_OBSTRUCTION']),
    payload: z.strictObject({ laneId: id, durationSec }) }),
  z.strictObject({ ...envelope, type: z.literal('HARD_BRAKE'),
    payload: z.strictObject({ vehicleId: id, durationSec: durationSec.max(30) }) }),
  z.strictObject({ ...envelope, type: z.literal('CLEAR'), payload: z.strictObject({ eventId: id.optional() }) }),
])
export type SimulationCommand = z.infer<typeof SimulationCommand>
type Input<T> = T extends unknown ? Omit<T, keyof typeof envelope> : never
export type CommandInput = Input<SimulationCommand>

/** `layouts`: the road exists in these versions and a comparison shows one beside the other.
 * `window`: its only prepared period. `openSec` is where a visitor should join, after the warm-up. */
export const SceneSummary = z.strictObject({
  id, name: id, version: id, quality, layouts: z.array(layoutId).min(2).max(2).optional(),
  window: z.strictObject({ startTimeISO: instant, durationSec: uint.min(1), openSec: uint }).optional(),
})
export type SceneSummary = z.infer<typeof SceneSummary>
export const SessionRequest = z.strictObject({
  sceneId: id, seed, startTimeISO: instant, speedTarget: speed, compare: z.boolean().optional(),
  layout: layoutId.optional(), bundleId: ContentHash.optional(), referenceBundleId: ContentHash.optional(), testId: id.optional(),
})
export type SessionRequest = z.infer<typeof SessionRequest>
export const SessionInfo = z.strictObject({
  scenarioId: id, sceneId: id, sceneVersion: id, baselineId: id.optional(), layout: layoutId.optional(),
  odScheduleHash: z.string().regex(/^[a-f0-9]{64}$/).optional(), demandQuality: quality.optional(),
  bundleId: ContentHash.optional(), referenceBundleId: ContentHash.optional(), referenceSceneVersion: id.optional(),
})
export type SessionInfo = z.infer<typeof SessionInfo>
export const CommandAck = z.strictObject({ commandId: id, appliedAtSimSec: uint })
export type CommandAck = z.infer<typeof CommandAck>
export const TripRelease = z.strictObject({
  id, departSec: uint, class: vehicleClass, fromPortalId: id, toPortalId: id,
})
export type TripRelease = z.infer<typeof TripRelease>

export const TrafficEvidence = z.strictObject({
  id, sourceName: z.string().min(1).max(256), sourceUrl: z.httpUrl(),
  sourceYear: z.int().min(1900).max(9999), retrievedAt: instant,
  retrievedWith: z.enum(['string']).nullable(), quality,
  metric: z.enum(['AADT', 'peak_hour_volume', 'hourly_count', 'speed']),
  value: nonnegative, units: z.string().min(1).max(128),
  direction: z.string().max(128).optional(), segment: z.string().max(512).optional(),
  evidenceNote: z.string().max(4096),
})
export type TrafficEvidence = z.infer<typeof TrafficEvidence>
export const TrafficProfileInfo = z.strictObject({
  roadId: id, roadName: z.string().min(1).max(256), profileId: id,
  basis: z.enum(['calibrated', 'illustrative']),
  metricLabel: z.string().min(1).max(128), scope: z.string().min(1).max(1024),
  weekdayHourlyVehPerHour: z.array(nonnegative).length(24),
  weekendHourlyVehPerHour: z.array(nonnegative).length(24),
  assumptions: z.array(z.string().max(4096)).max(128),
  evidence: z.array(TrafficEvidence).max(2), retrievedAt: instant.nullable(),
  modelFingerprint: ContentHash,
})
export type TrafficProfileInfo = z.infer<typeof TrafficProfileInfo>
