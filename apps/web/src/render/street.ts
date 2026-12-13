import { Color, ShapeUtils, Vector2, type BufferGeometry } from 'three'
import type { RoadScene } from '@interstate/contracts'
import { buildCutaway, type Cutaway } from './cutaway'
import { samplePath, type LaneIndex } from './lanes'
import type { Placed } from './scenery'
import { Soup, inside, type V3 } from './soup'

// A city street at walking scale, drawn from `surface:`, `stop`, `tree` and `signal:` scenery.
// Surfaces draw the ground here and lanes only carry paint, so the two never lie in one plane.
type Item = RoadScene['scenery'][number]
export type HeadKind = 'vehicle' | 'bike' | 'walk'
export interface Head { id: string; kind: HeadKind; at: V3; yaw: number }
export interface Street {
  ground: BufferGeometry
  /** Words and symbols on the road. The UVs point into `roadWords()` in textures.ts. */
  words: BufferGeometry
  /** Poles, shelters and benches, and the shelters' glass. */
  solid: BufferGeometry; glass: BufferGeometry
  heads: Head[]
  trees: Placed[]
  /** Lamp posts: [x, y, z, reach x, reach z]. The reach points over the road. */
  lamps: number[][]
  cut: Cutaway
  /** Where daylight comes from: along the avenue, or its towers would leave the whole street in shade. */
  sun: V3
  /** Height of the ground a person stands on. */
  heightAt(x: number, z: number): number
}
export const isStreet = (scene: RoadScene) => scene.scenery.some(s => s.kind === 'surface:roadway')

// Metres above the road. Gaps between layers are wide enough for the depth buffer at any zoom this map allows.
const FILL = .012, LINE = .026, WORDS = .04
const col = (s: string) => new Color(s)
const C = {
  road: col('#66696c'), walk: col('#b9b4a8'), block: col('#b0aa9c'), strip: col('#948f85'), curb: col('#d3cfc4'), bus: col('#a64238'), bike: col('#3f9a63'), white: col('#e9e8e2'),
  yellow: col('#e2a928'), steel: col('#3b4146'), green: col('#3a5c4e'), soil: col('#4a3b2e'), wood: col('#8a6646'), blue: col('#1d5fa8'), roof: col('#d9dcdc'),
}
/** UV marks that tell the ground shader what it is colouring. */
const GROUND = { none: 0, walk: 5000, strip: 10000, road: -5000 }
const points = (s: Item) => {
  const p = s.footprint.map(([e, n]) => new Vector2(e, n))
  if (p.length > 3 && p[0]!.equals(p.at(-1)!)) p.pop()
  return ShapeUtils.area(p) > 0 ? p : p.reverse()
}
/** The long direction of a strip, its middle line and its width. */
export function spine(p: Vector2[]) {
  let a = p[0]!, b = p[1]!
  for (let i = 0; i < p.length; i++) { const q = p[i]!, r = p[(i + 1) % p.length]!; if (q.distanceTo(r) > a.distanceTo(b)) { a = q; b = r } }
  const u = b.clone().sub(a).normalize(), n = new Vector2(-u.y, u.x), c = p.reduce((s, q) => s.add(q), new Vector2()).divideScalar(p.length)
  const along = p.map(q => q.clone().sub(c).dot(u)), across = p.map(q => q.clone().sub(c).dot(n))
  return { u, n, c, from: Math.min(...along), to: Math.max(...along), left: Math.max(...across), right: Math.min(...across) }
}

export function buildStreet(scene: RoadScene, index: LaneIndex): Street {
  const ground = new Soup(), words = new Soup(), solid = new Soup(), glass = new Soup()
  const of = (kind: string) => scene.scenery.filter(s => s.kind === kind)
  const shapes = (kind: string) => of('surface:' + kind).map(s => ({ p: points(s), h: s.heightM }))
  const roads = shapes('roadway'), walks = shapes('sidewalk'), strips = shapes('furnishing'), buses = shapes('bus'), bikes = shapes('bike'), crossings = shapes('crosswalk')
  const avenue = roads.length ? spine(roads.reduce((a, b) => Math.abs(ShapeUtils.area(b.p)) > Math.abs(ShapeUtils.area(a.p)) ? b : a).p) : { u: new Vector2(1, 0), n: new Vector2(0, 1) }
  const paved = (mark: number) => (q: Vector2) => [mark + q.dot(avenue.u), mark + q.dot(avenue.n)]
  const height = heights([...bikes, ...strips, ...walks])
  const at = (q: Vector2, y: number): V3 => [q.x, y, -q.y]
  const go = (q: Vector2, u: Vector2, k: number, n?: Vector2, j = 0) => new Vector2(q.x + u.x * k + (n ? n.x * j : 0), q.y + u.y * k + (n ? n.y * j : 0))
  /** Painted bar from a to b. */
  const bar = (m: Soup, a: Vector2, b: Vector2, w: number, y: number, c: Color, uv?: number[]) => {
    const u = b.clone().sub(a).normalize(), n = new Vector2(-u.y, u.x)
    m.quad(at(go(a, n, -w / 2), y), at(go(b, n, -w / 2), y), at(go(b, n, w / 2), y), at(go(a, n, w / 2), y), c, uv && [uv, uv, uv, uv])
  }

  // The blocks and streets around the pilot use the same ground, so nothing changes where the traffic ends.
  for (const s of scene.scenery) {
    const wide = Number(/^street:([\d.]+)$/.exec(s.kind)?.[1])
    if (wide) for (let i = 1; i < s.footprint.length; i++) {
      const a = new Vector2(s.footprint[i - 1]![0], s.footprint[i - 1]![1]), b = new Vector2(s.footprint[i]![0], s.footprint[i]![1])
      bar(ground, a, b, wide, -.03, C.road, [GROUND.road, 0])
    }
    if (s.kind !== 'pier') continue
    const p = points(s)
    ground.polygon(p, s.heightM - .004, C.block, paved(GROUND.walk))
    p.forEach((a, i) => { const b = p[(i + 1) % p.length]!; ground.quad(at(a, -.3), at(b, -.3), at(b, s.heightM - .004), at(a, s.heightM - .004), C.curb) })
  }
  for (const s of roads) ground.polygon(s.p, 0, C.road, () => [GROUND.road, 0])
  for (const s of walks) ground.polygon(s.p, s.h, C.walk, paved(GROUND.walk))
  for (const s of strips) ground.polygon(s.p, s.h + .004, C.strip, paved(GROUND.strip))
  for (const s of buses) ground.polygon(s.p, FILL, C.bus, () => [GROUND.road, 0])
  for (const s of bikes) if (s.h > .04) ground.polygon(s.p, s.h, C.bike, () => [GROUND.road, 0])
  else { // across a junction the lane is only a row of green blocks
    const k = spine(s.p), mid = (k.left + k.right) / 2, n = Math.round((k.to - k.from) / 1.8)
    for (let i = 0; i < n; i++) { const a = k.from + (i + .25) * (k.to - k.from) / n; bar(ground, go(k.c, k.u, a, k.n, mid), go(k.c, k.u, a + .9, k.n, mid), k.left - k.right, FILL, C.bike, [GROUND.road, 0]) }
  }

  // Curbs stand only where a raised edge meets something lower, never between two pieces of the same sidewalk.
  for (const { p, h } of [...walks, ...strips, ...bikes]) for (let i = 0; i < p.length; i++) {
    const a = p[i]!, b = p[(i + 1) % p.length]!, l = a.distanceTo(b)
    if (l < .05) continue
    const u = b.clone().sub(a).divideScalar(l), out = new Vector2(u.y, -u.x), n = Math.max(1, Math.round(l / .8))
    let from = -1
    for (let k = 0; k <= n; k++) {
      const mid = go(a, u, (k + .5) * l / n, out, .28), y = k < n ? height(mid.x, -mid.y) : Infinity
      const open = y < h - .01 && roads.some(r => inside(r.p, mid.x, mid.y))
      if (open && from < 0) from = k
      if (open || from < 0) continue
      const s = go(a, u, from * l / n), e = go(a, u, k * l / n), w = h > .1 ? -.17 : -.1
      ground.quad(at(s, -.02), at(e, -.02), at(e, h + .008), at(s, h + .008), C.curb)
      ground.quad(at(s, h + .008), at(e, h + .008), at(go(e, out, w), h + .008), at(go(s, out, w), h + .008), C.curb)
      from = -1
    }
  }

  // Crosswalks: bars along the traffic, spread over the width being crossed.
  for (const { p } of crossings) {
    const s = spine(p), len = s.to - s.from, n = Math.max(2, Math.round((len - .5) / 1.2)), half = (s.left - s.right) / 2 - .25, mid = go(s.c, s.n, (s.left + s.right) / 2)
    for (let i = 0; i < n; i++) {
      const c = go(mid, s.u, s.from + (i + .5) * len / n), lift = Math.max(0, height(c.x, -c.y))
      if (lift < .1) bar(ground, go(c, s.n, -half), go(c, s.n, half), .6, lift + LINE, C.white)
    }
  }
  const crossed = (x: number, z: number) => crossings.some(({ p }) => inside(p, x, -z))

  // Lane lines: dashed between lanes of one kind, solid where the bus lane begins, and a bar where traffic stops.
  const busOnly = (id: string) => index.byId.get(id)!.lane.allowedClasses.join() === 'bus'
  for (const l of index.list) {
    if (l.id.startsWith(':')) continue
    const side = l.lane.widthM / 2, seg = (from: number, to: number, off: number, w: number) => {
      const a = samplePath(l, from), b = samplePath(l, to), c = new Vector2(a.x + a.dz * off, -(a.z - a.dx * off)), d = new Vector2(b.x + b.dz * off, -(b.z - b.dx * off))
      bar(ground, c, d, w, LINE, C.white)
    }
    const red = (off: number) => { const a = samplePath(l, l.length / 2); return buses.some(b => inside(b.p, a.x + a.dz * off, -(a.z - a.dx * off))) }
    const solidLine = l.left && red(0) !== red(l.lane.widthM)
    if (l.left) {
      if (solidLine) seg(.3, l.length - .3, side, .2)
      else for (let s = 2; s + 3 < l.length; s += 7) seg(s, s + 3, side, .11)
    }
    const end = samplePath(l, l.length), next = samplePath(l, l.length + 2)
    if (crossed(next.x, next.z) || crossed(end.x + end.dx * 3.5, end.z + end.dz * 3.5)) {
      const a = samplePath(l, l.length - 1), n = [a.dz * (side + .04), -a.dx * (side + .04)]
      bar(ground, new Vector2(a.x - n[0]!, -(a.z - n[1]!)), new Vector2(a.x + n[0]!, -(a.z + n[1]!)), .45, LINE, C.white)
    }
  }
  /** Travel direction of the nearest lane, for words that drivers must be able to read. */
  const heading = (q: Vector2) => {
    let best = Infinity, dir = new Vector2(1, 0)
    for (const l of index.list) if (!l.id.startsWith(':')) { const o = samplePath(l, l.length / 2), d = Math.hypot(o.x - q.x, -o.z - q.y); if (d < best) { best = d; dir = new Vector2(o.dx, -o.dz) } }
    return dir
  }
  /** Cell 0 BUS, 1 ONLY, 2 bicycle. */
  const word = (cell: number, q: Vector2, u: Vector2, w: number, l: number, y: number) => {
    const r = new Vector2(u.y, -u.x), c = (i: number, j: number) => at(go(q, u, j * l / 2, r, i * w / 2), y)
    words.quad(c(-1, -1), c(1, -1), c(1, 1), c(-1, 1), C.white, [[cell / 3, 0], [(cell + 1) / 3, 0], [(cell + 1) / 3, 1], [cell / 3, 1]])
  }
  const spread = (p: Vector2[], every: number, put: (q: Vector2, u: Vector2) => void) => {
    const s = spine(p), u = heading(s.c).dot(s.u) < 0 ? s.u.clone().negate() : s.u, len = s.to - s.from, n = Math.max(len > 14 ? 1 : 0, Math.floor(len / every))
    const mid = go(s.c, s.n, (s.left + s.right) / 2, s.u, (s.from + s.to) / 2)
    for (let i = 0; i < n; i++) put(go(mid, u, ((i + .5) / n - .5) * len), u)
  }
  for (const { p } of buses) spread(p, 26, (q, u) => { word(0, go(q, u, -2.2), u, 2.3, 3.4, WORDS); word(1, go(q, u, 2.2), u, 2.3, 3.4, WORDS) })
  for (const { p, h } of bikes.filter(b => b.h > .04)) {
    spread(p, 18, (q, u) => word(2, q, u, 1.25, 2.1, h + WORDS))
    // Buffer on the traffic side: two lines with slanted bars between.
    const s = spine(p), in0 = [s.left, s.right].map(k => go(s.c, s.n, k * 1.8)), traffic = in0.map(q => height(q.x, -q.y))
    const k = traffic[0]! <= traffic[1]! ? s.left : s.right, d = Math.sign(k)
    for (const o of [.16, .52]) bar(ground, go(s.c, s.u, s.from, s.n, k - d * o), go(s.c, s.u, s.to, s.n, k - d * o), .08, h + LINE, C.white)
    for (let a = s.from + .6; a < s.to - .6; a += 1.6) bar(ground, go(s.c, s.u, a, s.n, k - d * .18), go(s.c, s.u, a + .34, s.n, k - d * .5), .1, h + LINE, C.white)
  }

  const trees = of('tree').map((s, i): Placed => {
    const [x, y] = s.footprint[0]!, h = height(x, -y), q = new Vector2(x, y), r = .72
    if (h > .1) ground.polygon([go(q, avenue.u, -r, avenue.n, -r), go(q, avenue.u, r, avenue.n, -r), go(q, avenue.u, r, avenue.n, r), go(q, avenue.u, -r, avenue.n, r)], h + .02, C.soil)
    return [x, h, -y, i * 2.4, s.heightM / TREE_M]
  })

  // Signal poles. A head over the road hangs from an arm that reaches out from the nearest curb.
  const heads = scene.scenery.flatMap((s): Head[] => {
    const kind = /^signal:(vehicle|bike|walk)$/.exec(s.kind)?.[1] as HeadKind | undefined, [a, b] = s.footprint
    return kind && a && b ? [{ id: s.id, kind, at: [a[0], a[2], -a[1]], yaw: Math.atan2(b[1] - a[1], b[0] - a[0]) }] : []
  })
  const post = (q: Vector2, y0: number, y1: number, w: number, c: Color) => solid.beam(at(q, y0), at(q, y1), w, w, c, [avenue.u.x, 0, -avenue.u.y], true)
  for (const h of heads) {
    const q = new Vector2(h.at[0], -h.at[2]), face = new Vector2(Math.cos(h.yaw), Math.sin(h.yaw)), side = new Vector2(-face.y, face.x)
    let foot = go(q, face, -.22), arm = 0
    if (height(foot.x, -foot.y) < .1) for (let d = .5; d < 22 && !arm; d += .25) for (const s of [1, -1]) {
      const p = go(foot, side, d * s)
      if (!arm && height(p.x, -p.y) > .1) { foot = go(foot, side, (d + .55) * s); arm = d }
    }
    const top = h.at[1] + (arm ? .9 : .35)
    post(foot, 0, top, arm > 2 ? .2 : .13, C.green)
    if (arm) solid.beam(at(foot, top - .12), at(go(q, face, -.22), top - .12), .12, .12, C.green, undefined, true)
  }

  // Bus stops: a blue sign on a pole, and a shelter where the stop is long enough for one.
  const stops = of('stop').map(s => {
    const [a, b] = [s.footprint[0]!, s.footprint.at(-1)!].map(p => new Vector2(p[0], p[1])), len = a!.distanceTo(b!), u = len > .5 ? b!.clone().sub(a!).divideScalar(len) : avenue.u.clone()
    const n = new Vector2(-u.y, u.x), mid = a!.clone().add(b!).multiplyScalar(.5), k = [1, -1].find(d => { const q = go(mid, n, d); return height(q.x, -q.y) > .1 }) ?? 1
    const inn = n.multiplyScalar(k), y = .15, travel = heading(mid), fore = travel.dot(u) < 0 ? -1 : 1
    const flag = go(mid, u, fore * Math.max(0, len / 2 - 1.2), inn, .55)
    post(flag, y, 3.1, .07, C.steel); box(flag, u, inn, .5, .06, y + 2.2, y + 3.1, C.blue); box(flag, u, inn, .36, .08, y + 2.72, y + 2.98, C.white)
    if (len < 12) return mid
    const c = go(mid, inn, 1.35, u, fore * len * .12), w = 4.6, deep = 1.25
    for (const i of [-1, 1]) for (const j of [-1, 1]) post(go(c, u, i * w / 2, inn, j * deep / 2), y, y + 2.45, .08, C.steel)
    box(c, u, inn, w + .3, deep + .3, y + 2.45, y + 2.57, C.roof); box(c, u, inn, w + .1, deep + .1, y + 2.36, y + 2.45, C.steel)
    box(go(c, inn, -deep / 2 + .35), u, inn, w * .55, .36, y + .42, y + .5, C.wood)
    for (const i of [-1, 1]) box(go(c, inn, -deep / 2 + .35, u, i * w * .22), u, inn, .06, .3, y, y + .42, C.steel)
    const pane = (p: Vector2, q: Vector2) => glass.quad(at(p, y + .2), at(q, y + .2), at(q, y + 2.3), at(p, y + 2.3), C.white)
    pane(go(c, u, -w / 2, inn, -deep / 2), go(c, u, w / 2, inn, -deep / 2)); pane(go(c, u, -w / 2, inn, -deep / 2), go(c, u, -w / 2, inn, deep / 2))
    box(go(c, u, w / 2), u, inn, .12, deep, y + .25, y + 2.2, C.blue) // the lit poster at one end
    return c
  })
  function box(c: Vector2, u: Vector2, n: Vector2, l: number, w: number, y0: number, y1: number, color: Color) {
    solid.beam(at(go(c, u, -l / 2), (y0 + y1) / 2), at(go(c, u, l / 2), (y0 + y1) / 2), w, y1 - y0, color, [n.x, 0, -n.y], true)
  }

  // Lamp posts share the furnishing strip with trees and stops, so they keep clear of both.
  const lamps: number[][] = []
  for (const { p, h } of strips) {
    const s = spine(p), k = [s.left, s.right].find(v => { const q = go(s.c, s.n, v * 1.6); return height(q.x, -q.y) < .1 }) ?? s.left, d = Math.sign(k), mid = (s.left + s.right) / 2
    for (let a = s.from + 7; a < s.to - 4; a += 27) for (const shift of [0, 2, -2, 4, -4, 6]) {
      const q = go(s.c, s.u, a + shift, s.n, mid + (k - mid) * .45)
      if (trees.some(t => Math.hypot(t[0] - q.x, -t[2] - q.y) < 2.6) || stops.some(t => t.distanceTo(q) < 5) || heads.some(t => Math.hypot(t.at[0] - q.x, -t.at[2] - q.y) < 3)) continue
      const tip = go(q, s.n, d * 2.1)
      post(q, h, 8.6, .16, C.green); post(q, h, h + .9, .34, C.green)
      solid.beam(at(q, 8.5), at(tip, 8.9), .1, .1, C.green, undefined, true); box(tip, s.n, s.u, .75, .3, 8.82, 8.98, C.steel)
      lamps.push([q.x, h, -q.y, s.n.x * d, -s.n.y * d])
      break
    }
  }
  return { ground: ground.build(), words: words.build(), solid: solid.build(), glass: glass.build(), heads, trees, lamps, cut: buildCutaway(scene), sun: sunAlong(avenue.u), heightAt: height }
}
/** From the southern end of the avenue, a little to the west so that nothing hides its own shadow. */
function sunAlong(u: Vector2): V3 {
  const s = u.y > 0 ? u.clone().negate() : u.clone()
  s.rotateAround(new Vector2(), -.13)
  return [s.x * .68, .73, -s.y * .68]
}
/** Height of `cityTreeGeometry()` before scaling. */
const TREE_M = 8

/** Ground heights on a half metre raster. Later shapes win, so a furnishing strip tops the bike lane beside it. */
function heights(shapes: { p: Vector2[]; h: number }[]) {
  const all = shapes.flatMap(s => s.p), CELL = .5
  const x0 = Math.min(0, ...all.map(q => q.x)), y0 = Math.min(0, ...all.map(q => q.y)), w = Math.ceil((Math.max(0, ...all.map(q => q.x)) - x0) / CELL) + 1
  const grid = new Float32Array(w * (Math.ceil((Math.max(0, ...all.map(q => q.y)) - y0) / CELL) + 1))
  for (const { p, h } of shapes) {
    // One row at a time: a strip crosses the row between pairs of edge hits.
    const lo = Math.floor((Math.min(...p.map(q => q.y)) - y0) / CELL), hi = Math.ceil((Math.max(...p.map(q => q.y)) - y0) / CELL)
    for (let r = lo; r < hi; r++) {
      const y = y0 + (r + .5) * CELL, hits: number[] = []
      for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const a = p[i]!, b = p[j]!; if (a.y > y !== b.y > y) hits.push((b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) }
      hits.sort((a, b) => a - b)
      for (let i = 0; i + 1 < hits.length; i += 2) for (let c = Math.ceil((hits[i]! - x0) / CELL - .5); x0 + (c + .5) * CELL < hits[i + 1]!; c++) grid[r * w + c] = h
    }
  }
  return (x: number, z: number) => { const c = Math.floor((x - x0) / CELL), r = Math.floor((-z - y0) / CELL); return c < 0 || c >= w || r < 0 ? 0 : grid[r * w + c] ?? 0 }
}
