import { BufferAttribute, type BufferGeometry, ConeGeometry, CylinderGeometry, ExtrudeGeometry, IcosahedronGeometry, Shape, ShapeUtils, Vector2, Color } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { RoadScene } from '@interstate/contracts'
import type { LaneIndex } from './lanes'
import { City, type Place } from './city'
import { LaneGrid } from './roads'
import type { Street } from './street'
import { Soup, inside } from './soup'

type Item = RoadScene['scenery'][number]
export type Placed = [x: number, y: number, z: number, yaw: number, scale: number]
export interface SceneryGeometry {
  flats: BufferGeometry
  water: BufferGeometry | null
  /** Buildings. Cities come as many tiles so off-screen blocks are skipped. */
  blocks: BufferGeometry[]
  aircraft: Placed[]
  trees: Placed[]
  tanks: Placed[]
  places: Place[]
  boats: BufferGeometry | null
  bridges: { solid: BufferGeometry; detail: BufferGeometry; lights: Float32Array } | null
}

const ring = (f: Item['footprint']) => {
  const closed = f.length > 3 && f[0]![0] === f.at(-1)![0] && f[0]![1] === f.at(-1)![1]
  return (closed ? f.slice(0, -1) : f).map(([e, n]) => new Vector2(e, n))
}

// Tiny repeatable generator: scenery must look the same in both universes and every run.
const random = (seed: number) => () => (seed = seed * 16807 % 2147483647) / 2147483647
const col = (s: string) => new Color(s)
const FLAT: [RegExp, string, number][] = [
  [/runway/, '#4a4e53', -.12], [/taxiway/, '#6b6d6c', -.18], [/airport|apron/, '#8d9381', -.3],
  [/port|yard/, '#85857f', -.3], [/parking/, '#63676a', -.2],
]
/** Drawn by street.ts. */
const STREET_KIND = /^(surface:|street:|signal:|pier$|stop$|tree$)/
const STACK = ['#a4503a', '#35688b', '#4b7d5e', '#c08a35', '#8f9396', '#7a4456'].map(col)
const WALLS = ['#b9ab98', '#a7a49d', '#9b7a68', '#c6c1b5', '#8b929a', '#b08f78'].map(col)
const ROOFS = ['#77736c', '#8d8a84', '#5f6266', '#989389'].map(col)

export function buildScenery(scene: RoadScene, index: LaneIndex, street: Street | null = null): SceneryGeometry {
  const flats = new Soup(), water = new Soup(), blocks = new Soup()
  const aircraft: Placed[] = [], built: { p: Vector2[]; box: number[] }[] = []
  const rand = random(1414), grid = new LaneGrid(index)
  const city = new City((x, z, below) => grid.blocked(x, z, below), street?.cut.tags, street?.cut.churches)

  const polygon = (soup: Soup, p: Vector2[], y: number, c: Color) => soup.polygon(p, y, c)
  const line = (soup: Soup, f: Item['footprint'], width: number, y: number, c: Color, off = 0) => {
    for (let i = 1; i < f.length; i++) {
      const [ax, ay] = f[i - 1]!, [bx, by] = f[i]!, l = Math.hypot(bx - ax, by - ay) || 1
      const nx = -(by - ay) / l, ny = (bx - ax) / l, q = (x: number, n: number, k: number) => [x + nx * k, y, -(n + ny * k)]
      const a = q(ax, ay, off + width / 2), b = q(bx, by, off + width / 2), d = q(ax, ay, off - width / 2), e = q(bx, by, off - width / 2)
      soup.tri([d, e, b], c); soup.tri([d, b, a], c)
    }
  }
  const extrude = (p: Vector2[], h: number, wall: Color, roof: Color, windows: boolean) => {
    const ccw = ShapeUtils.area(p) > 0 ? p : [...p].reverse()
    let u = Math.floor(rand() * 40) * 10
    for (let i = 0; i < ccw.length; i++) {
      const a = ccw[i]!, b = ccw[(i + 1) % ccw.length]!, l = a.distanceTo(b)
      const A = [a.x, -.3, -a.y], B = [b.x, -.3, -b.y], C = [b.x, h, -b.y], D = [a.x, h, -a.y]
      const w = (k: number, v: number) => windows ? [u + k, v] : [-1, -1]
      blocks.tri([A, B, C], wall, [w(0, 0), w(l, 0), w(l, h)]); blocks.tri([A, C, D], wall, [w(0, 0), w(l, h), w(0, h)])
      u += Math.ceil(l / 10) * 10 + 10
    }
    polygon(blocks, ccw, h, roof)
  }

  for (const item of scene.scenery) {
    if (street && STREET_KIND.test(item.kind)) continue
    if (city.add(item)) continue
    const kind = item.kind.toLowerCase()
    if (/rail|\broad|street/.test(kind)) {
      const rail = /rail/.test(kind)
      line(flats, item.footprint, rail ? 13 : 9, -.16, col(rail ? '#7d766c' : '#70736f'))
      if (rail) for (const o of [-3.4, -2, 2, 3.4]) line(flats, item.footprint, .35, -.08, col('#3d3b39'), o)
      for (let i = 1; i < item.footprint.length; i++) {
        const [ax, ay] = item.footprint[i - 1]!, [bx, by] = item.footprint[i]!, l = Math.hypot(bx - ax, by - ay) || 1
        const p = [[ax, ay, 1], [bx, by, 1], [bx, by, -1], [ax, ay, -1]].map(([x, y, s]) => new Vector2(x! - (by - ay) / l * 12 * s!, y! + (bx - ax) / l * 12 * s!))
        built.push({ p, box: bounds(p) })
      }
      continue
    }
    const p = ring(item.footprint)
    if (p.length < 3) continue
    if (/water|bay|river/.test(kind)) { polygon(water, p, -.34, col('#ffffff')); built.push({ p, box: bounds(p) }); continue }
    if (/aircraft|plane/.test(kind)) {
      const c = p.reduce((s, q) => s.add(q), new Vector2()).divideScalar(p.length)
      const yaw = Math.atan2(p[1]!.y - p[0]!.y, p[1]!.x - p[0]!.x)
      aircraft.push([c.x, 0, -c.y, yaw, p[0]!.distanceTo(p[1]!) / 38])
      continue
    }
    const flat = FLAT.find(([re]) => re.test(kind))
    built.push({ p, box: bounds(p) })
    if (flat && !item.heightM) {
      polygon(flats, p, flat[2], col(flat[1]))
      if (/runway/.test(kind) && p.length === 4) runwayPaint(p, line.bind(null, flats))
      continue
    }
    if (!item.heightM) { polygon(flats, p, -.24, col('#8b8f84')); continue }
    const h = item.heightM
    if (/container/.test(kind)) {
      const tiers = Math.max(1, Math.round(h / 2.6))
      // Bays vary in colour along the stack instead of one solid slab.
      const n = Math.max(1, Math.round(p[0]!.distanceTo(p[1]!) / 12.6))
      for (let i = 0; i < n; i++) {
        const at = (a: Vector2, b: Vector2, t: number) => a.clone().lerp(b, t), g = .02
        extrude([at(p[0]!, p[1]!, i / n + g), at(p[0]!, p[1]!, (i + 1) / n - g), at(p[3] ?? p[0]!, p[2]!, (i + 1) / n - g), at(p[3] ?? p[0]!, p[2]!, i / n + g)],
          Math.max(2.6, (tiers - (rand() < .25 ? 1 : 0)) * 2.6), STACK[Math.floor(rand() * 6)]!, STACK[Math.floor(rand() * 6)]!, false)
      }
    } else if (/tower/.test(kind)) {
      extrude(p, h * .8, col('#cfccc4'), col('#8f9294'), false)
      const c = p.reduce((s, q) => s.add(q), new Vector2()).divideScalar(p.length)
      extrude(p.map(q => q.clone().sub(c).multiplyScalar(1.5).add(c)), h, col('#e1ded5'), col('#6f767b'), false)
    } else if (/terminal/.test(kind)) extrude(p, h, col('#d8d6cf'), col('#eceae3'), true)
    else if (/warehouse/.test(kind)) extrude(p, h * .7, col('#c5c2b8'), rand() < .5 ? col('#dddbd3') : col('#aaa9a3'), false)
    else extrude(p, h, WALLS[Math.floor(rand() * 6)]!, ROOFS[Math.floor(rand() * 4)]!, true)
  }

  // Trees go only where no road, building, bay or airfield is.
  const trees: Placed[] = city.used ? city.trees(rand, (x, z, r) => grid.clear(x, z, r)) : []
  const [x0, z0] = index.min, [x1, z1] = index.max
  if (!city.used && !street) for (let i = 0; i < 26000 && trees.length < 4200; i++) {
    const x = x0 - 500 + rand() * (x1 - x0 + 1000), z = z0 - 500 + rand() * (z1 - z0 + 1000)
    const grove = Math.sin(x * .011 + Math.sin(z * .007) * 2) + Math.sin(z * .013 + Math.cos(x * .006) * 2)
    if (grove < .35 + rand() * .9 || !grid.clear(x, z, 17)) continue
    if (built.some(({ p, box }) => x > box[0]! && x < box[1]! && -z > box[2]! && -z < box[3]! && inside(p, x, -z))) continue
    trees.push([x, -.4, z, rand() * 6.28, .7 + rand() * .8])
  }
  const { flats: streets, tiles, boats, bridges } = city.build()
  flats.join(streets)
  return {
    flats: flats.build(), water: water.empty ? null : water.build(), blocks: blocks.empty ? tiles : [blocks.build(), ...tiles],
    aircraft, trees, tanks: city.tanks, places: city.places, boats, bridges,
  }
}

const bounds = (p: Vector2[]) => [Math.min(...p.map(q => q.x)) - 8, Math.max(...p.map(q => q.x)) + 8, Math.min(...p.map(q => q.y)) - 8, Math.max(...p.map(q => q.y)) + 8]

function runwayPaint(p: Vector2[], line: (f: [number, number, number][], w: number, y: number, c: Color, off?: number) => void) {
  // Long axis runs between the midpoints of the two short edges.
  const short = p[0]!.distanceTo(p[1]!) < p[1]!.distanceTo(p[2]!)
  const [a, b, c, d] = short ? [p[0]!, p[1]!, p[2]!, p[3]!] : [p[1]!, p[2]!, p[3]!, p[0]!]
  const s = a.clone().add(b).multiplyScalar(.5), e = c.clone().add(d).multiplyScalar(.5), w = a.distanceTo(b), l = s.distanceTo(e)
  const at = (m: number): [number, number, number] => { const q = s.clone().lerp(e, m / l); return [q.x, q.y, 0] }
  const white = new Color('#dcdcd4')
  for (let m = 70; m < l - 90; m += 61) line([at(m), at(m + 37)], 1.4, -.05, white)
  for (const m of [8, l - 48]) for (let k = -5; k <= 5; k++) if (k) line([at(m), at(m + 40)], w / 22, -.05, white, k * w / 12)
  for (const k of [-1, 1]) {
    line([at(0), at(l)], .9, -.05, white, k * (w / 2 - 1.5))
    for (const m of [300, l - 345]) if (l > 900) line([at(m), at(m + 45)], 7, -.05, white, k * w * .22)
  }
}

const paint = (g: BufferGeometry, hex: string) => {
  const c = new Color(hex), n = g.attributes.position!.count, a = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) c.toArray(a, i * 3)
  g.setAttribute('color', new BufferAttribute(a, 3)); g.deleteAttribute('uv')
  return g.index ? g.toNonIndexed() : g
}
/** Generic twin-jet, 38 m long, nose toward +x. */
export function aircraftGeometry() {
  const slab = (pts: number[][], h: number, y: number, hex: string) => {
    const g = new ExtrudeGeometry(new Shape(pts.map(([x, z]) => new Vector2(x, z))), { depth: h, bevelEnabled: false })
    g.rotateX(Math.PI / 2); g.translate(0, y, 0); return paint(g, hex)
  }
  const hull = new CylinderGeometry(2, 2, 27, 12); hull.rotateZ(Math.PI / 2); hull.translate(0, 4, 0)
  const nose = new ConeGeometry(2, 5, 12); nose.rotateZ(-Math.PI / 2); nose.translate(16, 4, 0)
  const tail = new ConeGeometry(2, 8, 12); tail.rotateZ(Math.PI / 2); tail.translate(-17.4, 4.4, 0)
  const fin = new ExtrudeGeometry(new Shape([[-13, 5], [-18, 13], [-21, 13], [-19, 5]].map(([x, y]) => new Vector2(x, y))), { depth: .5, bevelEnabled: false })
  const jets = [-6, 6].map(z => { const g = new CylinderGeometry(1.1, 1, 4, 10); g.rotateZ(Math.PI / 2); g.translate(3, 2.3, z); return paint(g, '#8c9299') })
  return mergeGeometries([
    paint(hull, '#f1f1ec'), paint(nose, '#e4e5e2'), paint(tail, '#f1f1ec'), paint(fin, '#2c5e93'), ...jets,
    slab([[5, 0], [-5, 18], [-8, 18], [-4, 0], [-8, -18], [-5, -18]], .5, 3.4, '#d3d6d8'),
    slab([[-14, 0], [-19, 7], [-21, 7], [-19, 0], [-21, -7], [-19, -7]], .4, 5.4, '#d3d6d8'),
  ])!
}
/** Street tree: a clear trunk and a narrow crown, so shopfronts and people show beneath it. 8 m tall. */
export function cityTreeGeometry() {
  const trunk = new CylinderGeometry(.11, .17, 3.4, 6); trunk.translate(0, 1.7, 0)
  const crown = [[0, 5.4, 0, 1.6, 1.3], [.95, 4.5, .7, 1.2, .95], [-.95, 4.8, -.6, 1.25, .95], [.75, 5.9, -.8, 1.05, 1], [-.5, 6.2, .75, 1.05, 1], [.1, 6.9, -.1, .95, 1.15]].map(([x, y, z, r, s], i) => {
    const g = new IcosahedronGeometry(r!, 1); g.scale(1, s!, 1); g.rotateY(i * 1.3); g.translate(x!, y!, z!); g.computeVertexNormals(); return paint(g, ['#f4f4e6', '#dfe6c8', '#e6e8d0', '#fff3cf', '#f2f2dc', '#fffbe6'][i]!)
  })
  return mergeGeometries([paint(trunk, '#6a5646'), ...crown])!
}
export function treeGeometry() {
  const trunk = new CylinderGeometry(.35, .5, 3, 5); trunk.translate(0, 1.5, 0)
  const a = new IcosahedronGeometry(3, 0); a.scale(1, 1.15, 1); a.translate(0, 5.2, 0)
  const b = new IcosahedronGeometry(2, 0); b.translate(1.5, 4, 1.1)
  return mergeGeometries([paint(trunk, '#5d4a3a'), paint(a, '#ffffff'), paint(b, '#dfe6d8')])!
}
