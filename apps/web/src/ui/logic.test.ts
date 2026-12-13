import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { RoadScene, SessionRequest, SimulationSnapshot, type SimulationEvent } from '@interstate/contracts'
import sceneJson from '../../../../packages/contracts/fixtures/scene.json'
import framesJson from '../../../../packages/contracts/fixtures/frames.json'
import sessionJson from '../../../../packages/contracts/fixtures/session.json'
import { useSimulationStore } from '../simulation'
import { forgetBefore, frameAt, pushFrame, useTwinStore } from './compare/twin'
import { incident, setSpeed, startCompare, stepSpeed, toggleCompare, useControl, watchArmed } from './control'
import { COLUMNS, litDots, signLine } from './dotfont'
import { activeEvents, duration, formatTime, placeOf, roadIndex, toInstant } from './format'

const scene = RoadScene.parse(sceneJson)
const frame = SimulationSnapshot.parse(framesJson[0])
const at = (simSec: number) => ({ ...frame, simSec })
const event: SimulationEvent = {
  id: 'e', type: 'LANE_CLOSURE', startSimTime: 0, durationSec: 10, affectedLaneIds: ['demo_0'], severity: 1, seed: 1,
  fictional: false, provenance: sessionJson.experiment.changes[0].provenance as SimulationEvent['provenance'],
}

describe('time in New Jersey', () => {
  it('uses the offset in force on the chosen date', () => {
    expect(toInstant('2026-12-14', '06:30')).toBe('2026-12-14T06:30:00-05:00')
    expect(toInstant('2026-07-01', '17:00')).toBe('2026-07-01T17:00:00-04:00')
  })
  it('rejects dates that do not exist', () => {
    expect(toInstant('2026-02-30', '06:30')).toBeNull()
    expect(toInstant('', '06:30')).toBeNull()
  })
  it('reads UTC instants as local time', () => expect(formatTime('2026-12-14T11:30:00Z')).toBe('6:30 AM'))
  it('writes durations', () => expect([null, 45, 725, 7200, 5400].map(duration)).toEqual(['–', '45 s', '12 min 5 s', '2 h', '1 h 30 min']))
})

describe('events and places', () => {
  it('drops finished events and keeps open-ended ones', () => {
    const snapshot = { ...at(20), events: [event, { ...event, id: 'open', durationSec: 0 }, { ...event, id: 'late', durationSec: 60 }] }
    expect(activeEvents(snapshot).map(e => e.id)).toEqual(['open', 'late'])
  })
  it('names a lane by its road', () => {
    expect(placeOf(scene, 'demo_1')).toMatchObject({ road: 'Synthetic eastbound', position: 2, total: 2 })
    expect(placeOf(scene, 'missing')).toBeNull()
    expect(roadIndex(scene)).toEqual([{ name: 'Synthetic eastbound', laneId: 'demo_0' }])
    const drawn = { ...scene, roadSegments: scene.roadSegments.map(s => ({ ...s, name: s.id })) }
    expect(placeOf(drawn, 'demo_1')?.road).toBe('New road')
    expect(roadIndex(drawn).map(r => r.name)).toEqual(['New road'])
  })
})

describe('baseline clock alignment', () => {
  it('never shows the future and reports the gap', () => {
    const frames = [at(0), at(6), at(12), at(18)]
    expect(frameAt(frames, 14)).toMatchObject({ snapshot: { simSec: 12 }, previous: { simSec: 6 }, gapSec: 2 })
    expect(frameAt([at(30)], 14).snapshot).toBeNull()
    expect(forgetBefore(frames, 14).map(f => f.simSec)).toEqual([6, 12, 18])
  })
  it('stays bounded without losing the newest frame', () => {
    let frames: SimulationSnapshot[] = []
    for (let i = 0; i < 2000; i++) frames = pushFrame(frames, at(i))
    expect(frames.length).toBeLessThanOrEqual(600)
    expect(frames.at(-1)?.simSec).toBe(1999)
  })
})

describe('message sign', () => {
  it('fits every line on the board', () => {
    const line = signLine('Newark Bay-Hudson County Extension eastbound')
    expect(line).toBe('NEWARK BAY-HUDSON')
    expect(Math.max(...litDots('W'.repeat(COLUMNS)).map(([x]) => x))).toBeLessThan(COLUMNS * 6)
  })
})

describe('engine commands', () => {
  const http = vi.fn()
  const send = vi.fn()
  beforeEach(() => {
    vi.stubGlobal('fetch', http)
    send.mockReset().mockResolvedValue({ commandId: 'x', appliedAtSimSec: 1 })
    useSimulationStore.setState({ scene, snapshot: frame, status: 'connected', selectedLaneId: null, selectedVehicleId: null, sendCommand: send })
    useControl.setState({ phase: 'sim', request: SessionRequest.parse(sessionJson.request), compare: 'off', armed: null, note: null, closureSec: 900 })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('arms without a lane, then fires exactly once at the one clicked', async () => {
    const stop = watchArmed()
    incident('LANE_CLOSURE')
    expect(send).not.toHaveBeenCalled()
    expect(useControl.getState().armed).toBe('LANE_CLOSURE')
    useSimulationStore.getState().selectLane('demo_1')
    useSimulationStore.getState().selectLane('demo_0')
    stop()
    expect(send.mock.calls).toEqual([[{ type: 'LANE_CLOSURE', payload: { laneId: 'demo_1', durationSec: 900 } }]])
    await vi.waitFor(() => expect(useControl.getState().note?.state).toBe('done'))
  })
  it('uses the lane under a clicked car for a lane incident', () => {
    useSimulationStore.getState().selectVehicle('p')
    incident('TRUCK_ROLLOVER')
    expect(send).toHaveBeenCalledWith({ type: 'TRUCK_ROLLOVER', payload: { laneId: 'demo_1', durationSec: 900 } })
  })
  it('reports a refusal without pretending it happened', async () => {
    send.mockRejectedValue(new Error('HTTP 422'))
    useSimulationStore.getState().selectVehicle('p')
    incident('HARD_BRAKE')
    await vi.waitFor(() => expect(useControl.getState().note).toMatchObject({ state: 'error', text: expect.stringContaining('rejected') }))
  })
  it('steps speed within the supported set', () => {
    expect([stepSpeed(0, -1), stepSpeed(1, 1), stepSpeed(60, 1), stepSpeed(120, 1)]).toEqual([0, 60, 120, 120])
  })
  it('asks the engine for one paused lockstep pair and listens to its baseline', async () => {
    const start = vi.fn().mockResolvedValue(undefined), attach = vi.fn()
    const original = { start: useSimulationStore.getState().start, attach: useTwinStore.getState().attach }
    useSimulationStore.setState({ start, snapshot: { ...frame, speedTarget: 0 }, session: { ...sessionJson.info, baselineId: 'base' } })
    useTwinStore.setState({ attach, frames: [{ ...frame, speedTarget: 0 }] })
    await startCompare()
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ compare: true, speedTarget: 0 }))
    expect(attach).toHaveBeenCalledWith('base', scene)
    expect(useControl.getState().compare).toBe('on')
    await setSpeed(60)
    expect(send).toHaveBeenCalledTimes(1)
    useSimulationStore.setState({ start: original.start, session: null })
    useTwinStore.setState({ attach: original.attach, frames: [] })
  })
  it('offers comparison only while connected', () => {
    useSimulationStore.setState({ status: 'stale' })
    toggleCompare()
    expect(useControl.getState().compare).toBe('off')
    useSimulationStore.setState({ status: 'connected' })
    toggleCompare()
    expect(useControl.getState().compare).toBe('confirm')
  })
})
