import { ShapeUtils, Vector2 } from 'three'
import type { RoadScene } from '@interstate/contracts'
import { inside } from './soup'

// Midtown towers hide the street they stand on. A building between the camera and the street it looks at
// sinks to a low stub, and rises again once it is out of the way.
interface Block { p: Vector2[]; top: number; box: number[]; /** Holds a named place, so it stays up unless it hides a good part of the street. */ named: boolean }
export interface Cutaway {
  blocks: Block[]
  /** Building number by scenery id. Setbacks share the number of the base they stand on. */
  tags: Map<string, number>
  /** They get pointed windows instead of offices and shops. */
  churches: Set<number>
  /** Places on the street worth seeing, as flat [x, z]. */
  spots: Float32Array
}
const SOLID = /^(building:|pyramid:|landmark:(?!rink))/
const boxOf = (p: Vector2[]) => [Math.min(...p.map(q => q.x)), Math.min(...p.map(q => q.y)), Math.max(...p.map(q => q.x)), Math.max(...p.map(q => q.y))]

export function buildCutaway(scene: RoadScene): Cutaway {
  const blocks: Block[] = [], tags = new Map<string, number>(), high: { id: string; p: Vector2[]; top: number }[] = []
  for (const s of scene.scenery) {
    if (!SOLID.test(s.kind) || s.footprint.length < 3) continue
    const p = s.footprint.map(([e, n]) => new Vector2(e, n))
    if (s.footprint[0]![2] > 0) { high.push({ id: s.id, p, top: s.heightM }); continue }
    tags.set(s.id, blocks.length); blocks.push({ p, top: s.heightM, box: boxOf(p), named: false })
  }
  for (const h of high) {
    const c = h.p.reduce((s, q) => s.add(q), new Vector2()).divideScalar(h.p.length)
    let i = blocks.findIndex(b => inside(b.p, c.x, c.y))
    if (i < 0) i = blocks.findIndex(b => h.p.some(q => inside(b.p, q.x, q.y)))
    if (i < 0) { i = blocks.length; blocks.push({ p: h.p, top: 0, box: boxOf(h.p), named: false }) }
    tags.set(h.id, i); blocks[i]!.top = Math.max(blocks[i]!.top, h.top)
  }
  for (const s of scene.scenery) if (s.kind === 'place') for (const b of blocks) if (inside(b.p, s.footprint[0]![0], s.footprint[0]![1])) b.named = true
  const spots: number[] = []
  for (const s of scene.scenery) if (/^surface:(roadway|sidewalk)$/.test(s.kind)) {
    const p = s.footprint.map(([e, n]) => new Vector2(e, n)), [x0, y0, x1, y1] = boxOf(p), step = ShapeUtils.area(p) ? 6 : Infinity
    for (let x = Math.ceil(x0! / step) * step; x < x1!; x += step) for (let y = Math.ceil(y0! / step) * step; y < y1!; y += step)
      if (inside(p, x, y)) spots.push(x, -y)
  }
  return { blocks, tags, churches: new Set([...tags].filter(([id]) => id.startsWith('cathedral-')).map(([, t]) => t)), spots: new Float32Array(spots) }
}

type At = { x: number; y: number; z: number }
/** Does the straight view from `eye` to a street spot pass through this building? */
export function hides(b: Block, eye: At, x: number, z: number): boolean {
  const ex = eye.x, ey = -eye.z, dx = x - ex, dy = -z - ey
  if (Math.max(ex, x) < b.box[0]! || Math.min(ex, x) > b.box[2]! || Math.max(ey, -z) < b.box[1]! || Math.min(ey, -z) > b.box[3]!) return false
  for (let i = 0, j = b.p.length - 1; i < b.p.length; j = i++) {
    const a = b.p[j]!, c = b.p[i]!, wx = c.x - a.x, wy = c.y - a.y, d = dx * wy - dy * wx
    if (!d) continue
    const t = ((a.x - ex) * wy - (a.y - ey) * wx) / d, u = ((a.x - ex) * dy - (a.y - ey) * dx) / d
    if (t > 0 && t < 1 && u >= 0 && u <= 1 && eye.y * (1 - t) < b.top) return true
  }
  return false
}

/** Which buildings should be down for this view. `was` adds some give, so a building at the limit does not flicker. */
export function blocking(c: Cutaway, eye: At, target: At, was: ArrayLike<number>): boolean[] {
  const dist = Math.hypot(eye.x - target.x, eye.y - target.y, eye.z - target.z), reach = Math.min(90, Math.max(10, dist * .36))
  const near: number[] = []
  for (let i = 0; i < c.spots.length; i += 2) if (Math.hypot(c.spots[i]! - target.x, c.spots[i + 1]! - target.z) < reach) near.push(c.spots[i]!, c.spots[i + 1]!)
  let x0 = Math.min(eye.x, target.x), x1 = Math.max(eye.x, target.x), y0 = Math.min(-eye.z, -target.z), y1 = Math.max(-eye.z, -target.z)
  for (let i = 0; i < near.length; i += 2) { x0 = Math.min(x0, near[i]!); x1 = Math.max(x1, near[i]!); y0 = Math.min(y0, -near[i + 1]!); y1 = Math.max(y1, -near[i + 1]!) }
  return c.blocks.map((b, k) => {
    if (b.box[0]! > x1 || b.box[2]! < x0 || b.box[1]! > y1 || b.box[3]! < y0) return false
    if (hides(b, eye, target.x, target.z)) return true
    let n = 0
    for (let i = 0; i < near.length; i += 2) if (hides(b, eye, near[i]!, near[i + 1]!)) n++
    return n > near.length / 2 * (b.named ? .15 : .07) * (was[k] ? .5 : 1)
  })
}
