import { BoxGeometry, BufferAttribute, type BufferGeometry, Color } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

// Original low-poly bodies. Local axes: +x forward, y up, front bumper at x = 0.
// Vertex colour white takes the instance paint; darker parts keep their own shade.
type Part = [x: number, y: number, z: number, l: number, h: number, w: number, shade: string, taper?: number]
const PAINT = '#ffffff', GLASS = '#1a232b', TIRE = '#0d0d0f', TRIM = '#4a4d50', LAMP = '#fff6d8', TAIL = '#a3121c'

function body(parts: Part[]): BufferGeometry {
  const geos = parts.map(([x, y, z, l, h, w, shade, taper = 0]) => {
    const g = new BoxGeometry(l, h, w), p = g.attributes.position!, c = new Color(shade)
    for (let i = 0; i < p.count; i++) if (taper && p.getY(i) > 0) {
      p.setX(i, p.getX(i) - Math.sign(p.getX(i)) * taper); p.setZ(i, p.getZ(i) * .84)
    }
    g.translate(x - l / 2, y + h / 2, z)
    g.computeVertexNormals()
    const col = new Float32Array(p.count * 3)
    for (let i = 0; i < p.count; i++) c.toArray(col, i * 3)
    g.setAttribute('color', new BufferAttribute(col, 3))
    g.deleteAttribute('uv')
    return g
  })
  return mergeGeometries(geos)!
}
const wheels = (xs: number[], w: number, r = .66): Part[] =>
  xs.flatMap(x => [1, -1].map((s): Part => [x, 0, s * (w / 2 - .1), r, r, .24, TIRE]))
const lamps = (len: number, w: number, y: number): Part[] => [1, -1].flatMap((s): Part[] => [
  [.03, y, s * w * .36, .06, .16, .36, LAMP], [-len + .03, y + .08, s * w * .38, .06, .18, .3, TAIL]])

export interface VehicleModel { geometry: BufferGeometry; length: number; width: number; paints: string[] }
const CAR_PAINTS = ['#e9eae6', '#d4d7d8', '#9aa1a6', '#4b5258', '#25282c', '#a92f2b', '#2d5680', '#6f8798', '#b9a98a', '#3d5a49']

export const MODELS = {
  sedan: {
    length: 4.6, width: 1.84, paints: CAR_PAINTS,
    geometry: body([[0, .32, 0, 4.6, .62, 1.84, PAINT], [-1.25, .94, 0, 2.55, .5, 1.6, GLASS, .42], [-1.72, 1.42, 0, 1.6, .05, 1.3, PAINT], ...wheels([-.55, -3.35], 1.84), ...lamps(4.6, 1.84, .58)]),
  },
  van: {
    length: 5, width: 1.96, paints: CAR_PAINTS,
    geometry: body([[0, .34, 0, 5, .8, 1.96, PAINT], [-1.05, 1.14, 0, 3.8, .62, 1.78, GLASS, .28], [-1.4, 1.74, 0, 3.1, .07, 1.48, PAINT], ...wheels([-.6, -3.6], 1.96, .74), ...lamps(5, 1.96, .72)]),
  },
  bus: {
    length: 12.2, width: 2.55, paints: ['#e8e6dd', '#d9dcdf', '#7b5aa6'],
    geometry: body([[0, .4, 0, 12.2, 1.2, 2.55, PAINT], [-.05, 1.6, 0, 12.1, .95, 2.5, GLASS], [0, 2.55, 0, 12.2, .5, 2.55, PAINT], [-4, 3.05, 0, 3, .25, 1.7, TRIM], ...wheels([-2, -8.6], 2.55, .95), ...lamps(12.2, 2.55, .75)]),
  },
  truck: {
    length: 16.5, width: 2.6, paints: ['#f0efe9', '#e3e0d6', '#c8ccce', '#b6492c', '#2f5f86', '#d8a32c'],
    geometry: body([[0, .5, 0, 2.3, 1.1, 2.3, '#c9ccd0'], [-.9, 1.6, 0, 1.4, 1.2, 2.25, GLASS, .12], [-1.15, 2.75, 0, 1.6, .5, 2.2, '#c9ccd0', .2], [-2.3, .55, 0, 1.3, .35, 1.2, TRIM],
      [-3.1, 1.1, 0, 13.4, 2.85, 2.6, PAINT], [-3.3, .8, 0, 13, .3, 1.3, TRIM], ...wheels([-.7, -3, -4, -13.4, -14.5], 2.5, 1), ...lamps(16.5, 2.4, .8)]),
  },
  /** City traffic. The paint is fixed, so the instance colour stays white. */
  cab: {
    length: 4.85, width: 1.88, paints: ['#f2b01e'],
    geometry: body([[0, .32, 0, 4.85, .64, 1.88, PAINT], [-1.25, .96, 0, 2.75, .52, 1.64, GLASS, .4], [-1.75, 1.46, 0, 1.75, .05, 1.34, PAINT], [-2.3, 1.51, 0, .28, .18, .9, LAMP], ...wheels([-.55, -3.55], 1.88), ...lamps(4.85, 1.88, .6)]),
  },
  citybus: {
    length: 12.2, width: 2.55, paints: ['#ffffff'],
    geometry: body([[0, .36, 0, 12.2, .62, 2.55, '#1f4f9c'], [0, .98, 0, 12.2, .42, 2.56, '#f1f2ef'], [-.5, 1.4, 0, 11.5, 1.05, 2.5, GLASS], [0, 1.4, 0, .5, 1.5, 2.5, GLASS], [-.5, 2.45, 0, 11.7, .48, 2.55, '#f1f2ef'],
      [0, 2.5, 0, .5, .36, 2.3, '#22272c'], [.02, 2.56, 0, .06, .24, 1.7, '#ffb43a'], [-.04, .5, 0, .1, .2, 2.4, '#e8b52c'],
      ...[-.75, -5.4].map((x): Part => [x, .5, 1.24, 1.25, 1.95, .1, '#2b333b']), ...[-3.4, -8, -10].map((x): Part => [x, 1.4, 0, .16, 1.05, 2.54, '#f1f2ef']),
      [-1.8, 2.93, 0, 2.6, .24, 1.8, '#d9dcda'], [-8.6, 2.93, 0, 2.2, .3, 1.8, '#c5c9c9'], ...wheels([-2.3, -8.9], 2.55, .98), ...lamps(12.2, 2.55, .78)]),
  },
  boxtruck: {
    length: 7.6, width: 2.3, paints: ['#f0efe9', '#e3e0d6', '#8a5a34', '#c8ccce'],
    geometry: body([[0, .45, 0, 1.9, .85, 2.1, '#d7d9da'], [-.5, 1.3, 0, 1.35, .85, 2.05, GLASS, .16], [-.75, 2.12, 0, 1.1, .08, 1.7, '#d7d9da'], [-2, .75, 0, 5.6, 2.35, 2.3, PAINT], [-2, .5, 0, 5.4, .25, 1.4, TRIM], ...wheels([-.65, -5.6], 2.2, .85), ...lamps(7.6, 2.1, .7)]),
  },
} satisfies Record<string, VehicleModel>
export type ModelKey = keyof typeof MODELS
export const ROAD_MODELS: ModelKey[] = ['sedan', 'van', 'bus', 'truck'], CITY_MODELS: ModelKey[] = ['sedan', 'van', 'cab', 'citybus', 'boxtruck']

/** The wire has one passenger class; sedan or van is a cosmetic split by vehicle id. */
export const modelFor = (kind: 'passenger' | 'truck' | 'bus', hash: number): ModelKey =>
  kind === 'passenger' ? (hash % 10 < 6 ? 'sedan' : 'van') : kind
/** On a Manhattan street buses are city buses, and about one car in four is a yellow cab. Looks only, from the id. */
export const cityModelFor = (kind: 'passenger' | 'truck' | 'bus', hash: number, id: string): ModelKey =>
  kind === 'bus' ? 'citybus' : kind === 'truck' ? 'boxtruck' : /taxi|cab/i.test(id) || (hash >>> 8) % 4 === 0 ? 'cab' : modelFor(kind, hash)
