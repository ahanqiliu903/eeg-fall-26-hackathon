import { BufferAttribute, BufferGeometry, Color, ShapeUtils, type Vector2 } from 'three'

export type V3 = [x: number, y: number, z: number]
const BLANK = [[-1, -1], [-1, -1], [-1, -1]]

/** Loose triangles for one merged static mesh, in Three.js space. */
export class Soup {
  pos: number[] = []; col: number[] = []; uv: number[] = []
  /** Set to mark the triangles that follow with `tag`, which shaders read as `aTag`. */
  tags: number[] | null = null
  tag = 0
  tri(p: number[][], c: Color, uv: number[][] = BLANK) {
    this.tags?.push(this.tag, this.tag, this.tag)
    for (let i = 0; i < 3; i++) { this.pos.push(...p[i]!); this.col.push(c.r, c.g, c.b); this.uv.push(...uv[i]!) }
  }
  quad(a: number[], b: number[], c: number[], d: number[], color: Color, uv?: number[][]) {
    this.tri([a, b, c], color, uv && [uv[0]!, uv[1]!, uv[2]!]); this.tri([a, c, d], color, uv && [uv[0]!, uv[2]!, uv[3]!])
  }
  /** Flat polygon facing up. Points are east, north. */
  polygon(p: Vector2[], y: number, c: Color, uv?: (p: Vector2) => number[]) {
    for (const t of ShapeUtils.triangulateShape(p, [])) {
      const v = t.map(i => [p[i]!.x, y, -p[i]!.y])
      const at = uv && t.map(i => uv(p[i]!)), up = ShapeUtils.area([p[t[0]!]!, p[t[1]!]!, p[t[2]!]!]) > 0
      this.tri(up ? v : v.reverse(), c, up ? at : at?.reverse())
    }
  }
  /** Square-section bar from a to b. `side` fixes its roll and is needed for vertical bars. */
  beam(a: V3, b: V3, w: number, h: number, c: Color, side?: V3, caps = false) {
    const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d) || 1
    d[0] /= l; d[1] /= l; d[2] /= l
    let s: V3 = side ?? [-d[2], 0, d[0]]
    const m = Math.hypot(...s) || 1
    s = [s[0] / m, s[1] / m, s[2] / m]
    const u: V3 = [s[1] * d[2] - s[2] * d[1], s[2] * d[0] - s[0] * d[2], s[0] * d[1] - s[1] * d[0]]
    const at = (p: V3, i: number, j: number) => [p[0] + s[0] * i * w / 2 + u[0] * j * h / 2, p[1] + s[1] * i * w / 2 + u[1] * j * h / 2, p[2] + s[2] * i * w / 2 + u[2] * j * h / 2]
    const ring = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const
    ring.forEach(([i, j], k) => {
      const [m2, n] = ring[(k + 1) % 4]!
      this.quad(at(a, i, j), at(a, m2, n), at(b, m2, n), at(b, i, j), c)
    })
    if (caps) for (const p of [a, b]) this.quad(at(p, -1, -1), at(p, 1, -1), at(p, 1, 1), at(p, -1, 1), c)
  }
  join(other: Soup) {
    for (const k of ['pos', 'col', 'uv'] as const) for (const v of other[k]) this[k].push(v)
  }
  get empty() { return !this.pos.length }
  build() {
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3))
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3))
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uv), 2))
    if (this.tags) g.setAttribute('aTag', new BufferAttribute(new Float32Array(this.tags), 1))
    g.computeVertexNormals()
    return g
  }
}
export function inside(p: Vector2[], x: number, y: number) {
  let hit = false
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const a = p[i]!, b = p[j]!
    if (a.y > y !== b.y > y && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) hit = !hit
  }
  return hit
}
