// SYNTHETIC development scene. Schematic stack interchange loosely arranged like Exit 14.
// It is NOT the real road network: Agent A's data/roads/road_scene.json is the truth.
const W = 3.6
const r2 = n => Math.round(n * 100) / 100
const add = (a, b, k = 1) => a.map((v, i) => v + b[i] * k)

function catmull(pts, step = 12) {
  const out = []
  for (let i = 0; i < pts.length - 1; i++) {
    const [a, b, c, d] = [pts[i - 1] ?? pts[i], pts[i], pts[i + 1], pts[i + 2] ?? pts[i + 1]]
    const n = Math.max(2, Math.ceil(Math.hypot(c[0] - b[0], c[1] - b[1]) / step))
    // Centripetal tangents keep ramps from overshooting between uneven control points.
    const dt = (p, q) => Math.max(1e-3, Math.hypot(p[0] - q[0], p[1] - q[1]) ** 0.5)
    const [t1, t2, t3] = [dt(a, b), dt(b, c), dt(c, d)]
    const m = k => {
      const m1 = t2 * ((b[k] - a[k]) / t1 - (c[k] - a[k]) / (t1 + t2)) + (c[k] - b[k])
      const m2 = t2 * ((d[k] - c[k]) / t3 - (d[k] - b[k]) / (t2 + t3)) + (c[k] - b[k])
      return [m1, m2]
    }
    const ms = [0, 1, 2].map(m)
    for (let j = 0; j < n; j++) {
      const t = j / n, t2_ = t * t, t3_ = t2_ * t
      out.push([0, 1, 2].map(k => (2 * t3_ - 3 * t2_ + 1) * b[k] + (t3_ - 2 * t2_ + t) * ms[k][0]
        + (-2 * t3_ + 3 * t2_) * c[k] + (t3_ - t2_) * ms[k][1]))
    }
  }
  out.push(pts.at(-1))
  return out
}
const lengthOf = p => p.reduce((s, q, i) => i ? s + Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) : 0, 0)
function offset(path, d) { // positive d = right of travel
  return path.map((p, i) => {
    const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)]
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    return [p[0] + (b[1] - a[1]) / l * d, p[1] - (b[0] - a[0]) / l * d, p[2]]
  })
}

const segs = new Map()
function seg(id, name, path, n, o = {}) {
  const lanes = []
  for (let i = 0; i < n; i++) {
    const c = (o.lanePaths?.[i] ?? offset(path, ((n - 1) / 2 - i) * W)).map(p => p.map(r2))
    lanes.push({
      id: `${id}_${i}`, segmentId: id, centerline: c, widthM: W, lengthM: r2(lengthOf(c)),
      speedLimitMps: o.speed ?? 24.6, allowedClasses: o.carsOnly ? ['passenger'] : ['passenger', 'truck', 'bus'],
      nextLaneIds: [], surface: o.surface ?? 'asphalt', bridge: c.some(p => p[2] > 4),
    })
  }
  segs.set(id, { id, name, lanes, path })
}
const link = (a, i, b, j) => segs.get(a).lanes[i].nextLaneIds.push(`${b}_${j}`)

/** A long road cut into blocks at the given chainages, so ramps can attach at block joints. */
function road(id, name, pts, n, cuts, o) {
  const p = catmull(pts), ids = []
  let from = 0
  const at = cuts.map(y => p.reduce((best, q, i) => Math.abs(q[o.axis] - y) < Math.abs(p[best][o.axis] - y) ? i : best, 0))
  for (const [k, to] of [...at, p.length - 1].entries()) {
    const sid = `${id}${k}`
    seg(sid, name, p.slice(from, to + 1), n, o)
    if (k) for (let i = 0; i < n; i++) link(ids[k - 1], i, sid, i)
    ids.push(sid); from = to
  }
  return ids
}
const endOf = (s, i) => segs.get(s).lanes[i].centerline.at(-1)
const startOf = (s, i) => segs.get(s).lanes[i].centerline[0]
const tangent = (c, atEnd) => {
  const [a, b] = atEnd ? c.slice(-2) : c.slice(0, 2)
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]); return [(b[0] - a[0]) / l, (b[1] - a[1]) / l, 0]
}
/** Ramp whose lanes leave `a` lanes from[] and join `b` lanes to[] exactly on their centerlines. */
function ramp(id, name, a, from, mid, b, to, o = {}) {
  const lanePaths = from.map((fi, k) => {
    const p0 = endOf(a, fi), p1 = startOf(b, to[k])
    const t0 = tangent(segs.get(a).lanes[fi].centerline, true), t1 = tangent(segs.get(b).lanes[to[k]].centerline, false)
    const body = offset(mid, ((from.length - 1) / 2 - k) * W)
    return catmull([p0, add(p0, t0, 45), ...body, add(p1, t1, -45), p1])
  })
  seg(id, name, lanePaths[0], from.length, { speed: 17.9, ...o, lanePaths })
  from.forEach((fi, k) => { link(a, fi, id, k); link(id, k, b, to[k]) })
}

const bend = y => 55 * Math.sin(y / 900)
const ns = (off, dir) => {
  const ys = [-1600, -1200, -800, -400, 0, 400, 800, 1200, 1600]
  return (dir > 0 ? ys : ys.reverse()).map(y => [bend(y) + off, y, 0])
}
const NB = [-1250, -900, -620, -320, 0, 320, 640, 960, 1250], SB = [...NB].reverse()
const inner = { axis: 1, carsOnly: true }, outer = { axis: 1 }
road('nbi', 'I-95 N Cars Only', ns(11, 1), 3, NB, inner)
road('nbo', 'I-95 N All Vehicles', ns(29, 1), 3, NB, outer)
road('sbi', 'I-95 S Cars Only', ns(-11, -1), 3, SB, inner)
road('sbo', 'I-95 S All Vehicles', ns(-29, -1), 3, SB, outer)

const ew = { axis: 0 }
road('ebx', 'I-78 E Express', [[-1700, 10, 0], [-1200, 0, 0], [-760, -10, 0]], 3, [-1300], ew)
road('ebl', 'I-78 E Local', [[-1700, -30, 0], [-1200, -34, 0], [-760, -32, 0]], 3, [-1300], ew)
road('wbx', 'I-78 W Express', [[-760, 36, 0], [-1200, 44, 0], [-1700, 52, 0]], 2, [-1300], ew)
road('wbl', 'I-78 W Local', [[-760, 62, 0], [-1200, 80, 0], [-1700, 92, 0]], 3, [-1300], ew)
const toll = { axis: 0, speed: 11, surface: 'toll_plaza' }
road('tpe', 'Exit 14 Toll Plaza E', [[-640, -26, 0], [-480, -26, 0], [-400, -26, 0]], 6, [-520], toll)
road('tpw', 'Exit 14 Toll Plaza W', [[-400, 48, 0], [-480, 48, 0], [-640, 48, 0]], 6, [-520], toll)
ramp('exA', 'I-78 E Express', 'ebx1', [0, 1, 2], [[-700, -16, 0]], 'tpe0', [3, 4, 5], { speed: 20 })
ramp('elA', 'I-78 E Local', 'ebl1', [0, 1, 2], [[-700, -34, 0]], 'tpe0', [0, 1, 2], { speed: 20 })
ramp('wxA', 'I-78 W Express', 'tpw1', [4, 5], [[-700, 39, 0]], 'wbx0', [0, 1], { speed: 20 })
ramp('wlA', 'I-78 W Local', 'tpw1', [0, 1, 2], [[-700, 58, 0]], 'wbl0', [0, 1, 2], { speed: 20 })
link('tpw1', 3, 'wxA', 0)

road('hce', 'Newark Bay Ext E', [[620, -16, 8], [1100, -30, 8], [1700, -90, 14]], 2, [1150], ew)
road('hcw', 'Newark Bay Ext W', [[1700, -66, 14], [1100, -6, 8], [620, 8, 8]], 2, [1150], ew)
ramp('e2h', 'To Newark Bay Ext', 'tpe1', [4, 5], [[-240, -12, 3], [-110, -8, 8], [60, -8, 8.5], [300, -12, 8]], 'hce0', [0, 1], { speed: 22 })
ramp('e2n', 'To I-95 North', 'tpe1', [2, 3], [[-250, -30, 5], [-110, -62, 13], [40, -60, 17], [130, 10, 17], [140, 150, 12], [104, 330, 4]], 'nbo7', [0, 1])
ramp('e2s', 'To I-95 South', 'tpe1', [1], [[-300, -50, 0], [-190, -130, 0], [-120, -300, 0], [-92, -430, 0]], 'sbo7', [0])
link('tpe1', 0, 'e2s', 0)
ramp('h2w', 'To I-78 West', 'hcw1', [0, 1], [[300, 12, 8], [60, 18, 8.5], [-110, 26, 8], [-240, 34, 3]], 'tpw0', [2, 3], { speed: 22 })
ramp('n2w', 'To I-78 West', 'nbo2', [0], [[96, -480, 2], [124, -330, 9], [120, -150, 19], [76, 10, 24.5], [-20, 84, 24], [-140, 96, 14], [-270, 78, 4]], 'tpw0', [4])
ramp('s2w', 'To I-78 West', 'sbo2', [0], [[-8, 470, 0], [-60, 300, 0], [-140, 160, 0], [-260, 72, 0]], 'tpw0', [0])
ramp('h2n', 'To I-95 North', 'hcw1', [0], [[430, 44, 7], [300, 150, 4], [200, 380, 1], [130, 560, 0]], 'nbo8', [0])
ramp('n2h', 'To Newark Bay Ext', 'nbo1', [0], [[90, -760, 0], [170, -520, 1], [270, -220, 5], [420, -60, 7.5]], 'hce0', [0])
link('tpw0', 5, 'tpw1', 4)

const rect = (cx, cy, w, h, deg = 0, z = 0) => {
  const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a)
  return [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => [r2(cx + (x * c - y * s) / 2), r2(cy + (x * s + y * c) / 2), z])
}
let n = 0
const scenery = []
const prop = (kind, footprint, heightM = 0) => scenery.push({ id: `${kind}-${n++}`, kind, footprint, heightM })
let rnd = 7; const rand = () => (rnd = (rnd * 16807) % 2147483647) / 2147483647
prop('water', [[1240, -1900, 0], [1300, -900, 0], [1230, -300, 0], [1270, 200, 0], [1180, 900, 0], [1240, 1900, 0], [2400, 1900, 0], [2400, -1900, 0]])
prop('airport', [[-1750, -1750, 0], [-330, -1750, 0], [-300, -560, 0], [-420, -260, 0], [-1750, -240, 0]])
prop('runway', rect(-560, -1080, 46, 1180, -12)); prop('runway', rect(-800, -1060, 46, 1240, -12))
prop('taxiway', rect(-680, -1070, 22, 1120, -12)); prop('taxiway', rect(-930, -1030, 22, 1000, -12))
for (const [i, y] of [-1430, -1050, -670].entries()) {
  prop('terminal', rect(-1240 + i * 70, y, 90, 250, -12), 18)
  for (let k = -1; k <= 1; k++) {
    prop('terminal', rect(-1150 + i * 70, y + k * 96, 110, 24, -12), 11)
    for (const s of [-1, 1]) prop('aircraft', rect(-1120 + i * 70, y + k * 96 + s * 30, 38, 36, -12 + s * 90), 11)
  }
}
prop('aircraft', rect(-690, -800, 44, 40, 78), 12); prop('aircraft', rect(-575, -1330, 44, 40, 78), 12)
prop('control_tower', rect(-1010, -900, 16, 16), 62)
prop('port', [[330, -1750, 0], [1180, -1750, 0], [1220, -900, 0], [1150, -330, 0], [520, -330, 0], [330, -620, 0]])
for (let x = 400; x < 1100; x += 74) for (let y = -1650; y < -480; y += 46)
  if (rand() > 0.3 && !(x < 560 && y > -700)) prop('container_stack', rect(x, y, 60, 13), [2.6, 5.2, 7.8, 10.4][Math.floor(rand() * 4)])
prop('rail', [[250, -1800, 0], [262, -1000, 0], [330, -420, 0], [420, 200, 0], [470, 1800, 0]])
for (let i = 0; i < 330; i++) {
  const x = -1700 + rand() * 2850, y = 190 + rand() * 1550, w = 18 + rand() * 52, h = 18 + rand() * 44
  const near = [...segs.values()].some(s => s.path.some(p => Math.hypot(p[0] - x, p[1] - y) < 62 + w / 2))
  if (!near && Math.abs(x - 440) > 75) prop(w > 46 ? 'warehouse' : 'building', rect(x, y, w, h, -8), 6 + rand() ** 3 * 46)
}

const portal = (id, kind, s) => ({ id, kind, laneIds: segs.get(s).lanes.map(l => l.id) })
export const scene = {
  version: 'dev-synthetic-1', originLatLon: [40.7085, -74.1555], metersPerUnit: 1,
  roadSegments: [...segs.values()].map(s => ({ id: s.id, name: s.name, laneIds: s.lanes.map(l => l.id) })),
  lanes: [...segs.values()].flatMap(s => s.lanes),
  portals: [
    portal('in_nbi', 'entry', 'nbi0'), portal('in_nbo', 'entry', 'nbo0'), portal('in_sbi', 'entry', 'sbi0'),
    portal('in_sbo', 'entry', 'sbo0'), portal('in_ebx', 'entry', 'ebx0'), portal('in_ebl', 'entry', 'ebl0'),
    portal('in_hcw', 'entry', 'hcw0'), portal('out_nbi', 'exit', 'nbi9'), portal('out_nbo', 'exit', 'nbo9'),
    portal('out_sbi', 'exit', 'sbi9'), portal('out_sbo', 'exit', 'sbo9'), portal('out_wbx', 'exit', 'wbx1'),
    portal('out_wbl', 'exit', 'wbl1'), portal('out_hce', 'exit', 'hce1'),
  ],
  scenery,
}
