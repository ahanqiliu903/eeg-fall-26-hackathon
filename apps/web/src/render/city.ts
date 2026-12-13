import { Color, CylinderGeometry, ConeGeometry, BoxGeometry, ShapeUtils, Vector2, type BufferGeometry } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { RoadScene } from '@interstate/contracts'
import { addBridge, type BridgeSoups } from './bridges'
import { Soup, inside } from './soup'
import type { Placed } from './scenery'

type Item = RoadScene['scenery'][number]
export interface Place { name: string; x: number; y: number; z: number }
const hex = (...s: string[]) => s.map(x => new Color(x))
const WALL: Record<string, Color[]> = {
  city: hex('#b3a08b', '#a39280', '#8d6d5e', '#bfb5a4', '#928d85', '#b1a799', '#7d6b60', '#94685a'),
  brick: hex('#8f6353', '#9b6f5d', '#80584c', '#a38069', '#9f8c79', '#8a6557'),
  stone: hex('#cabfa8', '#beb4a2', '#d2c9b6', '#aaa395', '#b9a78e'),
  glass: hex('#7895a5', '#668698', '#8aa3ae', '#587687', '#92a6a8'),
  steel: hex('#c6cdd1'),
}
const ROOF = hex('#8b857b', '#9d988e', '#706c67', '#a8a297', '#7e776d')
const PYRAMID: Record<string, Color> = { copper: new Color('#79a894'), gold: new Color('#e0b63e'), stone: new Color('#c9c0ae') }
const LAND = new Color('#a9a69b'), STREET = new Color('#686a6b'), PARK = new Color('#6d8052'), PIER = new Color('#b3a78f')
const TILE = 640
const EXPECTED = /^(land|park|pier|street:|building:|pyramid:|landmark:|bridge:|place$|camera_home$|ferry$|ship$|barge$)/

/** Dense-city scenery kinds. Everything is merged by map tile, so a close view draws only nearby blocks. */
export class City {
  private tiles = new Map<string, Soup>()
  private flats = new Soup()
  private bridges: BridgeSoups = { solid: new Soup(), detail: new Soup(), lights: [] }
  private footprints = new Map<string, Vector2[][]>()
  private parks: Vector2[][] = []
  private boats = new Soup()
  tanks: Placed[] = []
  places: Place[] = []
  used = false

  /** `tags` numbers buildings that can be cut away on their own. Their rooftop tanks then join the wall mesh. */
  constructor(private blocked: (x: number, z: number, below: number) => boolean, private tags?: Map<string, number>, private churches?: Set<number>) {}

  /** Returns false for kinds this map does not know. */
  add(item: Item): boolean {
    if (!EXPECTED.test(item.kind)) return false
    this.used = true
    const [kind, style = ''] = item.kind.split(':') as [string, string?], f = item.footprint
    if (kind === 'bridge') addBridge(this.bridges, style, f, item.heightM, this.blocked)
    else if (kind === 'place') this.places.push({ name: item.id, x: f[0]![0], y: item.heightM, z: -f[0]![1] })
    else if (kind === 'street') this.street(f, Number(style) || 9)
    else if (kind === 'ferry' || kind === 'ship' || kind === 'barge') this.boat(kind, f)
    else if (kind !== 'camera_home') {
      const raw = f.map(([e, n]) => new Vector2(e, n)), p = ShapeUtils.area(raw) > 0 ? raw : raw.reverse()
      const base = f[0]![2]
      if (p.length < 3) return true
      if (kind === 'land') this.flats.polygon(p, -.3, LAND)
      else if (kind === 'park') { this.flats.polygon(p, -.22, PARK); this.parks.push(p) }
      else if (kind === 'pier') { this.flats.polygon(p, item.heightM, PIER); this.walls(this.flats, p, -.4, item.heightM, PIER, false) }
      else this.building(kind, style, p, base, item.heightM, this.tags?.get(item.id))
    }
    return true
  }

  private tile(p: Vector2[]) {
    const key = Math.floor(p[0]!.x / TILE) + ',' + Math.floor(p[0]!.y / TILE)
    let s = this.tiles.get(key)
    if (!s) { this.tiles.set(key, s = new Soup()); if (this.tags) s.tags = [] }
    return s
  }
  private walls(m: Soup, p: Vector2[], y0: number, y1: number, c: Color, windows: boolean) {
    let u = Math.floor(Math.abs(p[0]!.x * 7 + p[0]!.y * 3)) % 40 * 10 + (this.churches?.has(m.tag) ? 20000 : 0)
    for (let i = 0; i < p.length; i++) {
      const a = p[i]!, b = p[(i + 1) % p.length]!, l = a.distanceTo(b)
      m.quad([a.x, y0, -a.y], [b.x, y0, -b.y], [b.x, y1, -b.y], [a.x, y1, -a.y], c,
        windows ? [[u, y0], [u + l, y0], [u + l, y1], [u, y1]] : undefined)
      u += Math.ceil(l / 10) * 10 + 10
    }
  }
  private building(kind: string, style: string, p: Vector2[], base: number, top: number, tag = 0) {
    const m = this.tile(p), y0 = base > 0 ? base : -.3
    m.tag = tag
    const hash = Math.floor(Math.abs(Math.sin(p[0]!.x * 12.9 + p[0]!.y * 78.2) * 43758.5)), pick = <T,>(a: T[]) => a[hash % a.length]!
    const mid = p.reduce((s, q) => s.add(q), new Vector2()).divideScalar(p.length)
    if (kind === 'pyramid') {
      const c = PYRAMID[style] ?? PYRAMID.copper!
      for (let i = 0; i < p.length; i++) { const a = p[i]!, b = p[(i + 1) % p.length]!; m.tri([[a.x, y0, -a.y], [b.x, y0, -b.y], [mid.x, top, -mid.y]], c) }
      return
    }
    if (base <= 0) { const key = Math.floor(mid.x / 100) + ',' + Math.floor(mid.y / 100), a = this.footprints.get(key); if (a) a.push(p); else this.footprints.set(key, [p]) }
    if (kind === 'landmark' && style === 'rink') return this.rink(m, p, top)
    if (kind === 'landmark' && style === 'one_wtc') return this.oneWtc(m, p, mid, top)
    if (kind === 'landmark' && style === 'pier17') {
      this.walls(m, p, y0, top * .72, WALL.glass![0]!, true)
      this.walls(m, p, top * .72, top, new Color('#e9ece9'), false)
      return m.polygon(p, top, new Color('#8fa873')) // the rooftop lawn and stage
    }
    if (style === 'steel') this.ripple(m, p, y0, top)
    else this.walls(m, p, y0, top, pick(WALL[style] ?? WALL.city!), !this.tags || top > 6) // statue bases have no windows
    m.polygon(p, top, pick(ROOF))
    const area = ShapeUtils.area(p)
    if (top > 17 && top < 90 && base <= 0 && area > 170 && area < 2500 && hash % 10 < 3 && style !== 'glass' && inside(p, mid.x, mid.y))
      if (this.tags) bakeTank(m, mid.x, top, -mid.y, 1 + hash % 4 * .12)
      else this.tanks.push([mid.x, top, -mid.y, hash % 6, 1 + hash % 4 * .12])
  }
  /** Ice inside a low rail, with a worn centre circle and lines. */
  private rink(m: Soup, p: Vector2[], y: number) {
    const ice = new Color('#dcecf3'), line = new Color('#8fb6cc'), rail = new Color('#e9e5da'), at = (q: Vector2, h: number): [number, number, number] => [q.x, h, -q.y]
    const mid = p.reduce((s, q) => s.add(q), new Vector2()).divideScalar(p.length)
    m.polygon(p, y, ice)
    p.forEach((a, i) => { const b = p[(i + 1) % p.length]!; m.beam(at(a, y + .45), at(b, y + .45), .3, 1.1, rail) })
    for (let i = 0; i < 24; i++) {
      const c = (k: number, r: number) => at(new Vector2(mid.x + Math.cos(k / 12 * Math.PI) * r, mid.y + Math.sin(k / 12 * Math.PI) * r), y + .02)
      m.quad(c(i, 4), c(i, 4.35), c(i + 1, 4.35), c(i + 1, 4), line)
    }
  }
  /** 8 Spruce Street's folded steel skin. */
  private ripple(m: Soup, p: Vector2[], y0: number, top: number) {
    const rows = Math.max(1, Math.round((top - y0) / 9)), c = WALL.steel![0]!
    let run = 0
    for (let i = 0; i < p.length; i++) {
      const a = p[i]!, b = p[(i + 1) % p.length]!, l = a.distanceTo(b), n = Math.max(1, Math.round(l / 5)), nx = (b.y - a.y) / l, ny = -(b.x - a.x) / l
      const at = (k: number, r: number) => {
        const s = run + l * k / n, y = y0 + (top - y0) * r / rows, edge = k === 0 || k === n ? 0 : 1
        const d = edge * (1.1 + 1.1 * Math.sin(s * .42 + Math.sin(y * .045) * 2.2)), t = k / n
        return [a.x + (b.x - a.x) * t + nx * d, y, -(a.y + (b.y - a.y) * t + ny * d)]
      }
      for (let k = 0; k < n; k++) for (let r = 0; r < rows; r++) {
        const u0 = run + l * k / n, u1 = run + l * (k + 1) / n, v0 = y0 + (top - y0) * r / rows, v1 = y0 + (top - y0) * (r + 1) / rows
        m.quad(at(k, r), at(k + 1, r), at(k + 1, r + 1), at(k, r + 1), c, [[u0, v0], [u1, v0], [u1, v1], [u0, v1]])
      }
      run += l
    }
  }
  /** Square base, square top turned 45 degrees, eight tall triangles between them, then the mast. */
  private oneWtc(m: Soup, p: Vector2[], mid: Vector2, top: number) {
    const glass = WALL.glass!, base = 57, q = p.slice(0, 4).map(v => v.clone().sub(mid))
    const size = q[0]!.length() / Math.SQRT2 * 2 > 70 ? 61 / (q[0]!.length() * Math.SQRT2) : 1
    const low = q.map(v => v.clone().multiplyScalar(size).add(mid)), high = low.map((v, i) => v.clone().add(low[(i + 1) % 4]!).multiplyScalar(.5))
    this.walls(m, low, -.3, base, new Color('#a9bcc4'), false)
    low.forEach((a, i) => {
      const b = low[(i + 1) % 4]!, t = high[i]!, s = high[(i + 3) % 4]!, w = a.distanceTo(b)
      m.tri([[a.x, base, -a.y], [b.x, base, -b.y], [t.x, top, -t.y]], glass[1]!, [[0, base], [w, base], [w / 2, top]])
      m.tri([[a.x, base, -a.y], [t.x, top, -t.y], [s.x, top, -s.y]], glass[2]!, [[0, base], [w * .35, top], [-w * .35 + w, top]])
    })
    m.polygon(high, top, ROOF[0]!)
    const mast = new Color('#dfe4e6')
    for (const [y0, y1, w] of [[top, top + 14, 20], [top + 14, top + 60, 5], [top + 60, 541, 2.4]] as const)
      m.beam([mid.x, y0, -mid.y], [mid.x, y1, -mid.y], w, w, mast, [1, 0, 0], true)
  }
  private street(f: Item['footprint'], width: number) {
    for (let i = 1; i < f.length; i++) {
      const [ax, ay] = f[i - 1]!, [bx, by] = f[i]!, l = Math.hypot(bx - ax, by - ay) || 1, nx = -(by - ay) / l * width / 2, ny = (bx - ax) / l * width / 2
      this.flats.quad([ax + nx, -.13, -(ay + ny)], [ax - nx, -.13, -(ay - ny)], [bx - nx, -.13, -(by - ny)], [bx + nx, -.13, -(by + ny)], STREET)
    }
  }
  private boat(kind: string, f: Item['footprint']) {
    const [ax, ay] = f[0]!, [bx, by] = f[1]!, l = Math.hypot(bx - ax, by - ay), dx = (bx - ax) / l, dz = -(by - ay) / l
    const at = (s: number, y: number): [number, number, number] => [ax + dx * s, y, -ay + dz * s]
    const w = kind === 'ferry' ? l * .24 : l * .17, hull = new Color(kind === 'ferry' ? (l > 60 ? '#e2762c' : '#f2f3ef') : kind === 'ship' ? '#2b2f33' : '#7a4436')
    const box = (s0: number, s1: number, y0: number, y1: number, width: number, c: Color) =>
      this.boats.beam(at(s0, (y0 + y1) / 2), at(s1, (y0 + y1) / 2), width, y1 - y0, c, undefined, true)
    box(l * .06, l * .94, -.5, l * .05, w, hull); box(0, l, l * .02, l * .05, w * .6, hull)
    if (kind === 'ferry') {
      box(l * .14, l * .84, l * .05, l * .1, w * .84, new Color('#f4f4ef')); box(l * .5, l * .78, l * .1, l * .14, w * .6, new Color(l > 60 ? '#e2762c' : '#4d8fc0'))
    } else if (kind === 'ship') for (const s of [.25, .5, .74]) { // the museum ships' bare masts
      const spar = new Color('#8b6f4c'), yard = (y: number, r: number) => {
        const c = at(l * s, y); this.boats.beam([c[0] - dz * r, y, c[2] + dx * r], [c[0] + dz * r, y, c[2] - dx * r], .4, .4, spar)
      }
      this.boats.beam(at(l * s, 2), at(l * s, l * .62), .7, .7, spar, [dx, 0, dz]); yard(l * .3, l * .13); yard(l * .42, l * .1); yard(l * .52, l * .07)
    }
  }

  trees(rand: () => number, clear: (x: number, z: number, r: number) => boolean): Placed[] {
    const out: Placed[] = []
    for (const p of this.parks) {
      const xs = p.map(v => v.x), ys = p.map(v => v.y), x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0
      const want = Math.min(260, ShapeUtils.area(p) / 150)
      for (let i = 0, n = 0; i < want * 4 && n < want; i++) {
        const x = x0 + rand() * w, y = y0 + rand() * h
        if (!inside(p, x, y) || !clear(x, -y, 12)) continue
        if (this.footprints.get(Math.floor(x / 100) + ',' + Math.floor(y / 100))?.some(b => inside(b, x, y))) continue
        out.push([x, -.3, -y, rand() * 6.28, .7 + rand() * .6]); n++
      }
    }
    return out.slice(0, 5200)
  }
  build() {
    return {
      flats: this.flats, tiles: [...this.tiles.values()].map(s => s.build()), boats: this.boats.empty ? null : this.boats.build(),
      bridges: this.bridges.solid.empty ? null : { solid: this.bridges.solid.build(), detail: this.bridges.detail.build(), lights: new Float32Array(this.bridges.lights) },
    }
  }
}

const WOOD = new Color('#7a573f'), LOW = [[-3, -1], [-3, -1], [-3, -1]] // marks parts that vanish into a cut-away roof
function bakeTank(m: Soup, x: number, y: number, z: number, scale: number) {
  const g = tankGeometry().toNonIndexed(), p = g.attributes.position!
  for (let i = 0; i < p.count; i += 3) m.tri([0, 1, 2].map(k => [x + p.getX(i + k) * scale, y + p.getY(i + k) * scale, z + p.getZ(i + k) * scale]), WOOD, LOW)
  g.dispose()
}
/** Rooftop water tank: the small detail that says New York from low altitude. */
export function tankGeometry(): BufferGeometry {
  const drum = new CylinderGeometry(2, 2, 3.6, 9); drum.translate(0, 5, 0)
  const cap = new ConeGeometry(2.25, 1.5, 9); cap.translate(0, 7.5, 0)
  const legs = [[-1.2, -1.2], [1.2, -1.2], [1.2, 1.2], [-1.2, 1.2]].map(([x, z]) => { const g = new BoxGeometry(.25, 3.2, .25); g.translate(x!, 1.6, z!); return g })
  return mergeGeometries([drum, cap, ...legs])!
}
