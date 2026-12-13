import type { AttachRoad, DesignEdit, Point, RoadScene, VehicleClass } from '@interstate/contracts'

export type RoadShape = Extract<DesignEdit, { type: 'addRoad' | 'reshapeRoad' }>
export type WideningSide = NonNullable<Extract<DesignEdit, { type: 'setRoad' }>['wideningSide']>

export interface RoadPick {
  roadId: string
  laneId?: string
  laneIndex: number
  laneCount: number
  point: Point
  tangent: Point
  target: AttachRoad['target']
  allowedClasses: VehicleClass[]
}

interface Projection {
  point: Point
  tangent: Point
  distanceM: number
  lengthM: number
}

export const LANE_WIDTH_M = 3.5
export const MIN_SPLIT_M = 10
export const MIN_RAMP_M = 24

const horizontalDistance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])

/** Pick a station by horizontal distance and interpolate the road elevation there. */
function project(path: Point[], at: Point): Projection | null {
  let best = Infinity, lengthM = 0
  let found: Omit<Projection, 'lengthM'> | null = null
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i]
    const step: Point = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
    const length = Math.hypot(step[0], step[1])
    if (length < 1e-6) continue
    const along = ((at[0] - a[0]) * step[0] + (at[1] - a[1]) * step[1]) / length
    const t = Math.max(0, Math.min(1, along / length))
    const point: Point = [a[0] + t * step[0], a[1] + t * step[1], a[2] + t * step[2]]
    const error = horizontalDistance(at, point)
    if (error < best) {
      best = error
      found = { point, tangent: [step[0] / length, step[1] / length, step[2] / length],
        distanceM: lengthM + length * t }
    }
    lengthM += length
  }
  return found && { ...found, lengthM }
}

export function logicalLaneIndex(id: string): number {
  const suffix = id.match(/_(\d+)$/)
  return suffix ? Number(suffix[1]) : -1
}

function station(p: Projection): AttachRoad['target'] {
  if (p.distanceM < MIN_SPLIT_M) return { kind: 'endpoint', endpoint: 'start' }
  if (p.lengthM - p.distanceM < MIN_SPLIT_M) return { kind: 'endpoint', endpoint: 'end' }
  return { kind: 'mid', distanceM: p.distanceM }
}

/** Establish the carriageway station on lane zero even when picking a lane to its left. */
export function pickBaseRoad(scene: RoadScene, laneId: string, at: Point): RoadPick | null {
  if (laneId.startsWith(':')) return null
  const lane = scene.lanes.find(l => l.id === laneId)
  const road = lane && scene.roadSegments.find(s => s.id === lane.segmentId)
  const laneIndex = logicalLaneIndex(laneId)
  if (!lane || !road || laneIndex < 0 || laneIndex > 11) return null
  const rightId = road.laneIds.find(id => logicalLaneIndex(id) === 0)
  const right = scene.lanes.find(l => l.id === rightId)
  const picked = project(lane.centerline, at)
  const reference = right && project(right.centerline, at)
  if (!picked || !reference) return null
  const target = station(reference)
  const point = target.kind === 'mid' ? picked.point
    : (target.endpoint === 'start' ? lane.centerline[0] : lane.centerline.at(-1)!)
  return { roadId: road.id, laneId, laneIndex, laneCount: road.laneIds.length, point,
    tangent: picked.tangent, target, allowedClasses: lane.allowedClasses }
}

export function pickBaseCarriageway(scene: RoadScene, roadId: string, at: Point): RoadPick | null {
  const road = scene.roadSegments.find(segment => segment.id === roadId)
  let result: RoadPick | null = null, closest = Infinity
  for (const laneId of road?.laneIds ?? []) {
    const pick = pickBaseRoad(scene, laneId, at)
    if (!pick) continue
    const distance = Math.hypot(pick.point[0] - at[0], pick.point[1] - at[1], pick.point[2] - at[2])
    if (distance < closest) {
      result = pick
      closest = distance
    }
  }
  return result
}

export function pickAuthoredRoad(road: AuthoredRoad, at: Point): RoadPick | null {
  const picked = project(sampleShape(road), at)
  if (!picked) return null
  return { roadId: road.roadId, laneIndex: 0, laneCount: road.laneCount, point: picked.point,
    tangent: picked.tangent, target: station(picked), allowedClasses: road.allowedClasses }
}

export function sampleShape({ shape, controlPoints }: RoadShape): Point[] {
  if (shape !== 'curved' || (controlPoints.length !== 3 && controlPoints.length !== 4)) return controlPoints
  const length = controlPoints.slice(1).reduce((total, p, i) => total + horizontalDistance(controlPoints[i], p), 0)
  const steps = Math.max(8, Math.min(128, Math.ceil(length / 5)))
  return Array.from({ length: steps + 1 }, (_, i): Point => {
    const t = i / steps, u = 1 - t
    const coordinate = (k: number) => controlPoints.length === 3
      ? u ** 2 * controlPoints[0][k] + 2 * u * t * controlPoints[1][k] + t ** 2 * controlPoints[2][k]
      : u ** 3 * controlPoints[0][k] + 3 * u ** 2 * t * controlPoints[1][k] +
        3 * u * t ** 2 * controlPoints[2][k] + t ** 3 * controlPoints[3][k]
    return [coordinate(0), coordinate(1), coordinate(2)]
  })
}

export function rampShape(start: RoadPick, end: RoadPick, shape: RoadShape['shape']): Point[] {
  if (shape === 'straight') return [start.point, end.point]
  const length = horizontalDistance(start.point, end.point) / 3
  const offset = (pick: RoadPick, by: number): Point => [
    pick.point[0] + pick.tangent[0] * by,
    pick.point[1] + pick.tangent[1] * by,
    pick.point[2] + pick.tangent[2] * by,
  ]
  return [start.point, offset(start, length), offset(end, -length), end.point]
}

export type AuthoredRoad = Extract<DesignEdit, { type: 'addRoad' }>

export function authoredRoads(edits: DesignEdit[]): AuthoredRoad[] {
  const roads = new Map<string, AuthoredRoad>()
  for (const edit of edits) {
    if (edit.type === 'addRoad') roads.set(edit.roadId, edit)
    if (edit.type === 'deleteRoad') roads.delete(edit.roadId)
    if (edit.type === 'reshapeRoad' || edit.type === 'setRoad') {
      const road = roads.get(edit.roadId)
      if (!road) continue
      if (edit.type === 'reshapeRoad') {
        roads.set(edit.roadId, { ...road, shape: edit.shape, controlPoints: edit.controlPoints })
      } else {
        roads.set(edit.roadId, { ...road, laneCount: edit.laneCount ?? road.laneCount,
          speedLimitMps: edit.speedLimitMps ?? road.speedLimitMps,
          allowedClasses: edit.allowedClasses ?? road.allowedClasses })
      }
    }
  }
  return [...roads.values()]
}
