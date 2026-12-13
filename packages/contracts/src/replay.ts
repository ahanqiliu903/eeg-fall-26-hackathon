import { z } from 'zod'
import { id, instant, nonnegative, point, positive, uint } from './primitives'
import { ContentHash } from './construction'

// Fifth Avenue replays. Files recorded offline by tools/fifth and played without a server.
// Coordinates are [east, north, elevation] in meters, as on the live wire. See docs/fifth/FORMATS.md.
export const travelMode = z.enum(['walk', 'bike', 'bus', 'car', 'taxi'])
export type TravelMode = z.infer<typeof travelMode>
export const layoutId = z.enum(['existing', 'proposal'])
export type LayoutId = z.infer<typeof layoutId>
const basis = z.enum(['observed', 'city_proposal', 'derived', 'assumed'])
const text = z.string().min(1).max(2048)

export const Assumption = z.strictObject({
  id, text, affects: z.array(id).max(64), basis: z.enum(['derived', 'assumed']), sourceUrl: z.httpUrl().nullable(),
})
export type Assumption = z.infer<typeof Assumption>

export const StreetLayout = z.strictObject({
  format: z.literal(1), layout: layoutId, originLatLon: z.tuple([z.number(), z.number()]),
  networkSha256: ContentHash, signalsSha256: ContentHash,
  // Flat areas to draw. Later ones lie on top. `walkable` areas are exactly where the simulation lets people walk.
  surfaces: z.array(z.strictObject({
    id, kind: z.enum(['roadway', 'lane', 'bus_lane', 'bike_lane', 'sidewalk', 'furnishing', 'crossing']),
    outline: z.array(point).min(3).max(2000), walkable: z.boolean(), basis,
  })).min(1).max(5000),
  // A head shows one character per moment: G or g for go (g must yield), y for clearing, r for stop.
  signalHeads: z.array(z.strictObject({
    id, intersectionId: id, kind: z.enum(['vehicle', 'bike', 'walk']), movementIds: z.array(id).min(1).max(64),
    position: point, yaw: z.number(),
  })).max(512),
  stops: z.array(z.strictObject({ id, name: text, position: point, lengthM: positive, basis })).max(64),
  widths: z.array(z.strictObject({ id, label: text, meters: positive, basis })).max(64),
})
export type StreetLayout = z.infer<typeof StreetLayout>

const series = z.array(z.int())
export const ReplayActor = z.strictObject({
  id, mode: travelMode, lengthM: positive, widthM: positive, route: z.string().max(64).nullable(),
  // First second on the street, relative to `startSec`. One sample each `stepSec` from there.
  start: uint,
  // Centimeters, front center. The first value is absolute, the rest are changes.
  x: series, y: series,
  // Whole degrees counterclockwise from east, stored the same way.
  yaw: series,
})
export type ReplayActor = z.infer<typeof ReplayActor>
export const StreetReplay = z.strictObject({
  format: z.literal(1), layout: layoutId, demandSha256: ContentHash, networkSha256: ContentHash, signalsSha256: ContentHash,
  startSec: uint, durationSec: positive, stepSec: positive,
  // Changes only: [second after startSec, state]. The first entry is at 0.
  signals: z.record(id, z.array(z.tuple([uint, z.enum(['G', 'g', 'y', 'r'])])).min(1)),
  actors: z.array(ReplayActor).max(20000),
})
export type StreetReplay = z.infer<typeof StreetReplay>

const value = z.strictObject({ value: z.number().nullable(), n: uint, spread: z.tuple([z.number(), z.number()]).nullable() })
export const PairedResult = z.strictObject({
  id, mode: travelMode, kind: z.enum(['design_fact', 'simulated']), label: text, unit: z.enum(['s', 'm', 'ft', 'count']),
  statistic: z.enum(['median', 'mean', 'max', 'total', 'fixed']), existing: value, proposal: value,
  difference: z.number().nullable(),
  // `matched` counts the travelers who finished in both layouts. Window is in seconds since the run began.
  matched: uint.nullable(), windowSec: z.tuple([uint, uint]).nullable(),
  seeds: uint, status: z.enum(['design', 'illustrative', 'checked']), assumptionIds: z.array(id).max(16),
})
export type PairedResult = z.infer<typeof PairedResult>
export const TripLedger = z.strictObject({
  mode: travelMode, requested: uint, arrived: uint, active: uint, waitingToEnter: uint, unroutable: uint, removed: uint,
}).refine(t => t.requested === t.arrived + t.active + t.waitingToEnter + t.unroutable + t.removed, 'Trips do not add up')
export type TripLedger = z.infer<typeof TripLedger>

const run = z.strictObject({
  layoutFile: z.string().regex(/^[\w.-]+$/), replayFile: z.string().regex(/^[\w.-]+$/),
  demandSha256: ContentHash, networkSha256: ContentHash, signalsSha256: ContentHash,
  layoutFileSha256: ContentHash, replayFileSha256: ContentHash,
  ledger: z.array(TripLedger).min(1).max(5), exceptions: z.strictObject({ teleports: uint, collisions: uint, emergencyStops: uint }),
})
export const ReplayManifest = z.strictObject({
  format: z.literal(1), id, extent: text, demandBasis: z.enum(['estimated', 'illustrative']),
  clockStartISO: instant, sumoVersion: id, exporterVersion: id, seed: uint,
  warmupSec: uint, measuredSec: z.tuple([uint, uint]), cutoffSec: uint,
  view: z.strictObject({ intersectionId: id, name: text, camera: point, target: point }),
  layouts: z.strictObject({ existing: run, proposal: run }),
  results: z.array(PairedResult).max(64), assumptions: z.array(Assumption).max(128),
}).refine(m => m.layouts.existing.demandSha256 === m.layouts.proposal.demandSha256, 'The two runs used different trips')
export type ReplayManifest = z.infer<typeof ReplayManifest>

/** Running totals of a stored series. */
export function unpack(values: readonly number[]): number[] {
  let sum = 0
  return values.map(v => (sum += v))
}
