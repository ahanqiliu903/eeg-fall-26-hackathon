import {
  ReplayManifest, StreetLayout, StreetReplay, unpack,
  type LayoutId, type ReplayActor,
} from '@interstate/contracts'
import { noteOf, verdictOf } from './results'
import type { MapActor, MapCamera, MapGeometry, MapSignal, MapSurface } from './map'

export type { LayoutId }
export type FifthFrame = { timeSec: number; actors: MapActor[]; signals: MapSignal[] }
type RecordedActor = ReplayActor & { x: number[]; y: number[]; yaw: number[] }
type RecordedSignal = Omit<MapSignal, 'color'> & { changes: StreetReplay['signals'][string] }
export type FifthLayout = {
  widthFt: number
  geometry: MapGeometry
  actors: RecordedActor[]
  signals: RecordedSignal[]
  startSec: number
  stepSec: number
}
export type FifthOutcome = {
  label: string
  unit: string
  cohort: string
  sampleSize: number
  assumption: string
  values: Record<LayoutId, number | null>
  verdict: string
  note: string | null
  windowSec: [number, number] | null
}
export type FifthPair = {
  place: string
  timeOriginISO: string
  camera: MapCamera
  openSec: number
  startSec: number
  endSec: number
  cutoffSec: number
  stepSec: number
  fixture: boolean
  illustrativeDemand: boolean
  sourceNote: string
  cohortNote: string
  demandHash: string
  layouts: Record<LayoutId, FifthLayout>
  outcomes: FifthOutcome[]
}

const SIGNAL_COLORS = { G: 'green', g: 'green', y: 'amber', r: 'red' } as const

export function findFrame(layout: FifthLayout, timeSec: number): FifthFrame {
  const elapsed = timeSec - layout.startSec
  const actors: MapActor[] = []
  for (const actor of layout.actors) {
    const offset = (elapsed - actor.start) / layout.stepSec
    if (offset < 0 || offset > actor.x.length - 1) continue
    const index = Math.floor(offset)
    const blend = (axis: readonly number[]) => axis[index] +
      ((axis[index + 1] ?? axis[index]) - axis[index]) * (offset - index)
    const yaw = blend(actor.yaw) * Math.PI / 180
    actors.push({
      id: actor.id, mode: actor.mode === 'walk' ? 'pedestrian' : actor.mode === 'taxi' ? 'car' : actor.mode,
      angle: yaw + Math.PI / 2,
      at: [blend(actor.x) / 100, blend(actor.y) / 100],
      lengthM: actor.lengthM, widthM: actor.widthM,
    })
  }
  const signals = layout.signals.map(({ changes, ...head }): MapSignal => {
    let lo = 0, hi = changes.length - 1
    while (lo < hi) {
      const index = Math.ceil((lo + hi) / 2)
      if (changes[index][0] <= elapsed) lo = index
      else hi = index - 1
    }
    return { ...head, color: SIGNAL_COLORS[changes[lo][1]] }
  })
  return { timeSec: layout.startSec + Math.floor(elapsed / layout.stepSec) * layout.stepSec, actors, signals }
}

const surfaceKind: Record<StreetLayout['surfaces'][number]['kind'], string> = {
  roadway: 'road', lane: 'lane', bus_lane: 'bus', bike_lane: 'bike',
  sidewalk: 'sidewalk', furnishing: 'plaza', crossing: 'crossing',
}
const toXY = ([east, north]: readonly number[]): [number, number] => [east, north]
const toWorld = ([east, north, elevation]: readonly number[]): [number, number, number] => [east, elevation, -north]

function makeLayout(layout: StreetLayout, recording: StreetReplay, widthFt: number): FifthLayout {
  const signals: RecordedSignal[] = layout.signalHeads.map(head => {
    const changes = recording.signals[head.id]
    if (!changes || changes[0][0] !== 0 || changes.some(([sec], i) =>
      sec >= recording.durationSec || (i > 0 && sec <= changes[i - 1][0]))) {
      throw new Error(`Invalid signal recording for ${head.id}.`)
    }
    return { id: head.id, at: toXY(head.position), heightM: head.position[2], changes }
  })
  const seen = new Set<string>()
  const actors: RecordedActor[] = recording.actors.map(actor => {
    if (!actor.x.length || actor.x.length !== actor.y.length || actor.x.length !== actor.yaw.length ||
      actor.start + (actor.x.length - 1) * recording.stepSec >= recording.durationSec || seen.has(actor.id)) {
      throw new Error(`Invalid actor recording for ${actor.id}.`)
    }
    seen.add(actor.id)
    return { ...actor, x: unpack(actor.x), y: unpack(actor.y), yaw: unpack(actor.yaw) }
  })
  const surfaces = layout.surfaces.map((surface, index): MapSurface => ({
    id: surface.id,
    kind: surface.kind === 'sidewalk' && surface.walkable ? 'clear' : surfaceKind[surface.kind],
    points: surface.outline.map(toXY),
    elevation: index * .002 + surface.outline[0][2],
  }))
  return { widthFt, geometry: { surfaces }, actors, signals, startSec: recording.startSec, stepSec: recording.stepSec }
}

export function readPair(manifestData: unknown, files: Record<LayoutId, { layout: unknown; replay: unknown }>, fixture: boolean): FifthPair {
  const manifest = ReplayManifest.parse(manifestData)
  const recordings = { existing: StreetReplay.parse(files.existing.replay), proposal: StreetReplay.parse(files.proposal.replay) }
  const { existing, proposal } = recordings
  if (existing.startSec !== proposal.startSec || existing.durationSec !== proposal.durationSec || existing.stepSec !== proposal.stepSec) {
    throw new Error('The two layouts use different replay clocks.')
  }
  const width = manifest.results.find(r => r.id === 'walk.clear_width')
  const layouts = {} as Record<LayoutId, FifthLayout>
  for (const id of ['existing', 'proposal'] as const) {
    const metadata = manifest.layouts[id], replay = recordings[id]
    const layout = StreetLayout.parse(files[id].layout)
    if (metadata.demandSha256 !== replay.demandSha256) throw new Error('The two layouts have different demand hashes.')
    if (layout.layout !== id || replay.layout !== id || layout.networkSha256 !== metadata.networkSha256 ||
      layout.signalsSha256 !== metadata.signalsSha256 || replay.networkSha256 !== metadata.networkSha256 ||
      replay.signalsSha256 !== metadata.signalsSha256) {
      throw new Error(`The ${id} replay and street layout do not match its manifest.`)
    }
    const widthFt = width?.[id].value
    if (widthFt == null) throw new Error('The clear sidewalk width is missing.')
    layouts[id] = makeLayout(layout, replay, widthFt)
  }
  const startSec = existing.startSec
  const endSec = startSec + existing.durationSec - existing.stepSec
  const registeredTime = manifest.measuredSec[0] + 300
  if (!fixture && (registeredTime < startSec || registeredTime > endSec)) {
    throw new Error('The recording does not include the registered opening time of 5:05 p.m.')
  }
  const selected = ['walk.crossing_wait', 'bike.trip_time', 'car.trip_time']
  const outcomes = selected.map((id): FifthOutcome => {
    const result = manifest.results.find(entry => entry.id === id)
    if (!result) throw new Error(`The replay result ${id} is missing.`)
    const notes = result.assumptionIds.map(assumptionId => manifest.assumptions.find(a => a.id === assumptionId)?.text)
    const mode = { walk: 'crossing observations', bike: 'cyclists', bus: 'buses', car: 'cars', taxi: 'taxis' }[result.mode]
    return {
      label: result.label, unit: result.unit, cohort: mode, sampleSize: result.matched ?? 0,
      values: { existing: result.existing.value, proposal: result.proposal.value },
      verdict: verdictOf(result), note: noteOf(result, manifest),
      windowSec: result.windowSec,
      assumption: notes[0] ?? 'Operating assumptions are listed under How this was modeled.',
    }
  })
  return {
    place: manifest.view.name, timeOriginISO: manifest.clockStartISO, startSec, endSec,
    openSec: fixture ? startSec : registeredTime,
    camera: { position: toWorld(manifest.view.camera), target: toWorld(manifest.view.target), fov: 40 },
    cutoffSec: manifest.cutoffSec, stepSec: existing.stepSec, fixture,
    illustrativeDemand: manifest.demandBasis === 'illustrative',
    demandHash: manifest.layouts.existing.demandSha256, layouts, outcomes,
    sourceNote: fixture ? 'Made-up traffic for the illustrative sample.' :
      'Inputs include September 2026 pedestrian counts, summer 2019 bicycle counts, 2017 vehicle counts and October 2026 MTA schedules.',
    cohortNote: 'Outcomes compare matched observations. The sample size appears beside each value.',
  }
}

/** The bytes must be the ones the manifest was written for. An altered recording is not shown. */
export async function readChecked(file: string, bytes: ArrayBuffer, sha256: string): Promise<unknown> {
  if (!globalThis.crypto?.subtle) throw new Error('This browser can check the recording only on a secure (https) page, so it is not shown.')
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  if (Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('') !== sha256) {
    throw new Error(`The recording file ${file} does not match its manifest, so it is not shown.`)
  }
  return JSON.parse(new TextDecoder().decode(bytes))
}

export async function loadFifthPair(signal: AbortSignal): Promise<FifthPair> {
  const folder = `${import.meta.env.BASE_URL}fifth/`
  const fetchJSON = (url: string) => fetch(url, { signal, headers: { Accept: 'application/json' } })
  let location = folder + 'pilot/'
  let manifestResponse = await fetchJSON(location + 'manifest.json')
  const fixture = manifestResponse.status === 404
  if (fixture) {
    location = folder + 'sample/'
    manifestResponse = await fetchJSON(location + 'manifest.json')
  }
  if (!manifestResponse.ok) throw new Error(`Fifth Avenue replay download failed (HTTP ${manifestResponse.status}).`)
  const raw = await manifestResponse.json()
  const pairHashes = raw?.layouts?.existing?.demandSha256 && raw?.layouts?.proposal?.demandSha256
  if (pairHashes && raw.layouts.existing.demandSha256 !== raw.layouts.proposal.demandSha256) {
    throw new Error('The two layouts have different demand hashes. The comparison is unavailable.')
  }
  const manifest = ReplayManifest.parse(raw)
  async function readFile(file: string, sha256: string): Promise<unknown> {
    if (!file.endsWith('.json')) throw new Error('The replay manifest has an invalid filename.')
    const response = await fetchJSON(location + file)
    if (!response.ok) throw new Error(`The Fifth Avenue file ${file} failed to load.`)
    return readChecked(file, await response.arrayBuffer(), sha256)
  }
  async function readLayout(id: LayoutId) {
    const record = manifest.layouts[id]
    const [layout, replay] = await Promise.all([readFile(record.layoutFile, record.layoutFileSha256), readFile(record.replayFile, record.replayFileSha256)])
    return { layout, replay }
  }
  const [existing, proposal] = await Promise.all([readLayout('existing'), readLayout('proposal')])
  return readPair(manifest, { existing, proposal }, fixture)
}
