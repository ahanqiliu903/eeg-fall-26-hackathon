import { expect, it } from 'vitest'
import { RoadScene, SimulationSnapshot } from '@interstate/contracts'
import { buildLaneIndex, projectOnto, samplePath } from './lanes'
import { Motion } from './motion'
import { speedRatio } from './xray'
import sceneJson from '../../../../packages/contracts/fixtures/scene.json'
import framesJson from '../../../../packages/contracts/fixtures/frames.json'

const base = RoadScene.parse(sceneJson)
const frames = framesJson.map(f => SimulationSnapshot.parse(f))
const lane = (id: string, centerline: [number, number, number][], nextLaneIds: string[] = []) => ({
  ...base.lanes[0]!, id, segmentId: id, centerline, nextLaneIds,
})
// East for 100 m, then a climbing turn to the north.
const corner = RoadScene.parse({
  ...base,
  roadSegments: ['a', 'b'].map(id => ({ id, name: id, laneIds: [id] })),
  lanes: [lane('a', [[0, 0, 0], [100, 0, 0]], ['b']), lane('b', [[100, 0, 0], [100, 100, 8]])],
  portals: base.portals.map(p => ({ ...p, laneIds: ['a'] })),
})
const frame = (simSec: number, laneId: string, x: number, y: number, speedMps = 10) => SimulationSnapshot.parse({
  ...frames[0], simSec, events: [], laneState: [], vehicles: [{ id: 'v', class: 'passenger', laneId, x, y, yaw: 0, speedMps, lengthM: 4 }],
})

it('maps east/north/up to Three.js and finds neighbours from geometry', () => {
  const ix = buildLaneIndex(base)
  expect(ix.byId.get('demo_0')!.left).toBe('demo_1')
  expect(ix.byId.get('demo_1')!.right).toBe('demo_0')
  expect(samplePath(ix.byId.get('demo_1')!, 50)).toMatchObject({ x: 50, z: -3.5999999046325684 })
  expect(projectOnto(ix.byId.get('demo_0')!, 28, 4)).toBeCloseTo(28)
})

it('follows the lane around a corner instead of cutting across it', () => {
  const m = new Motion(buildLaneIndex(corner))
  m.ingest(frame(1, 'a', 50, 0), 0)
  m.ingest(frame(11, 'b', 100, 50), 100)
  for (let t = 100; t <= 220; t += 5) {
    m.advance(t)
    const p = m.tracks.get('v')!.pos
    expect(Math.min(Math.abs(p.z), Math.abs(p.x - 100))).toBeLessThan(0.01)
  }
  expect(m.tracks.get('v')!.pos.y).toBeCloseTo(4)
})

it('holds the last reported position when updates stop', () => {
  const m = new Motion(buildLaneIndex(corner))
  m.ingest(frame(1, 'a', 10, 0), 0)
  m.ingest(frame(2, 'a', 20, 0), 100)
  m.advance(60_000)
  expect(m.tracks.get('v')!.pos.x).toBeCloseTo(20)
  expect(m.ingest(frame(2, 'a', 20, 0), 61_000)).toBe(false)
})

it('does not jump when a report arrives early', () => {
  const m = new Motion(buildLaneIndex(corner))
  m.ingest(frame(1, 'a', 10, 0), 0)
  m.ingest(frame(2, 'a', 20, 0), 100)
  m.advance(140)
  const before = m.tracks.get('v')!.pos.x
  m.ingest(frame(3, 'a', 30, 0), 140)
  m.advance(140)
  expect(m.tracks.get('v')!.pos.x).toBeCloseTo(before, 1)
})

it('changes lanes smoothly and removes departed vehicles', () => {
  const m = new Motion(buildLaneIndex(base))
  m.ingest(frame(1, 'demo_0', 20, 0), 0)
  m.ingest(frame(2, 'demo_1', 30, 3.6), 100)
  m.advance(154)
  const z = -m.tracks.get('v')!.pos.z
  expect(z).toBeGreaterThan(0.5); expect(z).toBeLessThan(3.1)
  m.ingest({ ...frames[0]!, simSec: 3, vehicles: [] }, 300)
  expect(m.tracks.get('v')!.leaving).toBe(true)
  m.ingest({ ...frames[0]!, simSec: 4, vehicles: [] }, 400)
  expect(m.tracks.size).toBe(0)
})

it('reports no X-Ray value for a lane without measured speed', () => {
  const l = base.lanes[0]!, s = frames[0]!.laneState[0]!
  expect(speedRatio(l, s)).toBeCloseTo(0.6)
  expect(speedRatio(l, { ...s, meanSpeedMps: null })).toBeNull()
  expect(speedRatio(l, undefined)).toBeNull()
})
