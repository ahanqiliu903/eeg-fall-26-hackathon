import { useEffect, useMemo, useState } from 'react'
import { RoadScene, type Point, type SceneSummary } from '@interstate/contracts'
import { pathId, request } from './net'

// Parsed once per scene version, so switching roads does not wait for the network again.
const loaded = new Map<string, Promise<RoadScene>>(), ready = new Map<string, RoadScene>()
function load(key: string, id: string): Promise<RoadScene> {
  let wait = loaded.get(key)
  if (!wait) {
    wait = request('/api/scenes/' + pathId(id), RoadScene)
    loaded.set(key, wait)
    wait.then(scene => ready.set(key, scene), () => loaded.delete(key))
  }
  return wait
}

/** Scene geometry for the map drawings on the home screen. Decorative, so failure is silent. */
export function useOverviewScene(summary: SceneSummary | null | undefined): RoadScene | null {
  const id = summary?.id, key = summary ? `${summary.id}@${summary.version}` : ''
  const [, arrived] = useState('')
  useEffect(() => {
    if (!id || ready.has(key)) return
    let live = true
    load(key, id).then(() => { if (live) arrived(key) }, () => { /* The Start button reports a missing scene. */ })
    return () => { live = false }
  }, [id, key])
  return ready.get(key) ?? null
}

const line = (points: Point[]) => 'M' + points.map(([x, y]) => `${x.toFixed(1)} ${(-y).toFixed(1)}`).join('L')
const FIRST = { land: 'land', water: 'water', park: 'park', pier: 'pier', street: 'street', building: 'building', landmark: 'landmark', bridge: 'bridge' } as const
const HIDDEN = new Set(['pyramid', 'place', 'camera_home', 'ferry', 'ship', 'barge', 'signal', 'stop', 'tree'])
const SURFACE: Record<string, string | null> = { 'surface:bus': 'busway', 'surface:bike': 'bikeway', 'surface:roadway': 'roadway', 'surface:crosswalk': null }
function kindClass(kind: string): string | null {
  const first = kind.split(':')[0]!
  if (HIDDEN.has(first)) return null
  if (first === 'surface') return kind in SURFACE ? SURFACE[kind]! : 'sidewalk'
  if (first in FIRST) return FIRST[first as keyof typeof FIRST]
  return /water|bay|river/i.test(kind) ? 'water' : /runway|taxi|apron/i.test(kind) ? 'runway' : /rail/i.test(kind) ? 'rail'
    : /build|terminal|shed|hangar|warehouse/i.test(kind) ? 'building' : 'ground'
}
const ORDER = ['ground', 'water', 'land', 'park', 'runway', 'rail', 'street', 'pier', 'building', 'landmark', 'sidewalk', 'roadway', 'busway', 'bikeway', 'bridge']
const OPEN = new Set(['rail', 'street', 'bridge'])
const SMALLEST = 220 // m². Smaller footprints are under a few pixels here.

function signedArea(p: Point[]) {
  let a = 0
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += p[j]![0] * p[i]![1] - p[i]![0] * p[j]![1]
  return a / 2
}

interface Layer { key: string; kind: string; d: string; width?: number }
/** `close`: a few blocks rather than a highway, so curbs and lanes are wide enough to draw as they are. */
interface Plan { close: boolean; ground: Layer[]; flat: [number, string][]; raised: [number, string][] }
const plans = new WeakMap<RoadScene, Plan>()
/** One path per kind: thousands of buildings would otherwise be thousands of elements. */
export function planOf(scene: RoadScene): Plan {
  const known = plans.get(scene)
  if (known) return known
  const layers = new Map<string, { kind: string; width?: number; d: string[] }>()
  for (const item of scene.scenery) {
    const kind = kindClass(item.kind)
    if (!kind) continue
    const width = kind === 'street' ? Number(item.kind.split(':')[1]) || 9 : kind === 'bridge' ? 32 : undefined
    let d: string
    if (OPEN.has(kind)) d = line(item.footprint)
    else {
      const area = signedArea(item.footprint)
      if (item.kind.startsWith('building:') && Math.abs(area) < SMALLEST) continue
      // One winding throughout, or overlapping shapes in a shared path would cut holes in each other.
      d = line(area < 0 ? [...item.footprint].reverse() : item.footprint) + 'Z'
    }
    const key = kind + (width ?? '')
    const layer = layers.get(key)
    if (layer) layer.d.push(d); else layers.set(key, { kind, width, d: [d] })
  }
  const roads = (bridge: boolean): [number, string][] => {
    const byWidth = new Map<number, string[]>()
    for (const l of scene.lanes) if (l.bridge === bridge) {
      const d = byWidth.get(l.widthM)
      if (d) d.push(line(l.centerline)); else byWidth.set(l.widthM, [line(l.centerline)])
    }
    return [...byWidth].map(([w, d]) => [w, d.join('')])
  }
  const plan: Plan = {
    close: layers.has('roadway'),
    ground: [...layers].map(([key, l]) => ({ key, kind: l.kind, width: l.width, d: l.d.join('') }))
      .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)),
    flat: roads(false), raised: roads(true),
  }
  plans.set(scene, plan)
  return plan
}

function boundsOf(scene: RoadScene) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
  for (const l of scene.lanes) for (const [x, y] of l.centerline) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
  }
  return { x0, x1, y0, y1 }
}

/** The sign covers the left third, so the place worth seeing sits right of centre. */
export function homeView(scene: RoadScene): string {
  if (planOf(scene).close) {
    const { x0, x1, y0, y1 } = boundsOf(scene), height = (y1 - y0) * .95, width = height * 1.6
    return `${Math.round((x0 + x1) / 2 - width * .66)} ${Math.round(-(y0 + y1) / 2 - height / 2)} ${Math.round(width)} ${Math.round(height)}`
  }
  const home = scene.scenery.find(s => s.kind === 'camera_home')
  if (home) {
    // A long corridor: widen until most of it shows beside the sign.
    const [x, y] = home.footprint[1]!, b = boundsOf(scene)
    const width = Math.min(5200, Math.max(2000, (b.x1 - b.x0) * 1.5)), height = width * .625
    return `${Math.round(x - width * .58)} ${Math.round(-y - height * .6)} ${Math.round(width)} ${Math.round(height)}`
  }
  // Centre on the bridges, where the interchange is, rather than on the whole network.
  const raisedPoints = scene.lanes.filter(l => l.bridge).flatMap(l => l.centerline.filter(p => p[2] > 4))
  const focus = raisedPoints.length ? raisedPoints : scene.lanes.flatMap(l => l.centerline)
  const middle = (k: 0 | 1) => focus.map(p => p[k]).sort((a, b) => a - b)[focus.length >> 1]!
  return `${middle(0) - 1250} ${-middle(1) - 640} 2000 1250`
}

/** Plan view drawn from the same centerlines the simulation drives on. */
export function Overview({ scene }: { scene: RoadScene }) {
  const viewBox = useMemo(() => homeView(scene), [scene])
  const { ground, flat, raised, close } = planOf(scene)
  return <svg className="overview" viewBox={viewBox} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    {ground.map(g => <path key={g.key} className={`ov-${g.kind}`} d={g.d} strokeWidth={g.width} />)}
    {!close && [flat, raised].map((level, i) => <g key={i}>
      {level.map(([w, d]) => <path key={w} className="ov-casing" d={d} strokeWidth={w + 9} />)}
      {level.map(([w, d]) => <path key={w} className="ov-road" d={d} strokeWidth={w + 2.5} />)}
    </g>)}
  </svg>
}

/** Card thumbnail: the drivable lanes, and enough water and bridges to place them. */
export function MiniMap({ scene }: { scene: RoadScene }) {
  const { viewBox, weight } = useMemo(() => {
    const { x0, x1, y0, y1 } = boundsOf(scene), w = Math.max(x1 - x0, (y1 - y0) * 2.2) * 1.12, h = w / 2.2
    return { viewBox: `${(x0 + x1 - w) / 2} ${(-y0 - y1 - h) / 2} ${w} ${h}`, weight: w / 100 }
  }, [scene])
  const { ground, flat, raised, close } = planOf(scene)
  const shown = close ? ['sidewalk', 'roadway', 'busway', 'bikeway', 'park', 'building', 'landmark'] : ['water', 'land', 'park', 'runway', 'bridge']
  return <svg className="mini-map" viewBox={viewBox} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    {ground.filter(g => shown.includes(g.kind))
      .map(g => <path key={g.key} className={`ov-${g.kind}`} d={g.d} strokeWidth={g.kind === 'bridge' ? weight * .8 : undefined} />)}
    {!close && [...flat, ...raised].map(([w, d], i) => <path key={`${i}-${w}`} className="ov-road" d={d} strokeWidth={weight} />)}
  </svg>
}
