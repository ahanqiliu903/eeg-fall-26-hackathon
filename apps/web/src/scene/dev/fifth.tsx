// Plays the recorded Fifth Avenue pilot through InterstateScene as live snapshots, with no engine.
// npx vite apps/web --port 5201, then /src/scene/dev/fifth.html?layout=proposal&speed=1&hour=20&xray&compare&crowd=2
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { RoadScene, unpack, type LayoutId, type SimulationSnapshot, type StreetReplay } from '@interstate/contracts'
import { useViewStore } from '../../render/view'
import { buildLaneIndex, projectOnto, samplePath } from '../../render/lanes'
import InterstateScene from '../InterstateScene'

const query = new URLSearchParams(location.search), asked = (k: string, or: number) => Number(query.get(k) ?? or)
const get = async (path: string) => { const r = await fetch(path); if (!r.ok) throw new Error(path); return r.json() as Promise<unknown> }

const roads = import.meta.glob('../../../../../data/roads/fifth_avenue/*scene*.json', { import: 'default' })

class Replay {
  private cast: { id: string; mode: string; length: number; start: number; x: number[]; y: number[]; yaw: number[] }[]
  private index
  constructor(readonly scene: RoadScene, private file: StreetReplay) {
    this.index = buildLaneIndex(scene)
    this.cast = file.actors.map(a => ({ id: a.id, mode: a.mode, length: a.lengthM, start: a.start, x: unpack(a.x).map(v => v / 100), y: unpack(a.y).map(v => v / 100), yaw: unpack(a.yaw).map(v => v * Math.PI / 180) }))
    // CROWD copies the walkers sideways in time to load the renderer.
    const extra = asked('crowd', 1)
    for (let k = 1; k < extra; k++) for (const a of this.cast.filter(a => a.mode === 'walk' && !a.id.includes('~'))) this.cast.push({ ...a, id: `${a.id}~${k}`, x: a.x.map(v => v + .7 * k), y: a.y.map(v => v - .6 * k) })
  }
  private laneAt(x: number, y: number, yaw: number) {
    let best = this.index.list[0]!, d = Infinity
    for (const l of this.index.list) {
      const o = samplePath(l, projectOnto(l, x, -y)), away = Math.hypot(o.x - x, o.z + y) + (1 - (o.dx * Math.cos(yaw) - o.dz * Math.sin(yaw))) * 6
      if (away < d) { d = away; best = l }
    }
    return best
  }
  at(sec: number, speed: number, id: string): SimulationSnapshot {
    const here = this.cast.flatMap(a => { const i = sec - a.start; return i < 0 || i >= a.x.length ? [] : [{ a, i, x: a.x[i]!, y: a.y[i]!, yaw: a.yaw[i]!, v: i ? Math.hypot(a.x[i]! - a.x[i - 1]!, a.y[i]! - a.y[i - 1]!) : 0 }] })
    const vehicles = here.filter(h => !/walk|bike/.test(h.a.mode)).map(h => ({
      id: h.a.id, class: h.a.mode === 'bus' ? 'bus' as const : 'passenger' as const, laneId: this.laneAt(h.x, h.y, h.yaw).id, x: h.x, y: h.y, yaw: h.yaw, speedMps: h.v, lengthM: h.a.length }))
    const blocked = query.get('close')
    const time = Math.round((query.has('hour') ? asked('hour', 17) * 3600 : 16.75 * 3600 + this.file.startSec) + sec), two = (n: number) => String(Math.floor(n)).padStart(2, '0')
    return {
      scenarioId: id, simSec: sec, speedTarget: speed, catchingUp: false, simTimeISO: `2026-10-20T${two(time / 3600)}:${two(time / 60 % 60)}:${two(time % 60)}-04:00`, vehicles,
      laneState: this.scene.lanes.map(l => { const n = vehicles.filter(v => v.laneId === l.id); return { laneId: l.id, closed: l.id === blocked, meanSpeedMps: n.length ? n.reduce((s, v) => s + v.speedMps, 0) / n.length : null, occupancy: 0, densityVehPerKm: 0, queued: n.filter(v => v.speedMps < .5).length } }),
      metrics: { windowSec: 0, entries: 0, exits: 0, completedTrips: 0, backlog: 0, meanTripSec: null, meanDelaySec: null, meanSpeedMps: null, maxQueueVeh: 0, throughputVehPerHour: null },
      events: blocked ? [{ id: 'dev', type: (query.get('event') ?? 'LANE_CLOSURE') as 'LANE_CLOSURE', startSimTime: 0, durationSec: 900, affectedLaneIds: [blocked], severity: .5, seed: 1, fictional: true,
        provenance: { sourceUrl: null, dateRetrieved: '2026-12-13', sourcePeriod: 'none', location: 'dev', quality: 'synthetic', assumptions: [] } }] : [],
      walkers: here.filter(h => h.a.mode === 'walk').map(h => [h.a.id, h.x, h.y, h.yaw]),
      cyclists: here.filter(h => h.a.mode === 'bike').map(h => ({ id: h.a.id, x: h.x, y: h.y, yaw: h.yaw, speedMps: h.v })),
      signals: Object.entries(this.file.signals).map(([id, changes]) => ({ id, state: changes.filter(c => c[0] <= sec).at(-1)?.[1] ?? 'r' })),
    }
  }
}
const load = async (layout: LayoutId) => new Replay(
  RoadScene.parse(await roads[`../../../../../data/roads/fifth_avenue/${layout}.scene.json`]!()), await get(`/fifth/pilot/${layout}.replay.json`) as StreetReplay)

function Harness() {
  const [runs, setRuns] = useState<Replay[]>([]), [sec, setSec] = useState(asked('from', 60)), [picked, pick] = useState<{ lane: string | null; car: string | null }>({ lane: query.get('lane'), car: null })
  const [speed, setSpeed] = useState(asked('speed', 1)), [xray, setXray] = useState(query.has('xray'))
  useEffect(() => { void Promise.all((query.has('compare') ? ['proposal', 'existing'] as const : [(query.get('layout') ?? 'proposal') as LayoutId]).map(load)).then(setRuns) }, [])
  useEffect(() => {
    // The engine reports once per simulated second, and at most ten times a second.
    const every = Math.max(100, 1000 / (speed || 1)), hop = Math.max(1, Math.round(speed / 10))
    const t = speed ? setInterval(() => setSec(s => (s + hop) % 299), every) : undefined
    return () => clearInterval(t)
  }, [speed])
  useEffect(() => { Object.assign(window, { harness: { setSpeed, setSec, setXray, pick, view: useViewStore, picked } }) }, [picked])
  if (!runs.length) return null
  const view = (r: Replay, twin: boolean) => <div key={String(twin)} style={{ position: 'relative', flex: 1 }}>
    <InterstateScene scene={r.scene} snapshot={r.at(sec, speed, twin ? 'b' : 'a')} previous={null} xray={xray} mapId="fifth_avenue" twin={twin}
      selectedLaneId={picked.lane} selectedVehicleId={twin ? null : picked.car} onLaneClick={lane => pick({ lane, car: null })} onVehicleClick={car => pick({ lane: null, car })} /></div>
  return <div style={{ display: 'flex', height: '100%', gap: 4 }}>{runs[1] && view(runs[1], true)}{view(runs[0]!, false)}</div>
}

/** ?map=data/roads/road_scene.json: a still of another map, with one parked car on every ninth lane, to check that nothing there changed. */
const others = import.meta.glob(['../../../../../data/roads/road_scene.json', '../../../../../data/roads/fdr_lower_manhattan/road_scene.json'], { import: 'default' })
function Still({ path }: { path: string }) {
  const [scene, setScene] = useState<RoadScene>()
  useEffect(() => { void others['../../../../../' + path]!().then(s => setScene(RoadScene.parse(s))) }, [path])
  const [shot, setShot] = useState<SimulationSnapshot>()
  useEffect(() => {
    if (!scene) return
    const index = buildLaneIndex(scene), cars = index.list.filter((l, i) => i % 9 === 0 && l.length > 20).map((l, i) => {
      const o = samplePath(l, l.length / 2)
      return { id: 'v' + i, class: l.lane.allowedClasses[i % l.lane.allowedClasses.length]!, laneId: l.id, x: o.x, y: -o.z, yaw: Math.atan2(-o.dz, o.dx), speedMps: 9, lengthM: 5 }
    })
    const at = (simSec: number) => ({ scenarioId: 's', simSec, speedTarget: 1, catchingUp: false, simTimeISO: `2026-12-14T${String(asked('hour', 8)).padStart(2, '0')}:15:00-05:00`, vehicles: cars,
      laneState: cars.map(c => ({ laneId: c.laneId, closed: false, meanSpeedMps: c.speedMps, occupancy: 0, densityVehPerKm: 0, queued: 0 })), metrics: {}, events: [] }) as unknown as SimulationSnapshot
    setShot(at(1)); const t = setTimeout(() => setShot(at(2)), 800)
    return () => clearTimeout(t)
  }, [scene])
  return scene && <InterstateScene scene={scene} snapshot={shot ?? null} previous={null} xray={query.has('xray')} mapId={path} selectedLaneId={null} selectedVehicleId={null} onLaneClick={() => {}} onVehicleClick={() => {}} />
}
const still = query.get('map')
createRoot(document.getElementById('root')!).render(still ? <Still path={still} /> : <Harness />)
