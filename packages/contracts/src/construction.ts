import { z } from 'zod'
import { id, ids, instant, nonnegative, point, positive, seed, uint, vehicleClass } from './primitives'

export const ContentHash = z.string().regex(/^[a-f0-9]{64}$/)
const lanes = uint.min(1).max(12)
const lane = uint.max(11)
const classes = z.array(vehicleClass).min(1).max(3).refine(a => new Set(a).size === a.length)
const side = z.enum(['left', 'right', 'center'])
const endpoint = z.enum(['start', 'end'])
const geometry = {
  shape: z.enum(['straight', 'curved']),
  controlPoints: z.array(point).min(2).max(128),
}
export const LogicalLane = z.strictObject({ roadId: id, laneIndex: lane })
export type LogicalLane = z.infer<typeof LogicalLane>

export const AttachRoad = z.strictObject({
  type: z.literal('attachRoad'),
  roadId: id,
  endpoint,
  targetRoadId: id,
  target: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('endpoint'), endpoint }),
    z.strictObject({ kind: z.literal('mid'), distanceM: positive }),
  ]),
  laneJoins: z.array(z.strictObject({ roadLane: lane, targetLane: lane })).min(1).max(144),
  join: z.enum(['existing', 'own_lane']),
})
export type AttachRoad = z.infer<typeof AttachRoad>

export const DesignEdit = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('addRoad'), roadId: id, ...geometry,
    laneCount: lanes, speedLimitMps: positive, allowedClasses: classes }),
  AttachRoad,
  z.strictObject({ type: z.literal('deleteRoad'), roadId: id }),
  z.strictObject({ type: z.literal('setRoad'), roadId: id, laneCount: lanes.optional(),
    speedLimitMps: positive.optional(), allowedClasses: classes.optional(), wideningSide: side.optional(),
  }).refine(e => (e.laneCount === undefined || e.wideningSide !== undefined) &&
    (e.laneCount !== undefined || e.speedLimitMps !== undefined || e.allowedClasses !== undefined),
  'Provide a road property and a widening side for lane count changes'),
  z.strictObject({ type: z.literal('reshapeRoad'), roadId: id, ...geometry }),
  z.strictObject({ type: z.literal('setConnection'), from: LogicalLane, to: LogicalLane,
    action: z.enum(['add', 'remove']) }),
])
export type DesignEdit = z.infer<typeof DesignEdit>
export const DesignRevision = z.strictObject({
  formatVersion: z.literal(1), designId: id, revisionId: id, parentRevisionId: id.nullable(),
  baseSceneId: id, baseSceneVersion: id, edits: z.array(DesignEdit).max(256),
})
export type DesignRevision = z.infer<typeof DesignRevision>

export const SplitLineage = z.record(id, z.array(id).min(2).max(256))
export type SplitLineage = z.infer<typeof SplitLineage>
export const BuildDiagnostic = z.strictObject({
  code: id, severity: z.enum(['warning', 'error']), message: z.string().min(1).max(2048),
  revisionId: id, roadId: id.optional(), location: point.optional(),
})
export type BuildDiagnostic = z.infer<typeof BuildDiagnostic>

export function validateDesignReferences(design: DesignRevision, baseRoadIds: Iterable<string>): BuildDiagnostic[] {
  const used = new Set(baseRoadIds)
  const active = new Set(used)
  const diagnostics: BuildDiagnostic[] = []
  const error = (code: string, roadId: string, index: number, reason: string) => {
    diagnostics.push({ code, roadId, revisionId: design.revisionId, severity: 'error',
      message: `Edit ${index + 1}: road "${roadId}" ${reason}.` })
  }
  design.edits.forEach((edit, index) => {
    if (edit.type === 'addRoad') {
      if (used.has(edit.roadId)) error('DUPLICATE_ROAD', edit.roadId, index, 'already has an assigned ID')
      else {
        used.add(edit.roadId)
        active.add(edit.roadId)
      }
      return
    }
    const roads = edit.type === 'setConnection' ? [edit.from.roadId, edit.to.roadId] :
      edit.type === 'attachRoad' ? [edit.roadId, edit.targetRoadId] : [edit.roadId]
    for (const roadId of new Set(roads)) {
      if (!active.has(roadId)) error('UNKNOWN_ROAD', roadId, index, 'is unavailable')
    }
    if (edit.type === 'deleteRoad') active.delete(edit.roadId)
  })
  return diagnostics
}

export const CompiledBundleReference = z.strictObject({
  bundleId: ContentHash, designId: id, revisionId: id, sceneVersion: id,
  portalMap: z.record(id, z.array(id).max(256)),
  roadLaneMap: z.record(id, ids), splitLineage: SplitLineage,
  compilerVersion: id, compilerOptions: z.array(z.string().min(1).max(512)).max(128),
  diagnostics: z.array(BuildDiagnostic).max(512),
})
export type CompiledBundleReference = z.infer<typeof CompiledBundleReference>

export const Movement = z.strictObject({ origin: id, destination: id })
export type Movement = z.infer<typeof Movement>
const totals = {
  requested: uint, due: uint, unreachable: uint, waiting: uint, traveling: uint,
  completed: uint, removed: uint, admitted: uint,
}
function reconcile(t: z.infer<typeof totalsSchema>) {
  return t.due <= t.requested && t.due === t.unreachable + t.waiting + t.traveling + t.completed + t.removed &&
    t.admitted >= t.traveling + t.completed && t.admitted <= t.traveling + t.completed + t.removed
}
const totalsSchema = z.strictObject(totals)
export const MovementTotals = totalsSchema.refine(reconcile, 'Movement totals do not reconcile')
export type MovementTotals = z.infer<typeof MovementTotals>
export const MovementCounts = z.strictObject({ ...Movement.shape, ...totals })
  .refine(reconcile, 'Movement counts do not reconcile')
export type MovementCounts = z.infer<typeof MovementCounts>

const objectiveFields = {
  id, movementGroupId: id, metric: z.enum(['completed', 'unreachable']),
  operator: z.enum(['gte', 'lte']), required: uint,
}
export const ObjectiveCondition = z.strictObject(objectiveFields)
export type ObjectiveCondition = z.infer<typeof ObjectiveCondition>
export const ObjectiveProgress = z.strictObject({ ...objectiveFields, observed: uint,
  state: z.enum(['pending', 'met', 'missed']),
})
export type ObjectiveProgress = z.infer<typeof ObjectiveProgress>
export const TestDefinition = z.strictObject({
  id, version: id, sceneId: id, startTimeISO: instant, seed,
  warmupSec: uint.max(86400), measureSec: uint.min(1).max(86400), cutoffSec: uint.min(1).max(86400),
  routingPolicy: z.literal('fastest'),
  movementGroups: z.array(z.strictObject({ id, movements: z.array(Movement).min(1).max(512) })).max(128),
  objectives: z.array(ObjectiveCondition).max(128),
}).refine(t => t.warmupSec + t.measureSec <= t.cutoffSec, 'Measurement window exceeds cutoff')
  .refine(t => {
    const groups = new Set(t.movementGroups.map(g => g.id))
    return groups.size === t.movementGroups.length && new Set(t.objectives.map(o => o.id)).size === t.objectives.length &&
      t.objectives.every(o => groups.has(o.movementGroupId))
  }, 'Invalid objective or movement group ID')
export type TestDefinition = z.infer<typeof TestDefinition>

export const TrafficAlert = z.strictObject({
  id, kind: z.enum(['queue', 'spillback', 'entrance_backlog', 'unreachable']),
  laneIds: z.array(id).max(256), portalId: id.optional(), movement: Movement.optional(),
  vehicleClass: vehicleClass.optional(), location: point, bundleId: ContentHash,
  onsetSec: uint, clearedSec: uint.nullable(), durationSec: uint, peak: nonnegative,
  state: z.enum(['active', 'cleared']),
  title: id.optional(), detail: z.string().min(1).max(512).optional(),
  count: uint.optional(), trend: z.enum(['growing', 'steady', 'shrinking']).optional(),
  tail: point.optional(), movements: z.array(Movement).optional(),
}).refine(a => a.state === 'active' ? a.clearedSec === null :
  a.clearedSec !== null && a.clearedSec === a.onsetSec + a.durationSec, 'Invalid alert clock')
export type TrafficAlert = z.infer<typeof TrafficAlert>

export const RunReport = z.strictObject({
  test: TestDefinition, bundle: CompiledBundleReference, seed, scheduleHash: ContentHash,
  status: z.enum(['partial', 'complete']), simSec: uint, totals: MovementTotals,
  movements: z.array(MovementCounts).max(65536), alerts: z.array(TrafficAlert).max(65536),
  objectiveResults: z.array(ObjectiveProgress).max(128),
}).refine(r => {
  const results = new Map(r.objectiveResults.map(o => [o.id, o]))
  return results.size === r.objectiveResults.length && results.size === r.test.objectives.length &&
    r.test.objectives.every(o => {
      const result = results.get(o.id)
      return result?.required === o.required && result.movementGroupId === o.movementGroupId &&
        result.metric === o.metric && result.operator === o.operator
    })
}, 'A report must include the observed and required value for every objective condition')
export type RunReport = z.infer<typeof RunReport>
