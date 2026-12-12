// DEV ONLY stand-in for Agent B. Speaks wire v1 with a toy car-following model on a synthetic scene.
// Usage: node apps/web/src/scene/dev/mock-server.mjs   (PORT=8010)
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { scene as synthetic } from './dev-scene.mjs'

const port = Number(process.env.PORT ?? 8010)
// SCENE=path/to/road_scene.json previews a real scene with the toy traffic model.
const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const DENSITY = Number(process.env.DENSITY ?? 1)
// The FDR entry pairs a placeholder road with the production scenery until the real network lands.
const worlds = new Map([
  [process.env.SCENE ? 'turnpike14' : 'dev-synthetic', 'Exit 14 (toy traffic, dev only)', process.env.SCENE ? JSON.parse(readFileSync(process.env.SCENE, 'utf8')) : synthetic],
  ['fdr_lower_manhattan', 'FDR Drive (placeholder road, dev only)',
    { ...read('./fdr-placeholder.json'), scenery: read('../../../../../data/roads/fdr_lower_manhattan/scenery.json').scenery }],
].map(([id, name, scene]) => {
  const lanes = new Map(scene.lanes.map(l => {
    const cum = [0]
    for (let i = 1; i < l.centerline.length; i++) {
      const [a, b] = [l.centerline[i - 1], l.centerline[i]]
      cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]))
    }
    return [l.id, { ...l, cum, len: cum.at(-1), sides: [], reach: null }]
  }))
  for (const s of scene.roadSegments) s.laneIds.forEach((id, i) => {
    lanes.get(id).sides = [s.laneIds[i - 1], s.laneIds[i + 1]].filter(Boolean)
  })
  return [id, { name, scene, lanes, entries: scene.portals.filter(p => p.kind === 'entry').flatMap(p => p.laneIds) }]
}))
const KINDS = {
  passenger: { len: 4.6, v: 1.08, a: 1.6, b: 2.4 }, truck: { len: 16.5, v: 0.88, a: 0.7, b: 1.8 }, bus: { len: 12.2, v: 0.92, a: 0.9, b: 1.9 },
}
const CURVE = [.16, .1, .08, .09, .2, .5, .85, 1, .97, .78, .66, .66, .7, .72, .78, .9, 1, 1, .95, .75, .56, .44, .34, .24]

function locate(l, s) {
  let i = 1
  while (i < l.cum.length - 1 && l.cum[i] < s) i++
  const [a, b] = [l.centerline[i - 1], l.centerline[i]], t = (s - l.cum[i - 1]) / (l.cum[i] - l.cum[i - 1] || 1)
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, Math.atan2(b[1] - a[1], b[0] - a[0])]
}

class Session {
  constructor(req) {
    this.id = randomUUID(); this.req = req; this.lanes = worlds.get(req.sceneId).lanes; this.entries = worlds.get(req.sceneId).entries; this.sec = 0; this.speed = req.speedTarget; this.debt = 0
    this.start = new Date(req.startTimeISO).getTime(); this.offset = req.startTimeISO.match(/([+-]\d\d):(\d\d)$/) ?? [0, '+00', '00']
    this.cars = []; this.events = []; this.backlog = new Map(this.entries.map(e => [e, 0])); this.log = []; this.seq = 0
    this.rng = (req.seed % 2147483646) + 1; this.seen = new Set()
    for (let i = 0; i < 150; i++) this.step()
    this.sec = 0; this.log = []
  }
  rand() { return (this.rng = this.rng * 16807 % 2147483647) / 2147483647 }
  local() { return new Date(this.start + this.sec * 1000 + (Number(this.offset[1]) * 60 + Math.sign(Number(this.offset[1])) * Number(this.offset[2])) * 60000) }
  iso() { return this.local().toISOString().slice(0, 19) + this.offset[1] + ':' + this.offset[2] }
  demand() {
    const d = this.local(), h = d.getUTCHours(), m = d.getUTCMinutes() / 60, wk = d.getUTCDay() % 6 === 0 ? .62 : 1
    return (CURVE[h] + (CURVE[(h + 1) % 24] - CURVE[h]) * m) * wk * DENSITY
  }
  blocks() { // stopped obstacles: lane -> chainage
    const m = new Map()
    for (const e of this.events) if (e.type !== 'HARD_BRAKE') for (const id of e.affectedLaneIds) m.set(id, this.lanes.get(id).len * .5)
    return m
  }
  step() {
    const dt = .5, blocks = this.blocks(), by = new Map([...this.lanes.keys()].map(k => [k, []]))
    for (const c of this.cars) by.get(c.lane).push(c)
    for (const a of by.values()) a.sort((x, y) => x.s - y.s)
    const gone = new Set(), braking = new Set(this.events.filter(e => e.type === 'HARD_BRAKE').map(e => e.vehicleId))
    const ahead = (c, laneId, s) => { // gap and speed of next obstacle
      let l = this.lanes.get(laneId), off = -s, lane = laneId, next = c.next
      for (let hop = 0; hop < 4; hop++) {
        const lead = by.get(lane).find(o => o !== c && o.s + off > 0)
        const block = blocks.has(lane) && blocks.get(lane) + off > -2 ? blocks.get(lane) + off : Infinity
        if (lead && lead.s - lead.len + off < block) return [lead.s - lead.len + off, lead.v]
        if (block < Infinity) return [block, 0]
        off += l.len; if (off > 160) break
        lane = hop === 0 && laneId === c.lane ? next : l.nextLaneIds[0]
        if (!lane) break
        l = this.lanes.get(lane)
      }
      return [Infinity, 0]
    }
    for (const c of this.cars) {
      const k = KINDS[c.class], l = this.lanes.get(c.lane), v0 = l.speedLimitMps * k.v * c.mood
      let [gap, lv] = ahead(c, c.lane, c.s)
      c.cool -= dt
      const wantsOut = (gap < 70 && lv < c.v * .75) || (blocks.has(c.lane) && blocks.get(c.lane) > c.s)
      if (wantsOut && c.cool <= 0) for (const side of l.sides) {
        const t = this.lanes.get(side), s = Math.min(c.s * t.len / l.len, t.len)
        if (!t.allowedClasses.includes(c.class) || blocks.has(side) || (!t.nextLaneIds.length) !== (!l.nextLaneIds.length)) continue
        const clear = by.get(side).every(o => o.s < s - k.len - 6 - Math.max(0, o.v - c.v) * 2 || o.s - o.len > s + 5)
        if (clear && ahead(c, side, s)[0] > gap + 8) {
          by.get(c.lane).splice(by.get(c.lane).indexOf(c), 1)
          c.lane = side; c.s = s; c.cool = 5; c.next = this.pick(t, c.class)
          const a = by.get(side); a.push(c); a.sort((x, y) => x.s - y.s); [gap, lv] = ahead(c, side, s); break
        }
      }
      const want = 2.2 + Math.max(0, c.v * 1.25 + c.v * (c.v - lv) / (2 * Math.sqrt(k.a * k.b)))
      let acc = k.a * (1 - (c.v / v0) ** 4 - (gap < Infinity ? (want / Math.max(.4, gap)) ** 2 : 0))
      if (braking.has(c.id)) acc = -6
      c.nv = Math.max(0, Math.min(c.v + Math.max(-7.5, acc) * dt, Math.max(0, gap - .6) / dt))
    }
    for (const c of this.cars) {
      c.v = c.nv; c.s += c.v * dt; c.age += dt; c.free += c.v * dt / (this.lanes.get(c.lane).speedLimitMps)
      while (c.s > this.lanes.get(c.lane).len) {
        c.s -= this.lanes.get(c.lane).len
        if (!c.next) { gone.add(c); this.log.push({ t: this.sec, k: 'exit', trip: c.age, delay: Math.max(0, c.age - c.free) }); break }
        c.lane = c.next; c.next = this.pick(this.lanes.get(c.lane), c.class)
      }
    }
    if (gone.size) this.cars = this.cars.filter(c => !gone.has(c))
    const q = this.demand() * .15
    for (const id of this.entries) {
      const l = this.lanes.get(id)
      if (this.rand() < q * dt) this.backlog.set(id, this.backlog.get(id) + 1)
      if (this.backlog.get(id) && this.cars.length < 1400 && by.get(id).every(o => o.s - o.len > 9 + o.v * .4)) {
        const roll = this.rand(), cls = l.allowedClasses.length > 1 && roll < .24 ? roll < .2 ? 'truck' : 'bus' : 'passenger', k = KINDS[cls]
        this.backlog.set(id, this.backlog.get(id) - 1)
        const lead = by.get(id)[0]
        this.cars.push({ id: 'v' + this.seq++, class: cls, lane: id, s: 1, v: Math.min(l.speedLimitMps * .9, lead ? lead.v + 2 : 99), len: k.len * (.94 + this.rand() * .12),
          mood: .9 + this.rand() * .22, cool: 3, next: this.pick(l, cls), age: 0, free: 0 })
        this.log.push({ t: this.sec, k: 'entry' })
      }
    }
  }
  pick(l, cls) {
    const ok = l.nextLaneIds.filter(i => this.lanes.get(i).allowedClasses.includes(cls))
    return ok.length ? ok[Math.floor(this.rand() ** 1.6 * ok.length)] : null
  }
  advance(sec) {
    for (let i = 0; i < sec; i++) {
      this.step(); this.step(); this.sec++
      this.events = this.events.filter(e => this.sec < e.startSimTime + e.durationSec)
      if (this.sec % 5 === 0) this.log.push({ t: this.sec, k: 'q', q: this.queue() })
    }
    this.log = this.log.filter(e => e.t > this.sec - 300)
  }
  queue() { const m = new Map(); for (const c of this.cars) if (c.v < 1.4) m.set(c.lane, (m.get(c.lane) ?? 0) + 1); return Math.max(0, ...m.values()) }
  metrics() {
    const w = Math.min(300, this.sec), of = k => this.log.filter(e => e.k === k), ex = of('exit'), mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null
    return { windowSec: w, entries: of('entry').length, exits: ex.length, completedTrips: ex.length, backlog: [...this.backlog.values()].reduce((a, b) => a + b, 0),
      meanTripSec: mean(ex.map(e => e.trip)), meanDelaySec: mean(ex.map(e => e.delay)), meanSpeedMps: mean(this.cars.map(c => c.v)),
      maxQueueVeh: Math.max(this.queue(), ...of('q').map(e => e.q)), throughputVehPerHour: w >= 300 ? ex.length * 12 : null }
  }
  snapshot() {
    const per = new Map(), blocks = this.blocks()
    for (const c of this.cars) per.has(c.lane) ? per.get(c.lane).push(c) : per.set(c.lane, [c])
    return { scenarioId: this.id, simTimeISO: this.iso(), simSec: this.sec, speedTarget: this.speed, catchingUp: false,
      vehicles: this.cars.map(c => { const [x, y, yaw] = locate(this.lanes.get(c.lane), c.s); return { id: c.id, class: c.class, laneId: c.lane, x, y, yaw, speedMps: c.v, lengthM: c.len } }),
      laneState: [...this.lanes.values()].map(l => { const a = per.get(l.id) ?? []; return { laneId: l.id, closed: blocks.has(l.id),
        meanSpeedMps: a.length ? a.reduce((s, c) => s + c.v, 0) / a.length : null, occupancy: Math.min(1, a.reduce((s, c) => s + c.len, 0) / l.len),
        densityVehPerKm: a.length / l.len * 1000, queued: a.filter(c => c.v < 1.4).length } }),
      metrics: this.metrics(), events: this.events }
  }
  command(c) {
    if (c.type === 'SET_SPEED') { this.speed = c.payload.speedTarget; if (this.twin) this.twin.speed = this.speed }
    else if (c.type === 'CLEAR') this.events = c.payload.eventId ? this.events.filter(e => e.id !== c.payload.eventId) : []
    else {
      const car = c.type === 'HARD_BRAKE' && this.cars.find(v => v.id === c.payload.vehicleId)
      const laneId = car ? car.lane : c.payload.laneId
      if (!this.lanes.has(laneId)) return false
      this.events = [...this.events, { id: randomUUID(), type: c.type, startSimTime: this.sec, durationSec: c.payload.durationSec, affectedLaneIds: [laneId],
        severity: c.type === 'LANE_CLOSURE' ? .5 : .9, seed: this.req.seed, fictional: true, ...(car ? { vehicleId: car.id } : {}),
        provenance: { sourceUrl: null, dateRetrieved: '2026-12-12', sourcePeriod: 'none', location: 'synthetic dev scene', quality: 'synthetic', assumptions: ['Mock backend'] } }]
    }
    return true
  }
}

const sessions = new Map()
const server = createServer(async (req, res) => {
  const origin = req.headers.origin
  if (origin && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)) res.setHeader('Access-Control-Allow-Origin', origin)
  res.setHeader('Access-Control-Allow-Headers', 'content-type')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE')
  const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body ?? {})) }
  if (req.method === 'OPTIONS') return send(204)
  let raw = ''
  for await (const part of req) if ((raw += part).length > 1e5) return send(413)
  let body
  try { body = raw ? JSON.parse(raw) : null } catch { return send(400) }
  const path = new URL(req.url, 'http://x').pathname, cmd = path.match(/^\/api\/sessions\/([\w-]+)\/(command|metrics)$/)
  if (path === '/health') return send(200, { status: 'ok', mock: true })
  if (path === '/api/scenes') return send(200, [...worlds].map(([id, w]) => ({ id, name: w.name, version: w.scene.version, quality: 'synthetic' })))
  const world = worlds.get(path.match(/^\/api\/scenes\/([\w-]+)$/)?.[1])
  if (world) return send(200, world.scene)
  if (path === '/api/sessions' && req.method === 'POST') {
    if (!worlds.has(body?.sceneId) || sessions.size > 40) return send(404)
    const s = new Session(body); sessions.set(s.id, s)
    if (body.compare) { s.twin = new Session(body); s.twin.owner = s; sessions.set(s.twin.id, s.twin) }
    return send(200, { scenarioId: s.id, sceneId: body.sceneId, sceneVersion: worlds.get(body.sceneId).scene.version, demandQuality: 'synthetic', ...(s.twin ? { baselineId: s.twin.id } : {}) })
  }
  const ended = req.method === 'DELETE' && sessions.get(path.match(/^\/api\/sessions\/([\w-]+)$/)?.[1])
  if (ended) { sessions.delete(ended.id); if (ended.twin) sessions.delete(ended.twin.id); return send(204) }
  const s = cmd && sessions.get(cmd[1])
  if (!s) return send(404)
  if (cmd[2] === 'metrics') return send(200, s.metrics())
  if (s.owner || body?.scenarioId !== s.id || !s.command(body)) return send(422)
  send(200, { commandId: body.commandId, appliedAtSimSec: s.sec })
})

function frame(text) {
  const p = Buffer.from(text), h = p.length < 126 ? Buffer.from([0x81, p.length]) : p.length < 65536 ? Buffer.alloc(4) : Buffer.alloc(10)
  if (h.length === 4) { h[0] = 0x81; h[1] = 126; h.writeUInt16BE(p.length, 2) }
  if (h.length === 10) { h[0] = 0x81; h[1] = 127; h.writeBigUInt64BE(BigInt(p.length), 2) }
  return Buffer.concat([h, p])
}
server.on('upgrade', (req, socket) => {
  const s = sessions.get(req.url.match(/^\/ws\/sessions\/([\w-]+)$/)?.[1])
  if (!s) return socket.end('HTTP/1.1 404 Not Found\r\n\r\n')
  const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
  let last = performance.now()
  const timer = setInterval(() => {
    const now = performance.now()
    if (!s.owner) { // the owner's socket drives both runs in lockstep
      s.debt += (now - last) / 1000 * s.speed; last = now
      const whole = Math.min(30, Math.floor(s.debt)); s.debt = Math.min(s.debt - whole, 30)
      s.advance(whole); s.twin?.advance(whole)
    }
    if (socket.writableLength < 4e6) socket.write(frame(JSON.stringify(s.snapshot())))
  }, 100)
  const stop = () => { clearInterval(timer); socket.destroy(); setTimeout(() => { if (socket.destroyed) sessions.delete(s.id) }, 30000).unref() }
  socket.on('data', d => { if ((d[0] & 15) === 8) stop() }); socket.on('close', stop); socket.on('error', stop)
})
server.listen(port, '127.0.0.1', () => console.log(`mock engine on http://localhost:${port} · ${[...worlds.keys()].join(', ')}`))
