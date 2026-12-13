import type { SimulationSnapshot, VehicleState } from '@interstate/contracts'
import { projectOnto, samplePath, type LaneIndex, type LanePath, type Sample } from './lanes'

// Turns engine snapshots into continuous motion. Cars follow lane geometry between two
// reported positions, so they stay on ramps even when a 60x frame spans 170 m.
// Nothing is predicted: the last reported position is where a car stops.

/** Travel along `a`, easing across to `b` when the two differ (a lane change). */
interface Piece { a: LanePath; b: LanePath; from: number; to: number }
export interface Track {
  id: string
  kind: VehicleState['class']
  hash: number
  lengthM: number
  speed: number
  braking: boolean
  /** Number of snapshots the car has been seen in, up to 2; used for fade in. */
  seen: number
  leaving: boolean
  laneId: string
  pieces: Piece[]
  total: number
  v0: number
  v1: number
  /** Straight-line fallback when no lane route links the two reports. */
  jump: { x: number; y: number; z: number } | null
  // Displayed pose, written every frame.
  pos: Sample
  rear: { x: number; y: number; z: number }
  fade: number
}

export const hash = (s: string) => {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return (h ^ (h >>> 13)) >>> 0
}
const MAX_HOPS = 12
const tmp: Sample = { x: 0, y: 0, z: 0, dx: 1, dy: 0, dz: 0 }

/** Wall time against simulation time: how far between the last two reports the screen should be. */
export class Clock {
  private session = ''
  private simSec = -1
  private arrived = 0
  private interval = 120
  /** Simulated seconds between the last two reports. */
  spanSec = 1
  /** `eager` takes the first measured gap as it is, so people do not dash and wait while the guess settles. */
  constructor(private eager = false) {}
  /** True when the frame carries new simulation time. `freeze` fixes the pose on screen before the estimate changes. */
  accept(snap: Pick<SimulationSnapshot, 'scenarioId' | 'simSec'>, now: number, freeze: () => void, clear: () => void): boolean {
    if (snap.scenarioId !== this.session || snap.simSec < this.simSec) {
      // New session: its clock and travellers have nothing to do with what is on screen.
      clear(); this.simSec = -1; this.interval = 120; this.session = snap.scenarioId
    }
    if (snap.simSec === this.simSec) return false
    const first = this.simSec < 0
    if (!first) {
      freeze()
      // Pauses and reconnects must not teach the clock a very long interval.
      const gap = Math.min(1200, Math.max(40, now - this.arrived))
      this.interval = this.spanSec === snap.simSec - this.simSec ? this.interval * 0.7 + gap * 0.3 : gap
    }
    this.spanSec = first ? this.eager ? 0 : 1 : snap.simSec - this.simSec
    this.simSec = snap.simSec
    this.arrived = now
    return true
  }
  /** 0 at the previous report, 1 at the last one and for as long as nothing newer comes. */
  at(now: number): number { return Math.min(1, (now - this.arrived) / (this.interval * 1.08)) }
}

export class Motion {
  readonly tracks = new Map<string, Track>()
  private clock = new Clock()
  private routes = new Map<string, string[] | null>()
  constructor(readonly index: LaneIndex) {}

  /** Returns true when the frame carried new simulation time. */
  ingest(snap: SimulationSnapshot, now: number): boolean {
    if (!this.clock.accept(snap, now, () => this.advance(now), () => this.tracks.clear())) return false
    const present = new Set<string>()
    for (const v of snap.vehicles) {
      const lane = this.index.byId.get(v.laneId)
      if (!lane) continue
      present.add(v.id)
      const s = projectOnto(lane, v.x, -v.y)
      const old = this.tracks.get(v.id)
      if (!old || old.leaving) { this.tracks.set(v.id, this.spawn(v, lane, s)); continue }
      const at = this.where(old)
      old.v0 = old.speed; old.v1 = v.speedMps
      old.braking = v.speedMps < old.speed - 0.4 || v.speedMps < 0.5
      old.speed = v.speedMps; old.lengthM = v.lengthM; old.laneId = v.laneId
      old.seen = 2
      this.setRoute(old, at.lane, at.s, lane, s)
    }
    for (const t of this.tracks.values()) {
      if (present.has(t.id)) continue
      if (t.leaving) { this.tracks.delete(t.id); continue }
      // Left the network: finish the lane it was on for at most one interval while fading.
      const at = this.where(t)
      t.leaving = true
      t.v0 = t.v1 = 0
      t.jump = null
      t.pieces = [{ a: at.lane, b: at.lane, from: at.s, to: Math.max(at.s, Math.min(at.lane.length, at.s + t.speed * this.clock.spanSec)) }]
      t.total = t.pieces[0]!.to - at.s
    }
    return true
  }

  /** Move every displayed pose to wall time `now` (ms). */
  advance(now: number): void {
    const u = this.clock.at(now)
    for (const t of this.tracks.values()) {
      t.fade = t.leaving ? 1 - u : t.seen < 2 ? u : 1
      const s = this.distance(t, u)
      this.pose(t, s, u)
    }
  }

  private spawn(v: VehicleState, lane: LanePath, s: number): Track {
    return {
      id: v.id, kind: v.class, hash: hash(v.id), lengthM: v.lengthM, speed: v.speedMps, braking: false, seen: 1, leaving: false,
      laneId: v.laneId, pieces: [{ a: lane, b: lane, from: s, to: s }], total: 0, v0: v.speedMps, v1: v.speedMps, jump: null,
      pos: samplePath(lane, s), rear: { x: 0, y: 0, z: 0 }, fade: 0,
    }
  }

  /** Cubic progress that matches the reported speeds at both ends, when they agree with the distance. */
  private distance(t: Track, u: number): number {
    const a = t.v0 * this.clock.spanSec, b = t.v1 * this.clock.spanSec, d = t.total
    if (t.leaving || d <= 0 || a > 2.9 * d || b > 2.9 * d) return d * u
    const u2 = u * u, u3 = u2 * u
    return (u3 - 2 * u2 + u) * a + (3 * u2 - 2 * u3) * d + (u3 - u2) * b
  }

  private pose(t: Track, dist: number, u: number): void {
    const last = t.pieces.length - 1
    let left = dist, i = 0
    while (i < last && left > t.pieces[i]!.to - t.pieces[i]!.from) { left -= t.pieces[i]!.to - t.pieces[i]!.from; i++ }
    const p = t.pieces[i]!, span = p.to - p.from
    const s = span < 0 ? p.from + span * u : p.from + left
    this.sample(p, s, t.pos)
    if (t.jump) {
      const k = 1 - u
      t.pos.x += t.jump.x * k; t.pos.y += t.jump.y * k; t.pos.z += t.jump.z * k
    }
    const back = s - t.lengthM
    // Trailing end stays on the previous piece after a joint, so long trucks bend into ramps.
    const prev = back < 0 && i > 0 ? t.pieces[i - 1]! : p
    this.sample(prev, prev === p ? back : prev.to + back, tmp)
    if (t.jump) { t.rear.x = t.pos.x - t.pos.dx * t.lengthM; t.rear.y = t.pos.y; t.rear.z = t.pos.z - t.pos.dz * t.lengthM }
    else { t.rear.x = tmp.x; t.rear.y = tmp.y; t.rear.z = tmp.z }
  }

  private sample(p: Piece, s: number, out: Sample): Sample {
    samplePath(p.a, s, out)
    if (p.a === p.b) return out
    const { x, y, z } = out
    const u = Math.max(0, Math.min(1, (s - p.from) / (p.to - p.from || 1)))
    const k = u * u * (3 - 2 * u)
    samplePath(p.b, s * p.b.length / (p.a.length || 1), out)
    out.x = x + (out.x - x) * k; out.y = y + (out.y - y) * k; out.z = z + (out.z - z) * k
    return out
  }

  /** Lane and distance currently on screen, so a new report never makes a car jump. */
  private where(t: Track): { lane: LanePath; s: number } {
    let best = t.pieces[t.pieces.length - 1]!.b, s = 0, d = Infinity
    for (const p of t.pieces) for (const lane of p.a === p.b ? [p.a] : [p.b, p.a]) {
      const at = projectOnto(lane, t.pos.x, t.pos.z)
      const q = samplePath(lane, at, tmp), e = Math.hypot(q.x - t.pos.x, q.y - t.pos.y, q.z - t.pos.z)
      if (e < d - 0.01) { d = e; best = lane; s = at }
    }
    return { lane: best, s }
  }

  private setRoute(t: Track, a: LanePath, from: number, b: LanePath, to: number): void {
    const { x, y, z } = t.pos
    t.jump = null
    const hops = a === b ? [] : this.route(a, b)
    if (!hops) {
      t.pieces = [{ a: b, b, from: to, to }]; t.total = 0
      samplePath(b, to, tmp)
      t.jump = { x: x - tmp.x, y: y - tmp.y, z: z - tmp.z }
      return
    }
    const pieces: Piece[] = []
    let enter = a, cur = a, s = from
    for (const id of hops) {
      const lane = this.index.byId.get(id)!
      if (cur.left === id || cur.right === id) { cur = lane; continue }
      pieces.push({ a: enter, b: cur, from: s, to: Math.max(s, enter.length) })
      enter = cur = lane; s = 0
    }
    // Distances on a blended piece are measured on the lane it starts from.
    pieces.push({ a: enter, b: cur, from: s, to: enter === cur ? to : to * enter.length / (cur.length || 1) })
    t.pieces = pieces
    t.total = pieces.reduce((sum, p) => sum + Math.max(0, p.to - p.from), 0)
    samplePath(a, from, tmp)
    const off = Math.hypot(x - tmp.x, y - tmp.y, z - tmp.z)
    // Interrupted lane change: ease out the leftover sideways offset.
    if (off > 0.05) t.jump = { x: x - tmp.x, y: y - tmp.y, z: z - tmp.z }
  }

  /** Shortest lane sequence from a to b, over successors and neighbours. */
  private route(a: LanePath, b: LanePath): string[] | null {
    const key = a.id + '\n' + b.id
    const hit = this.routes.get(key)
    if (hit !== undefined) return hit
    const from = new Map<string, string>([[a.id, '']])
    let edge = [a.id], found = false
    for (let hop = 0; hop < MAX_HOPS && edge.length && !found; hop++) {
      const nextEdge: string[] = []
      for (const id of edge) {
        const lane = this.index.byId.get(id)!
        for (const n of [...lane.next, lane.left, lane.right]) {
          if (!n || from.has(n) || !this.index.byId.has(n)) continue
          from.set(n, id); nextEdge.push(n)
          if (n === b.id) { found = true; break }
        }
        if (found) break
      }
      edge = nextEdge
    }
    let path: string[] | null = null
    if (found) { path = []; for (let id = b.id; id !== a.id; id = from.get(id)!) path.unshift(id) }
    if (this.routes.size > 20000) this.routes.clear()
    this.routes.set(key, path)
    return path
  }
}
