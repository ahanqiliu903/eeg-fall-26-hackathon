import { BufferAttribute, BufferGeometry } from 'three'
import type { RoadScene } from '@interstate/contracts'
import { deckTest } from './bridges'
import { samplePath, type LaneIndex, type LanePath } from './lanes'

/** Grows typed arrays for one merged mesh. */
class Mesh {
  pos: number[] = []; col: number[] = []; uv: number[] = []; lane: number[] = []; idx: number[] = []
  quad(a: number[], b: number[], c: number[], d: number[], rgb: readonly number[], lane = 0, uv = [0, 0, 1, 0, 1, 1, 0, 1]) {
    const i = this.pos.length / 3
    this.pos.push(...a, ...b, ...c, ...d)
    for (let k = 0; k < 4; k++) { this.col.push(rgb[0]!, rgb[1]!, rgb[2]!); this.lane.push(lane) }
    this.uv.push(...uv)
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3)
  }
  box(cx: number, y: number, cz: number, w: number, h: number, d: number, dx: number, dz: number, rgb: readonly number[]) {
    // w runs along (dx, dz), d across it.
    const c = (u: number, v: number, t: number) => [cx + dx * u * w / 2 - dz * v * d / 2, y + t * h, cz + dz * u * w / 2 + dx * v * d / 2]
    const top = rgb, side = rgb.map(v => v * 0.82)
    this.quad(c(-1, 1, 1), c(1, 1, 1), c(1, -1, 1), c(-1, -1, 1), top)
    this.quad(c(-1, 1, 0), c(1, 1, 0), c(1, 1, 1), c(-1, 1, 1), side)
    this.quad(c(1, -1, 0), c(-1, -1, 0), c(-1, -1, 1), c(1, -1, 1), side)
    this.quad(c(1, 1, 0), c(1, -1, 0), c(1, -1, 1), c(1, 1, 1), side)
    this.quad(c(-1, -1, 0), c(-1, 1, 0), c(-1, 1, 1), c(-1, -1, 1), side)
  }
  build(): BufferGeometry {
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3))
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3))
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uv), 2))
    g.setAttribute('aLane', new BufferAttribute(new Float32Array(this.lane), 1))
    g.setIndex(new BufferAttribute(new Uint32Array(this.idx), 1))
    g.computeVertexNormals()
    return g
  }
}

export interface RoadGeometry {
  structure: BufferGeometry // shoulders, deck edges, parapets, piers, toll plazas
  asphalt: BufferGeometry // one strip per lane, `aLane` indexes LaneIndex.list
  paint: BufferGeometry
  overlay: BufferGeometry // lane strips for X-Ray, closures and selection
  /** Light pole positions and the pavement height beneath, [x, y, z, dirX, dirZ]. */
  lamps: number[][]
  home: { x: number; y: number; z: number }
}

const CONCRETE = [0.60, 0.59, 0.56], SHOULDER = [0.235, 0.24, 0.245], EDGE = [0.69, 0.68, 0.65]
const ASPHALT = [0.165, 0.172, 0.182], DECK = [0.205, 0.21, 0.22], TOLL = [0.33, 0.33, 0.325]
const WHITE = [0.9, 0.9, 0.88], YELLOW = [0.93, 0.69, 0.16]
const SHOULDER_M = 2.1, BRIDGE_Y = 4.2, DECK_M = 1.3

const isToll = (p: LanePath, name: string) => /toll/i.test(p.lane.surface) || /\b(toll )?plaza\b/i.test(name)

/** Cross-section frames along a lane, with mitred normals so strips have no cracks. */
function frames(p: LanePath) {
  const n = p.cum.length, out: { x: number; y: number; z: number; rx: number; rz: number; s: number }[] = []
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1) * 3, b = Math.min(n - 1, i + 1) * 3
    const dx = p.pts[b]! - p.pts[a]!, dz = p.pts[b + 2]! - p.pts[a + 2]!, l = Math.hypot(dx, dz) || 1
    out.push({ x: p.pts[i * 3]!, y: p.pts[i * 3 + 1]!, z: p.pts[i * 3 + 2]!, rx: -dz / l, rz: dx / l, s: p.cum[i]! })
  }
  return out
}

/** `city` streets are drawn from their surfaces, so lanes there only carry clicks, X-Ray and closures. */
export function buildRoads(scene: RoadScene, index: LaneIndex, city = false): RoadGeometry {
  const structure = new Mesh(), asphalt = new Mesh(), paint = new Mesh(), overlay = new Mesh()
  const lamps: number[][] = []
  const names = new Map(scene.roadSegments.map(s => [s.id, s.name]))
  const grid = new LaneGrid(index), onDeck = deckTest(scene)
  const at = (f: ReturnType<typeof frames>[number], side: number, up: number) => [f.x + f.rx * side, f.y + up, f.z + f.rz * side]

  for (const p of index.list) {
    const fs = frames(p), half = p.lane.widthM / 2, toll = isToll(p, names.get(p.lane.segmentId) ?? '')
    const junction = p.id.startsWith(':') // SUMO internal lane: pavement only, no painted lines
    const edgeLine = (a: typeof fs[number], b: typeof fs[number], s: 1 | -1) => {
      const w = half - .02
      paint.quad(at(a, s * w + .08, .085), at(b, s * w + .08, .085), at(b, s * w - .08, .085), at(a, s * w - .08, .085), s > 0 ? WHITE : YELLOW)
    }
    const mid = p.length / 2 // overlay u is metres from mid-lane, where the engine puts obstructions
    for (let i = 1; i < fs.length; i++) {
      const a = fs[i - 1]!, b = fs[i]!, high = (a.y + b.y) / 2 > BRIDGE_Y
      asphalt.quad(at(a, half, .04), at(b, half, .04), at(b, -half, .04), at(a, -half, .04), toll ? TOLL : high ? DECK : ASPHALT, p.index)
      const inset = half - .12
      overlay.quad(at(a, inset, .13), at(b, inset, .13), at(b, -inset, .13), at(a, -inset, .13), WHITE, p.index,
        [a.s - mid, 0, b.s - mid, 0, b.s - mid, 1, a.s - mid, 1])
      if (city) continue
      const deck = onDeck((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2)
      for (const side of [1, -1] as const) {
        if (side > 0 ? p.right : p.left) continue
        if (deck) {
          if (!junction) edgeLine(a, b, side)
          continue
        }
        const e = half + SHOULDER_M, s = side
        const strip = (u0: number, u1: number, y0: number, y1: number, c: readonly number[]) => s > 0
          ? structure.quad(at(a, u1, y1), at(b, u1, y1), at(b, u0, y0), at(a, u0, y0), c)
          : structure.quad(at(a, -u0, y0), at(b, -u0, y0), at(b, -u1, y1), at(a, -u1, y1), c)
        strip(half - .2, e, .0, .0, SHOULDER)
        const edge = { x: (a.x + b.x) / 2 + (a.rx + b.rx) / 2 * s * (e + .4), z: (a.z + b.z) / 2 + (a.rz + b.rz) / 2 * s * (e + .4) }
        // No parapet across the mouth of a merge, where another lane runs alongside at the same height.
        const open = grid.covers(edge.x, edge.z, (a.y + b.y) / 2, 2.2, p)
        if ((a.y > 1 || b.y > 1) && !open) {
          strip(e, e, .0, .95, EDGE); strip(e, e + .35, .95, .95, EDGE); strip(e + .35, e + .35, .95, 0, CONCRETE)
        }
        // Low ramps sit on walls down to the ground; high decks get a slab edge and stand on piers.
        if (a.y > .05 || b.y > .05) {
          const da = a.y < BRIDGE_Y ? -a.y : -DECK_M, db = b.y < BRIDGE_Y ? -b.y : -DECK_M
          const o = e + .35
          if (s > 0) structure.quad(at(a, o, da), at(b, o, db), at(b, o, .0), at(a, o, .0), CONCRETE)
          else structure.quad(at(b, -o, db), at(a, -o, da), at(a, -o, .0), at(b, -o, .0), CONCRETE)
        }
        if (!junction && !toll && !open) edgeLine(a, b, side)
      }
    }
    if (city) continue
    if (p.left && !junction && !toll) {
      const s0: { x: number; y: number; z: number; dx: number; dy: number; dz: number } = { x: 0, y: 0, z: 0, dx: 1, dy: 0, dz: 0 }
      for (let s = 3; s + 3 < p.length; s += 12.2) { // 10 ft dash, 30 ft gap
        const a = { ...samplePath(p, s, s0) }, b = { ...samplePath(p, s + 3.05, s0) }
        const q = (o: typeof a, w: number) => [o.x + o.dz * w, o.y + .085, o.z - o.dx * w]
        paint.quad(q(a, half - .09), q(b, half - .09), q(b, half + .09), q(a, half + .09), WHITE)
      }
    }
    if (!p.right) { // once per carriageway
      let width = p.lane.widthM, l: LanePath | undefined = p
      const seen = new Set([p.id])
      while (l?.left && !seen.has(l.left)) { seen.add(l.left); l = index.byId.get(l.left); width += l?.lane.widthM ?? 0 }
      const centre = -(width - p.lane.widthM) / 2
      for (let s = 18; s < p.length; s += 38) {
        const o = samplePath(p, s), rx = -o.dz, rz = o.dx
        const x = o.x + rx * centre, z = o.z + rz * centre
        if (o.y > BRIDGE_Y && !onDeck(o.x, o.y, o.z)) {
          const n = width > 9 ? 2 : 1
          for (let k = 0; k < n; k++) {
            const u = n === 1 ? 0 : (k - .5) * width * .62
            const px = x + rx * u, pz = z + rz * u
            if (!grid.blocked(px, pz, o.y - 3)) structure.box(px, 0, pz, 1.7, o.y - DECK_M, 1.7, o.dx, o.dz, CONCRETE)
          }
          structure.box(x, o.y - DECK_M - .9, z, 1.9, 1, width + 2, o.dx, o.dz, CONCRETE)
        }
      }
      if (!junction) for (let s = 24; s < p.length; s += 52) {
        const o = samplePath(p, s), u = p.lane.widthM / 2 + SHOULDER_M + .3
        if (onDeck(o.x, o.y, o.z)) continue // the main cables are strung with lights
        lamps.push([o.x - o.dz * u, o.y, o.z + o.dx * u, o.dz, -o.dx])
      }
      if (toll && p.next.length && p.length > 60) tollPlaza(structure, p, width, centre)
    }
  }
  return { structure: structure.build(), asphalt: asphalt.build(), paint: paint.build(), overlay: overlay.build(), lamps, home: homeOf(index, grid) }
}

function tollPlaza(m: Mesh, p: LanePath, width: number, centre: number) {
  const o = samplePath(p, p.length * .55), rx = -o.dz, rz = o.dx, w = p.lane.widthM
  m.box(o.x + rx * centre, o.y + 6.2, o.z + rz * centre, 11, 1.1, width + 8, o.dx, o.dz, [.86, .86, .83])
  m.box(o.x + rx * centre, o.y + 7.3, o.z + rz * centre, 4, .5, width + 4, o.dx, o.dz, [.12, .42, .29])
  for (let u = w / 2; u >= -width + w / 2 - .01; u -= w) {
    m.box(o.x + rx * u, o.y, o.z + rz * u, 15, .35, .9, o.dx, o.dz, [.78, .7, .35])
    m.box(o.x + rx * u, o.y + .35, o.z + rz * u, 3, 2.4, .85, o.dx, o.dz, [.75, .78, .78])
    m.box(o.x + rx * u, o.y, o.z + rz * u, .5, 6.2, .5, o.dx, o.dz, CONCRETE)
  }
}

/** Camera home: where roads cross over each other, or the middle of the network when none do. */
function homeOf(index: LaneIndex, grid: LaneGrid) {
  let x = 0, z = 0, w = 0
  for (const p of index.list) for (let s = 0; s < p.length; s += 10) {
    const o = samplePath(p, s)
    if (o.y > 3 && grid.blocked(o.x, o.z, o.y - 3)) { x += o.x; z += o.z; w++ }
  }
  return w ? { x: x / w, y: 0, z: z / w } : { x: (index.min[0] + index.max[0]) / 2, y: 0, z: (index.min[1] + index.max[1]) / 2 }
}

/** Coarse spatial hash of lane points for clearance checks. */
export class LaneGrid {
  private cells = new Map<string, { x: number; y: number; z: number; p: LanePath }[]>()
  private static CELL = 24
  constructor(index: LaneIndex) {
    for (const p of index.list) for (let s = 0; s <= p.length; s += 5) {
      const { x, y, z } = samplePath(p, s), k = this.key(x, z)
      const c = this.cells.get(k), v = { x, y, z, p }
      if (c) c.push(v); else this.cells.set(k, [v])
    }
  }
  private key(x: number, z: number) { return Math.floor(x / LaneGrid.CELL) + ',' + Math.floor(z / LaneGrid.CELL) }
  private *near(x: number, z: number, r: number) {
    const n = Math.ceil(r / LaneGrid.CELL)
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
      const c = this.cells.get(this.key(x + i * LaneGrid.CELL, z + j * LaneGrid.CELL))
      if (c) yield* c
    }
  }
  /** Is there other pavement here at about this height? */
  covers(x: number, z: number, y: number, r: number, self: LanePath) {
    for (const q of this.near(x, z, r)) if (q.p !== self && Math.abs(q.y - y) < 1 && Math.hypot(q.x - x, q.z - z) < r + q.p.lane.widthM / 2) return true
    return false
  }
  /** Would a pier here stand on a road below? */
  blocked(x: number, z: number, below: number) {
    for (const q of this.near(x, z, 6)) if (q.y < below && Math.hypot(q.x - x, q.z - z) < q.p.lane.widthM / 2 + 2.4) return true
    return false
  }
  clear(x: number, z: number, r: number) {
    for (const q of this.near(x, z, r)) if (Math.hypot(q.x - x, q.z - z) < r) return false
    return true
  }
}
