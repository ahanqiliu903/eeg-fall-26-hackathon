import { Color, BoxGeometry, BufferAttribute, IcosahedronGeometry, MeshLambertMaterial, TorusGeometry, Vector3, type BufferGeometry } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { SimulationSnapshot } from '@interstate/contracts'
import type { Env } from './material'
import { Clock, hash } from './motion'

// People on foot and on bicycles. Positions are front centers, like vehicles, in Three.js space.
export interface Person {
  id: string
  /** 0..1, fixed by the id. It picks clothes, skin and height, so both universes show the same person. */
  look: number
  x: number; z: number; yaw: number
  /** Height of the feet, eased over curbs by whoever draws. NaN until then. */
  y: number
  fade: number
  seen: number
  leaving: boolean
  /** Metres covered on screen. Legs and pedals follow it. */
  walked: number
  moving: boolean
  // The last two poses the screen moves between.
  x0: number; z0: number; yaw0: number; x1: number; z1: number; yaw1: number
}
const TAU = Math.PI * 2
/** The short way round from a to b. */
const turn = (a: number, b: number) => { const d = (b - a) % TAU; return d > Math.PI ? d - TAU : d < -Math.PI ? d + TAU : d }

/** Straight lines between reports. Nobody is moved past the last one. */
export class Crowd {
  readonly people = new Map<string, Person>()
  private clock = new Clock(true)
  constructor(private kind: 'walkers' | 'cyclists') {}

  ingest(snap: SimulationSnapshot, now: number): boolean {
    if (!this.clock.accept(snap, now, () => this.advance(now), () => this.people.clear())) return false
    const present = new Set<string>()
    const put = (id: string, x: number, north: number, yaw: number) => {
      present.add(id)
      const z = -north, p = this.people.get(id)
      if (!p || p.leaving) {
        this.people.set(id, { id, look: hash(id) / 4294967296, x, z, yaw, y: NaN, fade: 0, seen: 1, leaving: false, walked: p?.walked ?? hash(id) % 7, moving: false,
          x0: x, z0: z, yaw0: yaw, x1: x, z1: z, yaw1: yaw })
        return
      }
      p.seen = 2
      p.x0 = p.x; p.z0 = p.z; p.yaw0 = p.yaw
      p.x1 = x; p.z1 = z; p.yaw1 = p.yaw + turn(p.yaw, yaw)
      p.moving = Math.hypot(x - p.x, z - p.z) > .12 * this.clock.spanSec
    }
    if (this.kind === 'walkers') for (const [id, x, y, yaw] of snap.walkers ?? []) put(id, x, y, yaw)
    else for (const c of snap.cyclists ?? []) put(c.id, c.x, c.y, c.yaw)
    for (const p of this.people.values()) {
      if (present.has(p.id)) continue
      if (p.leaving) { this.people.delete(p.id); continue }
      p.leaving = true; p.moving = false
      p.x0 = p.x1 = p.x; p.z0 = p.z1 = p.z; p.yaw0 = p.yaw1 = p.yaw
    }
    return true
  }

  advance(now: number): void {
    const u = this.clock.at(now)
    for (const p of this.people.values()) {
      p.fade = p.leaving ? 1 - u : p.seen < 2 ? u : 1
      const x = p.x0 + (p.x1 - p.x0) * u, z = p.z0 + (p.z1 - p.z0) * u
      p.walked += Math.hypot(x - p.x, z - p.z)
      p.x = x; p.z = z
      // People turn sooner than they arrive, so nobody walks sideways for long.
      p.yaw = p.yaw0 + (p.yaw1 - p.yaw0) * Math.min(1, u * 1.6)
      if (u >= 1) p.moving = false
    }
  }
}

// Bodies. Each vertex names its part, and the shader colours and moves parts per person.
const SKIN = 0, HAIR = 1, TOP = 2, LEGS = 3, DARK = 4, COAT = 5, BAG = 6, PACK = 7, METAL = 8
/** `swing`: share of the limb's movement this vertex takes, signed by side. `pivot`: height of the joint. */
type Limb = (x: number, y: number, z: number) => [swing: number, pivot: number]
const still: Limb = () => [0, 0]

function part(g: BufferGeometry, kind: number, limb: Limb = still): BufferGeometry {
  const flat = g.index ? g.toNonIndexed() : g, p = flat.attributes.position!
  flat.computeVertexNormals()
  const a = new Float32Array(p.count * 3)
  for (let i = 0; i < p.count; i++) a.set([kind, ...limb(p.getX(i), p.getY(i), p.getZ(i))], i * 3)
  flat.setAttribute('aPart', new BufferAttribute(a, 3)); flat.deleteAttribute('uv')
  return flat
}
/** Box from its lower centre. `taper` narrows the top. */
function box(x: number, y: number, z: number, l: number, h: number, w: number, taper = 1) {
  const g = new BoxGeometry(l, h, w), p = g.attributes.position!
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) { p.setX(i, p.getX(i) * taper); p.setZ(i, p.getZ(i) * taper) }
  return g.translate(x, y + h / 2, z)
}
/** Square bar between two points in the body's own space. */
function bar(a: [number, number, number], b: [number, number, number], w: number, w1 = w) {
  const A = new Vector3(...a), d = new Vector3(...b).sub(A), g = new BoxGeometry(w, d.length(), w), p = g.attributes.position!
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) { p.setX(i, p.getX(i) * w1 / w); p.setZ(i, p.getZ(i) * w1 / w) }
  g.translate(0, d.length() / 2, 0)
  // Roll about the sideways axis first, so bars in the plane of travel stay square to it.
  g.rotateX(Math.asin(d.z / d.length())); g.rotateZ(-Math.atan2(d.x, d.y))
  return g.translate(...a)
}
const ball = (r: number, x: number, y: number, z: number, sy = 1) => new IcosahedronGeometry(r, 1).scale(1, sy, 1).translate(x, y, z)

/** 1.72 m tall, facing +x, with the front of the body at x = 0. */
export function walkerGeometry(): BufferGeometry {
  const X = -.17, parts: BufferGeometry[] = []
  for (const s of [1, -1]) {
    const leg: Limb = () => [s, .88], arm: Limb = () => [-s * .75, 1.4]
    parts.push(part(box(X, .07, s * .095, .16, .81, .165, 1.1), LEGS, leg), part(box(X + .045, 0, s * .095, .28, .09, .13, .85), DARK, leg),
      part(box(X, .84, s * .285, .13, .58, .12, 1.1), TOP, arm), part(box(X, .73, s * .285, .09, .12, .085), SKIN, arm))
  }
  parts.push(
    part(box(X, .84, 0, .25, .6, .42, .92), TOP), part(box(X, .46, 0, .34, .46, .46, .82), COAT), part(box(X, 1.43, 0, .1, .1, .12), SKIN),
    part(ball(.122, X + .015, 1.59, 0, 1.12), SKIN), part(ball(.146, X - .034, 1.622, 0, 1), HAIR),
    part(box(X, .36, .37, .34, .36, .13), BAG, () => [-.35, 1.4]), part(box(X - .2, .95, 0, .17, .42, .3, .85), PACK))
  return mergeGeometries(parts)!
}
/** Bicycle and rider, 1.8 m long, front wheel at x = 0. */
export function cyclistGeometry(): BufferGeometry {
  const crank: [number, number, number] = [-.92, .3, 0], hip = [-1.14, .98], knee = [-.8, .72], R = .335
  const parts: BufferGeometry[] = [-R, -1.8 + R].map(x => part(new TorusGeometry(R - .02, .028, 4, 14).translate(x, R, 0), DARK))
  const frame = (a: [number, number, number], b: [number, number, number], w = .05) => parts.push(part(bar(a, b, w), METAL))
  frame([-1.8 + R, R, 0], crank); frame(crank, [-1.1, .88, 0]); frame([-1.8 + R, R, 0], [-1.06, .78, 0], .035); frame([-1.06, .78, 0], [-.56, .84, 0])
  frame(crank, [-.54, .76, 0], .06); frame([-R, R, 0], [-.57, .98, 0]); frame([-.54, 1, -.27], [-.54, 1, .27], .04)
  parts.push(part(box(-1.12, .88, 0, .26, .06, .14), DARK))
  for (const s of [1, -1]) {
    const z = s * .1
    parts.push(
      part(bar([hip[0]!, hip[1]!, z], [knee[0]!, knee[1]!, z], .17, .13), LEGS, (x, y) => [(x - hip[0]!) / (knee[0]! - hip[0]!) > .5 || y < .85 ? s * .5 : 0, 0]),
      part(bar([knee[0]!, knee[1]!, z], [crank[0], crank[1] + .04, z], .125, .1), LEGS, (_, y) => [y < .5 ? s : s * .5, 0]),
      part(box(crank[0] + .05, crank[1] - .04, z, .26, .08, .1), DARK, () => [s, 0]),
      part(bar([-.78, 1.42, s * .2], [-.56, 1.03, s * .23], .1, .08), TOP), part(box(-.54, 1, s * .23, .09, .08, .08), SKIN))
  }
  parts.push(part(bar([-1.14, .94, 0], [-.8, 1.48, 0], .27, .36), TOP), part(ball(.12, -.68, 1.64, 0, 1.12), SKIN), part(ball(.145, -.7, 1.69, 0, .85), HAIR),
    part(box(-1.5, .82, 0, .42, .4, .42), BAG))
  return mergeGeometries(parts)!
}

const glsl = (name: string, hexes: string[]) => `const vec3 ${name}[${hexes.length}] = vec3[](${hexes.map(h => { const c = new Color(h); return `vec3(${c.r.toFixed(4)},${c.g.toFixed(4)},${c.b.toFixed(4)})` }).join(',')});
vec3 pick_${name}(float s){ return ${name}[int(fract(s) * ${hexes.length}.)]; }`
const PALETTE = [
  glsl('SKINS', ['#f0c9a8', '#e0ac85', '#c98d62', '#a56a43', '#7d4c2f', '#5a3522']),
  glsl('HAIRS', ['#17120f', '#17120f', '#2c1e16', '#4a3020', '#7a5432', '#c29a5b', '#8d8a86', '#b8b5b0']),
  glsl('TOPS', ['#1d2024', '#2f3640', '#25344f', '#b98d5c', '#6f7378', '#59613f', '#7a2c33', '#d9d4c7', '#3c6475', '#c2483a', '#d6a032', '#8f7f9c', '#f0eee6', '#54453b']),
  glsl('TROUSERS', ['#2b3a52', '#1c1e22', '#3d4450', '#8a7c65', '#5b6068', '#37506e', '#262a30']),
  glsl('HELMETS', ['#f2f2ee', '#22262b', '#d9483b', '#2f74b5', '#e3b52e', '#22262b']),
  glsl('FRAMES', ['#c23b30', '#22262b', '#2c6fa8', '#d8d8d2', '#3f8a5a', '#22262b']),
  glsl('BAGS', ['#f4f1e8', '#b5342e', '#20242a', '#c8a06a', '#2f6b5c', '#e7b7c2']),
].join('\n')

/** Colours and limb movement for one merged body. `aAnim` is phase, stride, look. */
export function peopleMaterial(env: Env, riding: boolean): MeshLambertMaterial {
  const m = new MeshLambertMaterial({ color: '#ffffff' })
  m.onBeforeCompile = s => {
    s.uniforms.uXray = env.xray
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
attribute vec3 aPart; attribute vec3 aAnim; varying vec3 vPaint;
${PALETTE}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
int part = int(aPart.x + .5); float look = aAnim.z, coat = step(.42, fract(look * 31.)), bag = step(${riding ? '.6' : '.8'}, fract(look * 47.)), pack = step(.84, fract(look * 59.));
if (part == ${COAT} && coat < .5) transformed = vec3(-.17, .88, 0.);
if (part == ${BAG} && bag < .5) transformed = vec3(${riding ? '-1.4, .8' : '-.17, .9'}, 0.);
if (part == ${PACK} && pack < .5) transformed = vec3(-.17, 1.1, 0.);
${riding ? `if (aPart.y != 0.) { float a = -aAnim.x + (aPart.y < 0. ? 3.14159 : 0.), w = abs(aPart.y);
  transformed += vec3(cos(a) * .165 * w * w, sin(a) * .165 * w, 0.); }` : `float a = aPart.y * aAnim.y * .6 * sin(aAnim.x), h = aPart.z - transformed.y;
transformed.x += h * sin(a); transformed.y += h * (1. - cos(a)) + aAnim.y * .022 * abs(cos(aAnim.x));`}
vec3 topC = pick_TOPS(look * 13.);
vPaint = part == ${SKIN} ? pick_SKINS(look * 7.) : part == ${HAIR} ? ${riding ? 'pick_HELMETS(look * 17.)' : 'pick_HAIRS(look * 17.)'}
  : part == ${TOP} || part == ${COAT} ? topC : part == ${LEGS} ? pick_TROUSERS(look * 23.) : part == ${BAG} ? pick_BAGS(look * 91.)
  : part == ${PACK} ? pick_TROUSERS(look * 67.) : part == ${METAL} ? pick_FRAMES(look * 71.) : vec3(.018, .019, .022);`)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vPaint; uniform float uXray;')
      // X-Ray is about the lanes, so people step back to a cool grey but keep their outline.
      .replace('#include <color_fragment>', `vec3 grey = vec3(.30, .38, .42) * (.45 + dot(vPaint, vec3(.3, .55, .15)));
diffuseColor.rgb = mix(vPaint, grey, uXray * .8);`)
  }
  m.customProgramCacheKey = () => 'people' + riding
  return m
}
/** Metres per full cycle: two steps, or one turn of the pedals. */
export const STRIDE_M = 1.5, PEDAL_M = 4.6
