import { readFileSync } from 'node:fs'
import { renderToStaticMarkup as html } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ReplayManifest, SimulationSnapshot, type ModeProgress, type SceneSummary } from '@interstate/contracts'
import sceneJson from '../../../../../packages/contracts/fixtures/scene.json'
import framesJson from '../../../../../packages/contracts/fixtures/frames.json'
import sessionJson from '../../../../../packages/contracts/fixtures/session.json'
import { useSimulationStore } from '../../simulation'
import { useTwinStore } from '../compare/twin'
import { exitSession, incident, showStreet, startCompare, startSession, stopCompare, togglePause, useControl, watchArmed } from '../control'
import { RoadCard } from '../Home'
import { noticeFor, warmingNotice } from '../Notice'
import { roadChoices } from '../scenarios'
import { loadFifthPair, readChecked } from './replay'
import { CAVEAT, findingsOf, verdictOf } from './results'
import { Design, Recorded, SoFar } from './StreetResults'
import { clockOf, eveningOf } from './streets'

const FIFTH: SceneSummary = {
  id: 'fifth_avenue', name: 'Fifth', version: 'today', quality: 'estimated', layouts: ['existing', 'proposal'],
  window: { startTimeISO: '2026-10-20T16:45:00-04:00', durationSec: 5400, openSec: 1200 },
}
const file = (name: string) => readFileSync(new URL(`../../../public/fifth/pilot/${name}`, import.meta.url))
const manifest = ReplayManifest.parse(JSON.parse(file('manifest.json').toString()))
const words = (node: React.ReactElement) => html(node).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

describe('a street with one prepared evening', () => {
  /** A tiny engine: every command lands at once, and both sides get a frame. */
  const scenes = { existing: { ...sceneJson, version: 'today' }, proposal: { ...sceneJson, version: 'plan' } }
  const sockets: Socket[] = [], calls: string[] = [], commands: { type: string; payload: Record<string, unknown> }[] = []
  let sessions = 0, refuse = false, stall = false, requests: Record<string, unknown>[] = []
  const clock = { simSec: 0, speedTarget: 0 }
  class Socket {
    onmessage?: (e: { data: string }) => void
    onclose?: () => void
    open = true
    constructor(readonly url: string) { sockets.push(this); queueMicrotask(() => this.frame()) }
    close() { if (this.open) { this.open = false; this.onclose?.() } }
    frame() {
      if (this.open) this.onmessage?.({ data: JSON.stringify({ ...framesJson[0], ...clock, scenarioId: this.url.split('/').at(-1), vehicles: [] }) })
    }
  }
  const frames = () => sockets.forEach(s => s.frame())
  const last = () => requests.at(-1)
  const http = vi.fn(async (url: string, init?: RequestInit) => {
    const path = url.replace(/^.*?\/api/, ''), body = init?.body ? JSON.parse(String(init.body)) : null
    calls.push(`${init?.method ?? 'GET'} ${path}`)
    if (init?.method === 'DELETE') return new Response()
    if (path.startsWith('/scenes/')) return Response.json(scenes[path.endsWith('layout=proposal') ? 'proposal' : 'existing'])
    if (path === '/sessions') {
      if (refuse) return Response.json({}, { status: 500 })
      requests.push(body)
      Object.assign(clock, { simSec: 0, speedTarget: body.speedTarget })
      const layout = body.compare ? 'proposal' : body.layout ?? 'existing', id = ++sessions
      return Response.json({ scenarioId: `s${id}`, sceneId: FIFTH.id, sceneVersion: scenes[layout as 'existing'].version, layout,
        ...(body.compare ? { baselineId: `b${id}`, referenceSceneVersion: 'today' } : {}) })
    }
    commands.push({ type: body.type, payload: body.payload })
    if (body.type === 'ADVANCE_TO' && !stall) clock.simSec = body.payload.simSec
    if (body.type === 'SET_SPEED') clock.speedTarget = body.payload.speedTarget
    queueMicrotask(frames)
    return Response.json({ commandId: body.commandId, appliedAtSimSec: clock.simSec })
  })
  const ask = { sceneId: FIFTH.id, seed: 42, startTimeISO: FIFTH.window!.startTimeISO, speedTarget: 1 }
  const sim = useSimulationStore.getState, control = useControl.getState

  beforeEach(() => {
    sockets.length = calls.length = commands.length = 0; requests = []; refuse = stall = false
    vi.stubGlobal('fetch', http); vi.stubGlobal('WebSocket', Socket)
    useSimulationStore.setState({ scenes: [FIFTH, { ...FIFTH, id: 'plain', layouts: undefined, window: undefined }], status: 'idle' })
  })
  afterEach(() => { exitSession(); vi.unstubAllGlobals() })

  it('opens both streets, warms up, and only then plays', async () => {
    await startSession({ ...ask, compare: true, layout: 'proposal' })
    expect(last()).toMatchObject({ compare: true, layout: 'proposal', speedTarget: 0, startTimeISO: FIFTH.window!.startTimeISO })
    expect(calls).toContain('GET /scenes/fifth_avenue?layout=proposal')
    expect(calls).toContain('GET /scenes/fifth_avenue?layout=existing')
    expect(sim().scene?.version).toBe('plan')
    expect(useTwinStore.getState().referenceScene?.version).toBe('today')
    expect(commands).toEqual([{ type: 'ADVANCE_TO', payload: { simSec: 1200 } }, { type: 'SET_SPEED', payload: { speedTarget: 1 } }])
    expect(control()).toMatchObject({ phase: 'sim', compare: 'on', warming: null, streetError: null })
  })

  it('holds the controls while it warms up', async () => {
    stall = true
    const started = startSession({ ...ask, layout: 'existing' })
    await vi.waitFor(() => expect(commands).toHaveLength(1))
    expect(control().warming).toEqual({ toSec: 1200, next: null })
    togglePause()
    await showStreet('proposal')
    expect(commands).toHaveLength(1)
    clock.simSec = 1200; frames()
    await started
    expect(commands.at(-1)).toEqual({ type: 'SET_SPEED', payload: { speedTarget: 1 } })
    expect(control().warming).toBeNull()
  })

  it('stops warming up when the visitor leaves', async () => {
    stall = true
    const started = startSession({ ...ask, layout: 'existing' })
    await vi.waitFor(() => expect(commands).toHaveLength(1))
    exitSession()
    await started
    expect(control()).toMatchObject({ phase: 'home', warming: null, streetError: null })
    expect(commands).toHaveLength(1)
  })

  it('switches to the other street at the same moment without leaving the map', async () => {
    await startSession({ ...ask, layout: 'existing' })
    expect(requests[0]).toMatchObject({ layout: 'existing' })
    expect(requests[0]).not.toHaveProperty('compare')
    clock.simSec = 1500; frames()
    const phases = new Set<boolean>(), watch = useSimulationStore.subscribe(s => phases.add(s.scene === null))
    await showStreet('proposal')
    watch()
    expect(phases).toEqual(new Set([false])) // the map never unmounts, so the camera stays
    expect(last()).toMatchObject({ layout: 'proposal', speedTarget: 0 })
    expect(commands.slice(-2)).toEqual([{ type: 'ADVANCE_TO', payload: { simSec: 1500 } }, { type: 'SET_SPEED', payload: { speedTarget: 1 } }])
    expect(sim().scene?.version).toBe('plan')
    expect(control().request?.layout).toBe('proposal')
  })

  it('keeps the street on screen when the other one does not start', async () => {
    await startSession({ ...ask, layout: 'existing' })
    refuse = true
    await showStreet('proposal')
    expect(sim().scene?.version).toBe('today')
    expect(control()).toMatchObject({ warming: null, streetError: expect.stringContaining('did not start') })
  })

  it('goes from one street to both and back to the proposal alone', async () => {
    await startSession({ ...ask, layout: 'existing' })
    await startCompare()
    expect(last()).toMatchObject({ compare: true, layout: 'proposal' })
    expect(commands.at(-2)).toEqual({ type: 'ADVANCE_TO', payload: { simSec: 1200 } })
    stopCompare()
    expect(control().request).not.toHaveProperty('compare')
    expect(control().request?.layout).toBe('proposal')
  })

  it('places an incident from a lane picked on either side', async () => {
    const stop = watchArmed()
    await startSession({ ...ask, compare: true, layout: 'proposal' })
    incident('LANE_CLOSURE')
    useTwinStore.getState().selectLane('demo_1')
    await vi.waitFor(() => expect(control().note?.text).toMatch(/on both streets/))
    expect(commands.at(-1)).toMatchObject({ type: 'LANE_CLOSURE', payload: { laneId: 'demo_1' } })
    const before = commands.length
    useTwinStore.getState().selectLane('only_today')
    incident('LANE_CLOSURE')
    expect(commands).toHaveLength(before)
    expect(control().note).toMatchObject({ state: 'error', text: expect.stringContaining('does not exist in the city proposal') })
    useTwinStore.getState().selectLane(':corner_0')
    incident('LANE_CLOSURE')
    expect(commands).toHaveLength(before)
    expect(control().note).toMatchObject({ state: 'error', text: expect.stringContaining('inside a junction') })
    stop()
  })

  it('leaves roads with one street as they were', async () => {
    await startSession({ ...ask, sceneId: 'plain', speedTarget: 60 })
    expect(calls[0]).toBe('GET /scenes/plain')
    expect(commands).toEqual([])
  })
})

describe('what the screen says', () => {
  const evening = eveningOf(FIFTH)!
  it('explains the warm-up instead of showing a fault', () => {
    expect(clockOf(evening, 1200)).toBe('2026-10-20T21:05:00.000Z')
    const note = warmingNotice({ toSec: 1200, next: null }, evening, 'both streets')
    expect(note.detail).toContain('You join at 5:05 PM')
    const frame = SimulationSnapshot.parse({ ...framesJson[0], catchingUp: true })
    expect(noticeFor('connected', frame, 'on', note)).toBe(note)
    expect(noticeFor('offline', frame, 'on', note)?.kind).toBe('error')
    expect(warmingNotice({ toSec: 1500, next: 'proposal' }, evening, '').detail).toContain('camera stays')
  })
  it('offers the live road, or a recording that is called one', () => {
    const card = (catalog: SceneSummary[]) => words(<RoadCard choice={roadChoices(catalog).find(c => c.scenario.id === FIFTH.id)!} selected catalogReady />)
    expect(card([FIFTH])).not.toMatch(/recording/i)
    expect(card([{ ...FIFTH, id: 'turnpike14' }])).toContain('Recording only')
  })

  const mode = (over: Partial<ModeProgress>): ModeProgress =>
    ({ mode: 'walk', requested: 900, arrived: 700, waitingToEnter: 0, meanTripSec: 100, meanCrossingWaitSec: null, ...over })
  it('shows live averages as unmatched, with the cars that never got in', () => {
    const at = (modes: ModeProgress[]) => ({ ...SimulationSnapshot.parse(framesJson[0]), modes })
    const text = words(<SoFar since="5:00 PM" sides={[
      ['existing', at([mode({ meanCrossingWaitSec: 28 }), mode({ mode: 'car', meanTripSec: 64 })])],
      ['proposal', at([mode({}), mode({ mode: 'car', meanTripSec: null, arrived: 0, waitingToEnter: 83 })])]]} />)
    expect(text).toContain('not a matched comparison')
    expect(text).toContain('83 waiting')
    expect(text).toContain(CAVEAT)
    expect(text).toMatch(/Car 1 min 4 s 700 arrived, 0 waiting – 0 arrived/)
    expect(words(<SoFar since="" sides={[['existing', null]]} />)).toContain('No trip counts yet')
  })
  it('gives each recorded result the wording the repeat runs allow', () => {
    const text = words(<Recorded manifest={manifest} />), found = Object.fromEntries(findingsOf(manifest).map(f => [f.id, f.verdict]))
    expect(found).toEqual({ 'walk.crossing_wait': 'Little or no change', 'walk.trip_time': 'Little or no change',
      'bike.trip_time': 'No clear change', 'bus.trip_time': 'No clear change', 'car.trip_time': 'Much slower' })
    const cars = manifest.layouts.proposal.ledger.find(t => t.mode === 'car')!
    expect(text).toContain(`${cars.waitingToEnter} of ${cars.requested.toLocaleString('en-US')} cars never got into the proposal`)
    expect(text).toContain(CAVEAT)
    expect(text).toContain('Illustrative')
    expect(text + words(<Design manifest={manifest} />)).not.toMatch(/—|faster|quicker trip/)
    expect(words(<Design manifest={manifest} />)).toMatch(/15 ft 21\.8 ft.*54 ft 39\.4 ft/)
  })
  it('follows the manifest, not the published numbers', () => {
    const car = manifest.results.find(r => r.id === 'car.trip_time')!
    expect(verdictOf({ ...car, proposal: car.existing })).toBe('No clear change')
    expect(verdictOf({ ...car, proposal: { ...car.proposal, value: null } })).toBe('Comparison unavailable')
  })
})

describe('the recording', () => {
  afterEach(() => vi.unstubAllGlobals())
  const serve = (change: (name: string, body: Buffer) => Buffer = (_, b) => b) => vi.stubGlobal('fetch', async (url: string) => {
    const name = url.split('/').at(-1)!
    return new Response(new Uint8Array(change(name, file(name))))
  })
  it('opens when every file is the one the manifest names', async () => {
    serve()
    const pair = await loadFifthPair(new AbortController().signal)
    expect(pair.outcomes.map(o => o.verdict)).toEqual(['Little or no change', 'No clear change', 'Much slower'])
    expect(pair.outcomes[2]!.note).toContain('never got into the proposal')
  })
  it.each(['existing.layout.json', 'proposal.replay.json'])('refuses an altered %s', async altered => {
    serve((name, body) => name === altered ? Buffer.concat([body, Buffer.from('\n')]) : body)
    await expect(loadFifthPair(new AbortController().signal)).rejects.toThrow(`${altered} does not match its manifest`)
  })
  it('refuses to show files it cannot check', async () => {
    vi.stubGlobal('crypto', {})
    await expect(readChecked('a.json', new ArrayBuffer(0), '')).rejects.toThrow('secure')
  })
})
