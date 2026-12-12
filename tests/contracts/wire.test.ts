import { describe, expect, it } from 'vitest'
import * as wire from '@interstate/contracts'
import scene from '../../packages/contracts/fixtures/scene.json'
import frames from '../../packages/contracts/fixtures/frames.json'
import session from '../../packages/contracts/fixtures/session.json'

describe('wire v1', () => {
  it('reads Python snapshots with stable lane references', () => {
    const lanes = new Map(wire.RoadScene.parse(scene).lanes.map(l => [l.id, l]))
    for (const frame of frames) {
      const parsed = wire.SimulationSnapshot.parse(frame)
      expect(parsed).toEqual(frame)
      for (const v of parsed.vehicles) {
        expect(lanes.get(v.laneId)?.allowedClasses).toContain(v.class)
      }
      for (const l of parsed.laneState) expect(lanes.has(l.laneId)).toBe(true)
    }
  })
  it('round trips session examples', () => {
    expect(wire.SceneSummary.parse(session.summary)).toEqual(session.summary)
    expect(wire.SessionRequest.parse(session.request)).toEqual(session.request)
    expect(wire.SessionInfo.parse(session.info)).toEqual(session.info)
    expect(wire.SimulationCommand.parse(session.command)).toEqual(session.command)
    expect(wire.CommandAck.parse(session.ack)).toEqual(session.ack)
    expect(wire.ExperimentDefinition.parse(session.experiment)).toEqual(session.experiment)
    expect(wire.TripRelease.parse(session.release)).toEqual(session.release)
  })
  it.each([
    ['SET_SPEED', {speedTarget:121}], ['HARD_BRAKE', {durationSec:31, vehicleId:'t'}],
    ['CLEAR', {laneId:'x'}], ['TRUCK_ROLLOVER', {durationSec:60}],
    ['FALLEN_TREE', {laneId:'a',durationSec:-1}],
  ])('rejects malformed %s', (type,payload) => {
    expect(wire.SimulationCommand.safeParse({...session.command,type,payload}).success).toBe(false)
  })
  it('requires hypothetical aircraft events', () => {
    expect(wire.SimulationEvent.safeParse({...session.experiment.changes[0],
      type:'AIRCRAFT_OBSTRUCTION',fictional:false}).success).toBe(false)
  })
})
