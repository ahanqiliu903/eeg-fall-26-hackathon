import type { Lane, RoadScene } from '@interstate/contracts'

// Local meters [east, north, up] -> Three.js [east, up, -north].
export interface LanePath {
  id: string
  lane: Lane
  index: number
  /** Points as flat [x, y, z] in Three.js space. */
  pts: Float32Array
  /** Horizontal distance from the lane start to each point. */
  cum: Float32Array
  length: number
  /** Adjacent lanes in the same segment: right, left. */
  right: string | null
  left: string | null
  next: string[]
}
export interface LaneIndex {
  byId: Map<string, LanePath>
  list: LanePath[]
  min: [number, number]
  max: [number, number]
}

export function buildLaneIndex(scene: RoadScene): LaneIndex {
  const byId = new Map<string, LanePath>()
  const min: [number, number] = [Infinity, Infinity], max: [number, number] = [-Infinity, -Infinity]
  const ahead = new Map(scene.lanes.map(l => [l.id, l.centerline]))
  const list = scene.lanes.map((lane, index) => {
    // Repeated points have no direction, so they are dropped before anything samples a tangent.
    const line = lane.centerline.filter((p, i, a) => !i || Math.hypot(p[0] - a[i - 1]![0], p[1] - a[i - 1]![1]) > 1e-3)
    const clean = line.length > 1 ? line : stub(lane, ahead)
    const pts = new Float32Array(clean.length * 3), cum = new Float32Array(clean.length)
    clean.forEach(([e, n, u], i) => {
      pts.set([e, u, -n], i * 3)
      if (i) cum[i] = cum[i - 1]! + Math.hypot(e - clean[i - 1]![0], n - clean[i - 1]![1])
      min[0] = Math.min(min[0], e); max[0] = Math.max(max[0], e)
      min[1] = Math.min(min[1], -n); max[1] = Math.max(max[1], -n)
    })
    const path: LanePath = {
      id: lane.id, lane, index, pts, cum, length: cum[cum.length - 1]!, right: null, left: null, next: lane.nextLaneIds,
    }
    byId.set(lane.id, path)
    return path
  })
  for (const segment of scene.roadSegments) {
    const lanes = segment.laneIds.flatMap(id => byId.get(id) ?? [])
    for (const a of lanes) for (const b of lanes) {
      if (a === b) continue
      // Neighbours are found from geometry, so the renderer does not rely on lane id order.
      const side = sideOffset(a, b)
      const reach = (a.lane.widthM + b.lane.widthM) / 2 * 1.35
      if (side > 0.5 && side < reach) a.right = b.id
      if (side < -0.5 && side > -reach) a.left = b.id
    }
  }
  return { byId, list, min, max }
}

/** SUMO joins two edges with a lane of no length. It borrows the direction of the lane after it. */
function stub(lane: Lane, lines: Map<string, Lane['centerline']>): Lane['centerline'] {
  const at = lane.centerline[0]!, next = lines.get(lane.nextLaneIds[0] ?? '')
  const a = next?.[0], b = next?.find(p => Math.hypot(p[0] - a![0], p[1] - a![1]) > 1e-3)
  if (!a || !b) return lane.centerline
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) / .02
  return [at, [at[0] + (b[0] - a[0]) / l, at[1] + (b[1] - a[1]) / l, at[2]]]
}

/** Signed distance from a's midpoint to b, positive when b is on the right of travel. */
function sideOffset(a: LanePath, b: LanePath): number {
  const p = samplePath(a, a.length / 2)
  const q = samplePath(b, projectOnto(b, p.x, p.z))
  return (q.x - p.x) * -p.dz + (q.z - p.z) * p.dx
}

/** Three.js position halfway along a lane, for callers that have only the scene. */
export function middleOf(lane: Lane): [number, number, number] {
  const i = lane.centerline.length >> 1, a = lane.centerline[i - 1]!, b = lane.centerline[i]!
  return [(a[0] + b[0]) / 2, (a[2] + b[2]) / 2, -(a[1] + b[1]) / 2]
}

export interface Sample { x: number; y: number; z: number; dx: number; dy: number; dz: number }

/** Position and unit direction at distance s. Beyond either end it continues along the end tangent. */
export function samplePath(path: LanePath, s: number, out: Sample = { x: 0, y: 0, z: 0, dx: 1, dy: 0, dz: 0 }): Sample {
  const { cum, pts } = path
  let lo = 1, hi = cum.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (cum[mid]! < s) lo = mid + 1; else hi = mid
  }
  const a = (lo - 1) * 3, b = lo * 3
  const span = cum[lo]! - cum[lo - 1]! || 1
  const t = (s - cum[lo - 1]!) / span
  const dx = pts[b]! - pts[a]!, dy = pts[b + 1]! - pts[a + 1]!, dz = pts[b + 2]! - pts[a + 2]!
  out.x = pts[a]! + dx * t; out.y = pts[a + 1]! + dy * t; out.z = pts[a + 2]! + dz * t
  const l = Math.hypot(dx, dz) || 1
  out.dx = dx / l; out.dy = dy / l; out.dz = dz / l
  return out
}

/** Distance along the lane of the point closest to (x, z) in Three.js space. */
export function projectOnto(path: LanePath, x: number, z: number): number {
  const { pts, cum } = path
  let best = Infinity, at = 0
  for (let i = 1; i < cum.length; i++) {
    const ax = pts[i * 3 - 3]!, az = pts[i * 3 - 1]!
    const dx = pts[i * 3]! - ax, dz = pts[i * 3 + 2]! - az
    const l2 = dx * dx + dz * dz || 1
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2))
    const d = (ax + dx * t - x) ** 2 + (az + dz * t - z) ** 2
    if (d < best) { best = d; at = cum[i - 1]! + t * (cum[i]! - cum[i - 1]!) }
  }
  return at
}
