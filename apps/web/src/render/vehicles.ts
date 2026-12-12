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
} satisfies Record<string, VehicleModel>
export type ModelKey = keyof typeof MODELS

/** The wire has one passenger class; sedan or van is a cosmetic split by vehicle id. */
export const modelFor = (kind: 'passenger' | 'truck' | 'bus', hash: number): ModelKey =>
  kind === 'passenger' ? (hash % 10 < 6 ? 'sedan' : 'van') : kind
