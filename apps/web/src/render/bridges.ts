import { Color, ExtrudeGeometry, Path, Shape } from 'three'
import type { Point, RoadScene } from '@interstate/contracts'
import { Soup, type V3 } from './soup'

// Suspension bridges from six surveyed points: street, anchorage, tower, tower, anchorage, street.
// Point heights are deck heights; the item height is the tower top.
interface Look {
  width: number; cables: number[]; truss: number; steel: Color; cable: Color; road: Color
  tower: 'stone' | 'portal' | 'lattice'; hungSides: boolean
}
const c = (s: string) => new Color(s)
const STONE = c('#b09a7c'), STONE_DARK = c('#96836a'), WALK = c('#a98558'), MASONRY = c('#b5aa97')
const LOOKS: Record<string, Look> = {
  brooklyn: { width: 26, cables: [-12.4, -4, 4, 12.4], truss: 4.5, steel: c('#8d8371'), cable: c('#cfc9bb'), road: c('#4b4c4d'), tower: 'stone', hungSides: true },
  manhattan: { width: 36, cables: [-17, -6.5, 6.5, 17], truss: 7.5, steel: c('#4f7d9c'), cable: c('#6d95b0'), road: c('#48494b'), tower: 'portal', hungSides: true },
  williamsburg: { width: 36, cables: [-17, -8, 8, 17], truss: 11, steel: c('#a4655a'), cable: c('#b98a80'), road: c('#48494b'), tower: 'lattice', hungSides: false },
}

export interface BridgeSoups { solid: Soup; detail: Soup; lights: number[] }

export function addBridge(out: BridgeSoups, name: string, points: Point[], top: number, blocked: (x: number, z: number, below: number) => boolean) {
  const look = LOOKS[name] ?? LOOKS.manhattan!
  if (points.length !== 6) return
  const { solid, detail, lights } = out
  const P = points.map(([e, n, u]): V3 => [e, u, -n])
  const cum = [0]
  for (let i = 1; i < 6; i++) cum.push(cum[i - 1]! + Math.hypot(P[i]![0] - P[i - 1]![0], P[i]![2] - P[i - 1]![2]))
  const [, sA, s1, s2, sB, end] = cum as [number, number, number, number, number, number]

  const frame = (s: number) => {
    let i = 1
    while (i < 5 && cum[i]! < s) i++
    const a = P[i - 1]!, b = P[i]!, l = cum[i]! - cum[i - 1]! || 1, t = (s - cum[i - 1]!) / l
    const dx = (b[0] - a[0]) / l, dz = (b[2] - a[2]) / l
    // The main span crowns a few metres at the middle.
    const crown = i === 3 ? 4 * t * (1 - t) * 4 : 0
    return { x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t + crown, z: a[2] + (b[2] - a[2]) * t, dx, dz }
  }
  const put = (f: ReturnType<typeof frame>, off: number, up: number): V3 => [f.x - f.dz * off, f.y + up, f.z + f.dx * off]
  const half = look.width / 2

  // Deck, with its stiffening trusses.
  const steps = Math.ceil(end / 12), deckLine = Array.from({ length: steps + 1 }, (_, i) => frame(end * i / steps))
  for (let i = 1; i <= steps; i++) {
    const a = deckLine[i - 1]!, b = deckLine[i]!, s = end * (i - .5) / steps, spans = s > sA && s < sB
    solid.quad(put(a, -half, 0), put(b, -half, 0), put(b, half, 0), put(a, half, 0), look.road)
    // Walls carry the low end of an approach; above 5 m streets pass underneath.
    const depth = (y: number) => spans ? -1.6 : y > 9 ? -2.4 : y > 5 ? -1.2 : -y
    const under = depth(a.y), underB = depth(b.y)
    solid.quad(put(a, -half, under), put(b, -half, underB), put(b, half, underB), put(a, half, under), look.steel)
    for (const o of [-half, half]) {
      solid.quad(put(a, o, under), put(b, o, underB), put(b, o, .9), put(a, o, .9), spans ? look.steel : MASONRY)
      if (!spans) continue
      solid.beam(put(a, o, look.truss), put(b, o, look.truss), .8, .8, look.steel)
      detail.beam(put(a, o, i % 2 ? .4 : look.truss), put(b, o, i % 2 ? look.truss : .4), .4, .4, look.steel)
      detail.beam(put(a, o, .4), put(a, o, look.truss), .4, .4, look.steel, [a.dx, 0, a.dz])
    }
    if (look.tower === 'stone' && spans) { // raised promenade down the middle
      solid.quad(put(a, -2.6, 4.2), put(b, -2.6, 4.2), put(b, 2.6, 4.2), put(a, 2.6, 4.2), WALK)
      solid.quad(put(a, -2.6, 3.4), put(b, -2.6, 3.4), put(b, -2.6, 4.2), put(a, -2.6, 4.2), look.steel)
      solid.quad(put(a, 2.6, 3.4), put(b, 2.6, 3.4), put(b, 2.6, 4.2), put(a, 2.6, 4.2), look.steel)
    }
    for (const o of [-half * .5, half * .5]) detail.quad(put(a, o - .12, .06), put(b, o - .12, .06), put(b, o + .12, .06), put(a, o + .12, .06), CENTRE)
  }
  // Approach piers stand clear of any simulated road below.
  for (const [from, to] of [[0, sA], [sB, end]] as const) for (let s = from + 18; s < to - 12; s += 32) {
    const f = frame(s)
    if (f.y > 6) for (const o of [-half * .7, half * .7]) {
      const p = put(f, o, 0)
      if (!blocked(p[0], p[2], f.y - 3)) solid.beam([p[0], -.4, p[2]], [p[0], f.y - 2.2, p[2]], 4, 3, MASONRY, [f.dx, 0, f.dz])
    }
  }
  // Masonry anchorages.
  for (const s of [sA, sB]) {
    const f = frame(s)
    if (!blocked(f.x, f.z, f.y - 3)) solid.beam([f.x, -.4, f.z], [f.x, f.y - 1.7, f.z], 42, look.width + 4, look.tower === 'stone' ? STONE : MASONRY, [f.dx, 0, f.dz])
  }

  // Main cables: a parabola over the river and shallower ones down to the anchorages.
  const sag = look.tower === 'stone' ? 4.5 : 6
  const cableAt = (s: number) => {
    if (s >= s1 && s <= s2) { const t = (s - s1) / (s2 - s1), low = frame((s1 + s2) / 2).y + sag; return low + (top - low) * (2 * t - 1) ** 2 }
    const left = s < s1, t = left ? (s - sA) / (s1 - sA) : (sB - s) / (sB - s2), foot = frame(left ? sA : sB).y + 1
    return foot + (top - foot) * (look.hungSides ? t * t * .62 + t * .38 : t)
  }
  for (const o of look.cables) {
    const n = 72
    for (let i = 1; i <= n; i++) {
      const a = sA + (sB - sA) * (i - 1) / n, b = sA + (sB - sA) * i / n, fa = frame(a), fb = frame(b)
      solid.beam(put(fa, o, cableAt(a) - fa.y), put(fb, o, cableAt(b) - fb.y), .95, .95, look.cable)
    }
    for (let s = sA + 9; s < sB - 6; s += 9) {
      const over = s > s1 && s < s2, f = frame(s), h = cableAt(s) - f.y
      if (!over && !look.hungSides || h < 2 || Math.abs(s - s1) < 8 || Math.abs(s - s2) < 8) continue
      detail.beam(put(f, o, .5), put(f, o, h), .22, .22, look.cable, [f.dx, 0, f.dz])
    }
    if (Math.abs(o) > 10) for (let s = sA; s <= sB; s += 24) { const f = frame(s), p = put(f, o, cableAt(s) - f.y + 1); lights.push(...p) }
    // Brooklyn's diagonal stays fan out from the tower tops and cross the suspenders.
    if (look.tower === 'stone') for (const s0 of [s1, s2]) for (const dir of [-1, 1]) for (let k = 1; k <= 9; k++) {
      const f = frame(s0), g = frame(s0 + dir * k * 14)
      detail.beam(put(f, o, top - f.y - 2), put(g, o, .8), .2, .2, look.cable)
    }
  }
  for (const s of [s1, s2]) {
    const f = frame(s), dir: V3 = [f.dx, 0, f.dz], flat = { ...f, y: 0 }
    if (look.tower === 'stone') stoneTower(solid, flat, put, f.y, top)
    else steelTower(solid, flat, put, f.y, top, look, dir)
  }
}
const CENTRE = c('#d9d5c8')

type Frame = { x: number; y: number; z: number; dx: number; dz: number }
type Put = (f: Frame, off: number, up: number) => V3

/** Two pointed arches through a granite slab, stepping in above the road. */
function stoneTower(m: Soup, f: Frame, put: Put, deck: number, top: number) {
  const slab = (half: number, y0: number, y1: number, depth: number, arches: boolean, color: Color) => {
    const s = new Shape()
    s.moveTo(-half, y0); s.lineTo(half, y0); s.lineTo(half, y1); s.lineTo(-half, y1); s.closePath()
    if (arches) for (const mid of [-8.2, 8.2]) {
      const h = new Path(), w = 5.2, foot = deck + .4, spring = deck + 22, apex = deck + 34
      h.moveTo(mid - w, foot); h.lineTo(mid - w, spring)
      h.quadraticCurveTo(mid - w * .85, apex - 5, mid, apex); h.quadraticCurveTo(mid + w * .85, apex - 5, mid + w, spring)
      h.lineTo(mid + w, foot); h.closePath(); s.holes.push(h)
    }
    const g = new ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 6 }).toNonIndexed(), p = g.attributes.position!
    for (let i = 0; i < p.count; i += 3) m.tri([0, 1, 2].map(k => {
      const along = p.getZ(i + k) - depth / 2, q = put(f, p.getX(i + k), p.getY(i + k))
      return [q[0] + f.dx * along, q[1], q[2] + f.dz * along]
    }), color)
    g.dispose()
  }
  slab(22.5, -.4, deck - 4, 19, false, STONE_DARK)
  slab(20.6, deck - 4, top - 5, 14.5, true, STONE)
  for (const o of [-18.4, 0, 18.4]) { // buttresses
    const b = put(f, o, deck - 4), t = put(f, o, top - 9)
    m.beam(b, t, 17.6, 3.6, STONE, [f.dx, 0, f.dz], true)
  }
  slab(22, top - 5, top - 2, 17, false, STONE_DARK)
  slab(21, top - 2, top, 15.6, false, STONE)
}

function steelTower(m: Soup, f: Frame, put: Put, deck: number, top: number, look: Look, dir: V3) {
  const { steel, cables } = look, lattice = look.tower === 'lattice'
  const post = (o: number, y0: number, y1: number, w: number, d: number) => m.beam(put(f, o, y0), put(f, o, y1), d, w, steel, dir, true)
  const brace = (a: number, ya: number, b: number, yb: number, w: number) => m.beam(put(f, a, ya), put(f, b, yb), w, w, steel)
  m.beam(put(f, 0, -.4), put(f, 0, 7), 20, look.width + 12, MASONRY, dir, true)
  if (!lattice) {
    for (const o of cables) { post(o, 7, top, 3, 7.5); m.beam(put(f, o, top), put(f, o, top + 3.4), 3, 3, look.cable, dir, true) }
    const [a, b, d, e] = cables as [number, number, number, number]
    for (const [l, r] of [[a, b], [d, e]] as const) for (const [y0, y1] of [[8, deck - 3], [deck + 12, deck + 32], [deck + 32, top - 9]] as const) {
      brace(l, y0, r, y1, 1.1); brace(r, y0, l, y1, 1.1); brace(l, y1, r, y1, 1.8)
    }
    // Arched portal over the middle roadway.
    for (let i = 0; i < 10; i++) {
      const u0 = i / 10 * 2 - 1, u1 = (i + 1) / 10 * 2 - 1, y = (u: number) => top - 21 + 11 * Math.sqrt(1 - u * u)
      m.quad(put(f, u0 * d, y(u0)), put(f, u1 * d, y(u1)), put(f, u1 * d, top - 5), put(f, u0 * d, top - 5), steel)
    }
    m.beam(put(f, a - 2, top - 4), put(f, e + 2, top - 4), 9, 3.4, steel, undefined, true)
    m.beam(put(f, a, deck - 4), put(f, e, deck - 4), 6, 3, steel)
    return
  }
  // Williamsburg: plain leaning legs, heavy cross bracing, no arch.
  const legs = [-1, 1] as const, at = (y: number) => 21 - 4.5 * (y / top)
  for (const s of legs) for (const along of [-5, 5]) {
    const shift = (p: V3, k: number): V3 => [p[0] + f.dx * k, p[1], p[2] + f.dz * k]
    m.beam(shift(put(f, s * at(7), 7), along * 1.35), shift(put(f, s * at(top), top), along * .5), 2, 2.6, steel, dir, true)
    m.beam(shift(put(f, s * (at(7) - 11), 7), along * 1.35), shift(put(f, s * (at(top) - 10), top), along * .5), 1.8, 2, steel, dir, true)
    for (let y = 8; y < top - 12; y += 13) {
      brace(s * at(y), y, s * (at(y + 13) - 10.5), y + 13, .8); brace(s * (at(y) - 11), y, s * at(y + 13), y + 13, .8)
    }
  }
  for (const [y0, y1] of [[10, deck - 4], [deck + 16, deck + 33], [deck + 33, top - 4]] as const) {
    brace(-at(y0) + 8, y0, at(y1) - 8, y1, 1.3); brace(at(y0) - 8, y0, -at(y1) + 8, y1, 1.3)
    m.beam(put(f, -at(y1), y1), put(f, at(y1), y1), 4, 2, steel)
  }
  m.beam(put(f, -at(top) - 1, top), put(f, at(top) + 1, top), 8, 2.6, steel, undefined, true)
}

/** Whether a lane point rests on one of the scene's bridge decks, which bring their own structure. */
export function deckTest(scene: RoadScene): (x: number, y: number, z: number) => boolean {
  const spans = scene.scenery.flatMap(s => {
    const look = s.kind.startsWith('bridge:') ? LOOKS[s.kind.slice(7)] : undefined
    return look ? s.footprint.slice(1).map((b, i) => ({ a: s.footprint[i]!, b, half: look.width / 2 })) : []
  })
  return (x, y, z) => spans.some(({ a, b, half }) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy)
    const s = ((x - a[0]) * dx + (-z - a[1]) * dy) / l, off = Math.abs((x - a[0]) * dy - (-z - a[1]) * dx) / l
    const h = y - a[2] - (b[2] - a[2]) * s / l
    return s >= -1 && s <= l + 1 && off < half && h > -1 && h < 5.5 // the main span crowns by 4 m
  })
}
