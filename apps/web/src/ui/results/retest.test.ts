import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RoadScene, SessionRequest, SimulationSnapshot, type CompiledBundleReference, type DesignRevision, type TrafficAlert } from '@interstate/contracts'
import sceneJson from '../../../../../packages/contracts/fixtures/scene.json'
import framesJson from '../../../../../packages/contracts/fixtures/frames.json'
import sessionJson from '../../../../../packages/contracts/fixtures/session.json'
import reportJson from '../../../../../packages/contracts/fixtures/run-report.json'
import { useBuildStore } from '../../build'
import { useSimulationStore } from '../../simulation'
import { useTwinStore } from '../compare/twin'
import { retestSession, useControl } from '../control'
import { cancelRetest, editDesign, retest, stopFor, useRetest } from './retest'

const base = RoadScene.parse(sceneJson), frame = SimulationSnapshot.parse(framesJson[0])
// The same ids on a rebuilt road: demo_0 has moved, demo_1 has not, ramp_0 is new.
const rebuilt: RoadScene = { ...base, version: 'built-1',
  roadSegments: [...base.roadSegments, { id: 'ramp', name: 'New ramp', laneIds: ['ramp_0'] }],
  lanes: [{ ...base.lanes[0]!, centerline: [[0, 50, 0], [200, 50, 0]] }, base.lanes[1]!, { ...base.lanes[0]!, id: 'ramp_0', segmentId: 'ramp' }] }
const request = { ...SessionRequest.parse(sessionJson.request), sceneId: 'turnpike14' }
const bundleId = 'b'.repeat(64), originalId = 'c'.repeat(64)
const alert = { ...reportJson.alerts[0], onsetSec: 40 } as TrafficAlert

const sim = useSimulationStore.getState, retesting = useRetest.getState, build = useBuildStore.getState
class Socket {
  static all: Socket[] = []
  constructor(readonly url: string) { Socket.all.push(this) }
  onmessage?: (e: { data: string }) => void
  onclose?: () => void
  close() { this.onclose?.() }
  emit(f: unknown) { this.onmessage?.({ data: JSON.stringify(f) }) }
}
const to = (id: string) => Socket.all.filter(s => s.url.endsWith('/' + id)).at(-1)!
const flush = () => vi.waitFor(() => new Promise(r => setTimeout(r, 0)))

type Reply = Response | Promise<Response> | (() => Response | Promise<Response>)
/** Answers by endpoint. A list is used up in order, and its last entry repeats. */
let routes: Record<string, Reply[]>
const calls: { key: string; body: any }[] = []
const http = vi.fn(async (url: string, init?: RequestInit) => {
  const key = `${init?.method ?? 'GET'} ${new URL(url).pathname}`
  calls.push({ key, body: init?.body ? JSON.parse(String(init.body)) : undefined })
  const list = routes[key] ?? (key.startsWith('DELETE') ? [() => new Response(null, { status: 204 })] : [])
  const reply = list.length > 1 ? list.shift()! : list[0]
  if (!reply) return Response.json({ detail: 'missing' }, { status: 404 })
  return typeof reply === 'function' ? reply() : reply
})
const json = (body: unknown, status = 200) => () => Response.json(body, { status })
const info = (scenarioId: string, more = {}) => ({ scenarioId, sceneId: 'turnpike14', sceneVersion: base.version, ...more })
const made = (key: string) => calls.filter(c => c.key === key)

let revision = 0
const draft = (): DesignRevision => ({ formatVersion: 1, designId: 'd', revisionId: `r${++revision}`, parentRevisionId: null, baseSceneId: 'turnpike14',
  baseSceneVersion: base.version, edits: [{ type: 'setRoad', roadId: 'demo', speedLimitMps: 20 }] })
const bundleOf = (d: DesignRevision): CompiledBundleReference => ({ ...reportJson.bundle, bundleId, designId: d.designId, revisionId: d.revisionId, sceneVersion: 'built-1' })
const edit = () => { const d = draft(); useBuildStore.setState({ scene: base, draft: d, active: true }); return d }

beforeEach(async () => {
  Socket.all = []; calls.length = 0
  vi.stubGlobal('WebSocket', Socket); vi.stubGlobal('fetch', http)
  routes = {
    'GET /api/scenes/turnpike14': [json(base)], [`GET /api/bundles/${bundleId}/scene`]: [json(rebuilt)],
    'POST /api/sessions': [json(info('one')), json(info('two', { sceneVersion: 'built-1', bundleId }))],
  }
  useControl.setState({ phase: 'sim', request, compare: 'off', resumeSpeed: 60 })
  await sim().start(request)
  to('one').emit({ ...frame, scenarioId: 'one' })
})
afterEach(() => {
  useControl.setState({ phase: 'home', request: null, compare: 'off', compareError: null })
  useTwinStore.getState().stop(); sim().disconnect()
  useBuildStore.setState(useBuildStore.getInitialState(), true)
  vi.unstubAllGlobals()
})

it('starts a fresh editor with the straight ramp shape', () => {
  editDesign()
  expect(build()).toMatchObject({ active: true, shape: 'straight' })
  expect(build().draft?.edits).toEqual([])
})

describe('replacing a run', () => {
  const next = { ...request, bundleId }
  it('keeps the old run until the new one exists, then swaps and closes the old', async () => {
    let answer!: (r: Response) => void
    routes['POST /api/sessions'] = [new Promise(r => { answer = r })]
    const done = sim().replace(next)
    await flush()
    to('one').emit({ ...framesJson[1], scenarioId: 'one' })
    expect(sim()).toMatchObject({ replacing: true, status: 'connected', scene: { version: 'fixture-1' }, snapshot: { simSec: framesJson[1]!.simSec } })
    expect(made('DELETE /api/sessions/one')).toHaveLength(0)
    answer(json(info('two', { sceneVersion: 'built-1' }))())
    expect(await done).toBe('replaced')
    expect(sim()).toMatchObject({ replacing: false, scene: { version: 'built-1' }, session: { scenarioId: 'two' }, mapId: 'turnpike14' })
    expect(made('DELETE /api/sessions/one')).toHaveLength(1)
  })
  it('leaves scene, frame and selection in place after a failure, and says so', async () => {
    sim().selectLane('demo_0')
    routes['POST /api/sessions'] = [json({ detail: 'Simulation startup failed' }, 503)]
    expect(await sim().replace(next)).toBe('failed')
    expect(sim()).toMatchObject({ status: 'connected', scene: { version: 'fixture-1' }, session: { scenarioId: 'one' }, selectedLaneId: 'demo_0' })
    expect(sim().replaceError).toContain('could not run this design')
    to('one').emit({ ...framesJson[1], scenarioId: 'one' })
    expect(sim().replaceError).not.toBeNull()
    expect(made('DELETE /api/sessions/one')).toHaveLength(0)
  })
  it('gives up the old run only when the server is full, and tries once more', async () => {
    const full = json({ detail: 'Simulation capacity reached' }, 503), onRelease = vi.fn()
    routes['POST /api/sessions'] = [full, full]
    expect(await sim().replace(next, { onRelease })).toBe('failed')
    expect(onRelease).toHaveBeenCalledTimes(1)
    expect(sim()).toMatchObject({ status: 'frozen', scene: { version: 'fixture-1' }, snapshot: { scenarioId: 'one' } })
    expect(made('DELETE /api/sessions/one')).toHaveLength(1)
    routes['POST /api/sessions'] = [json(info('two', { sceneVersion: 'built-1' }))]
    expect(await sim().replace(next)).toBe('replaced')
    expect(made('DELETE /api/sessions/one')).toHaveLength(1)
  })
  it('never shows an older answer, and keeps quiet about an older failure', async () => {
    let first!: (r: Response) => void
    routes['POST /api/sessions'] = [new Promise(r => { first = r }), json(info('two', { sceneVersion: 'built-1' }))]
    const old = sim().replace(next)
    await flush()
    expect(await sim().replace(next)).toBe('replaced')
    first(json(info('late', { sceneVersion: 'built-1' }))())
    expect(await old).toBe('superseded')
    expect(sim().session?.scenarioId).toBe('two')
    await vi.waitFor(() => expect(made('DELETE /api/sessions/late')).toHaveLength(1))

    let second!: (r: Response) => void
    routes['POST /api/sessions'] = [new Promise(r => { second = r }), json(info('three', { sceneVersion: 'built-1' }))]
    const failing = sim().replace(next)
    await flush()
    await sim().replace(next)
    second(json({}, 500)())
    expect(await failing).toBe('superseded')
    expect(sim()).toMatchObject({ replaceError: null, session: { scenarioId: 'three' } })
  })
  it('carries a selected lane over only if the same road is still there', async () => {
    sim().selectLane('demo_1')
    await sim().replace(next)
    expect(sim().selectedLaneId).toBe('demo_1')
    routes['POST /api/sessions'] = [json(info('three'))]
    sim().selectLane('demo_0') // same id, but the rebuilt road runs elsewhere
    await sim().replace(request)
    expect(sim().selectedLaneId).toBeNull()
  })
  it('reuses the scene object, and so its geometry, when the roads are the same', async () => {
    const before = sim().scene
    routes['POST /api/sessions'] = [json(info('two'))]
    await sim().replace(request)
    expect(sim().scene).toBe(before)
  })
  it('drops everything when the player exits first', async () => {
    let answer!: (r: Response) => void
    routes['POST /api/sessions'] = [new Promise(r => { answer = r })]
    const done = sim().replace(next)
    await flush()
    sim().disconnect()
    answer(json(info('two', { sceneVersion: 'built-1' }))())
    expect(await done).toBe('superseded')
    expect(sim()).toMatchObject({ status: 'idle', scene: null, session: null })
  })
})

describe('two road layouts side by side', () => {
  const both = info('two', { sceneVersion: 'built-1', baselineId: 'side', referenceSceneVersion: base.version })
  it('gives each side its own roads and checks lanes against them', async () => {
    const original = sim().scene
    routes['POST /api/sessions'] = [json(both)]
    expect(await retestSession({ ...request, bundleId, compare: true })).toBe('replaced')
    expect(useTwinStore.getState().referenceScene).toBe(original)
    expect(useControl.getState().compare).toBe('on')
    const on = (scenarioId: string) => ({ ...frame, scenarioId, vehicles: [{ ...frame.vehicles[0]!, laneId: 'ramp_0' }], laneState: [], events: [] })
    to('two').emit(on('two')); to('side').emit(on('side'))
    expect(sim().status).toBe('connected')
    expect(useTwinStore.getState().status).toBe('stale') // the original has no such ramp
  })
  it('shares one scene object when both sides run the same roads', async () => {
    routes['POST /api/sessions'] = [json({ ...both, referenceSceneVersion: 'built-1' })]
    await retestSession({ ...request, bundleId, compare: true })
    expect(useTwinStore.getState().referenceScene).toBe(sim().scene)
  })
})

describe('retesting a draft', () => {
  it('builds, starts and tells the editor which roads are on the map', async () => {
    const d = edit()
    routes['POST /api/designs/compile'] = [json(bundleOf(d))]
    await retest()
    expect(made('POST /api/designs/compile')[0]!.body).toEqual(d)
    expect(made('POST /api/sessions').at(-1)!.body).toMatchObject({ bundleId, sceneId: 'turnpike14', seed: request.seed })
    expect(sim().scene?.version).toBe('built-1')
    expect(retesting()).toMatchObject({ stage: 'idle', error: null, tested: { revisionId: d.revisionId } })
    expect(build()).toMatchObject({ draft: d, active: false, accepted: { revisionId: d.revisionId } })
    // Building again continues the same draft against the original roads.
    expect(build().begin('turnpike14', sim().scene!)).toBe(true)
    expect(build()).toMatchObject({ draft: d, scene: { version: base.version } })
  })
  it('hands a refused build to the editor and keeps the old run', async () => {
    const d = edit(), diagnostics = [{ code: 'BAD_LANE', severity: 'error', message: 'The ramp joins a lane that does not exist.', revisionId: d.revisionId, roadId: 'demo' }]
    routes['POST /api/designs/compile'] = [json({ diagnostics }, 422)]
    await retest()
    expect(build().diagnostics).toEqual(diagnostics)
    expect(build().draft).toEqual(d)
    expect(retesting()).toMatchObject({ stage: 'idle', error: 'The ramp joins a lane that does not exist.', tested: null })
    expect(sim().session?.scenarioId).toBe('one')
  })
  it('lets the newest draft win, whichever build answers last', async () => {
    const one = edit()
    let late!: (r: Response) => void
    routes['POST /api/designs/compile'] = [new Promise(r => { late = r })]
    const old = retest()
    const two = edit()
    routes['POST /api/designs/compile'] = [json(bundleOf(two))]
    await retest()
    late(json({ diagnostics: [] }, 422)())
    await old
    expect(retesting()).toMatchObject({ stage: 'idle', error: null, note: null, tested: { revisionId: two.revisionId } })
    expect(made('POST /api/sessions')).toHaveLength(2)
    expect(one.revisionId).not.toBe(two.revisionId)
  })
  it('does not put a design on the map after the draft moved on', async () => {
    const d = edit()
    let answer!: (r: Response) => void
    routes['POST /api/designs/compile'] = [json(bundleOf(d))]
    routes['POST /api/sessions'] = [new Promise(r => { answer = r })]
    const done = retest()
    await vi.waitFor(() => expect(retesting().stage).toBe('starting'))
    await flush()
    edit()
    answer(json(info('two', { sceneVersion: 'built-1', bundleId }))())
    await done
    expect(sim()).toMatchObject({ replacing: false, session: { scenarioId: 'one' }, scene: { version: 'fixture-1' } })
    expect(build().accepted).toBeNull()
    expect(retesting().note).toContain('Test it again')
  })
  it('stops where the player was watching the problem, never before it began', () => {
    expect(stopFor(request, 90, alert)).toBe(90)
    expect(stopFor(request, 10, alert)).toBe(40)
    expect(stopFor(request, 90, null)).toBeNull() // nothing to stop for without an official test
  })
  it('runs to the earlier problem and stops there', async () => {
    const d = edit()
    useRetest.setState({ chosen: alert })
    to('one').emit({ ...frame, scenarioId: 'one', simSec: 20, events: [] })
    routes['POST /api/designs/compile'] = [json(bundleOf(d))]
    routes['POST /api/sessions/two/command'] = [() => Response.json({ commandId: calls.at(-1)!.body.commandId, appliedAtSimSec: 40 })]
    const done = retest()
    await vi.waitFor(() => expect(sim().session?.scenarioId).toBe('two'))
    expect(made('POST /api/sessions').at(-1)!.body.speedTarget).toBe(0)
    to('two').emit({ ...frame, scenarioId: 'two', simSec: 0, speedTarget: 0, events: [] })
    await vi.waitFor(() => expect(made('POST /api/sessions/two/command')[0]?.body).toMatchObject({ type: 'ADVANCE_TO', payload: { simSec: 40 } }))
    expect(retesting().stage).toBe('running')
    to('two').emit({ ...frame, scenarioId: 'two', simSec: 40, speedTarget: 0, events: [] })
    await done
    expect(retesting()).toMatchObject({ stage: 'idle', error: null, goal: { id: alert.id } })
  })
  it('cancels without touching the run on screen', async () => {
    edit()
    routes['POST /api/designs/compile'] = [new Promise(() => {})]
    void retest()
    cancelRetest()
    expect(retesting()).toMatchObject({ stage: 'idle', error: null })
    expect(sim()).toMatchObject({ status: 'connected', session: { scenarioId: 'one' } })
  })
})
