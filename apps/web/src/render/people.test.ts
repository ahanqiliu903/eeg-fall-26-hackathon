import { expect, it } from 'vitest'
import { SimulationSnapshot, type Walker } from '@interstate/contracts'
import framesJson from '../../../../packages/contracts/fixtures/frames.json'
import { Crowd } from './people'

const base = SimulationSnapshot.parse(framesJson[0])
const frame = (simSec: number, walkers: Walker[]) => ({ ...base, simSec, walkers })
const seen = (c: Crowd, now: number, id = 'w') => { c.advance(now); return { ...c.people.get(id)! } }

it('walks between two reports and stops at the last one', () => {
  const c = new Crowd('walkers')
  c.ingest(frame(1, [['w', 0, 0, 0]]), 0)
  c.ingest(frame(2, [['w', 2, 1, 0]]), 1000)
  const half = seen(c, 1500)
  expect(half.x).toBeGreaterThan(.3); expect(half.x).toBeLessThan(2)
  expect(half.z).toBeCloseTo(-half.x / 2) // north is -z
  expect(half.moving).toBe(true)
  const end = seen(c, 60_000)
  expect([end.x, end.z, end.moving]).toEqual([2, -1, false])
  expect(end.walked - half.walked).toBeCloseTo(Math.hypot(2 - half.x, 1 + half.z))
  expect(c.ingest(frame(2, [['w', 9, 9, 0]]), 61_000)).toBe(false) // paused: nothing new to show
})

it('does not jump when a report arrives early or late', () => {
  const c = new Crowd('walkers')
  c.ingest(frame(1, [['w', 0, 0, 0]]), 0)
  c.ingest(frame(2, [['w', 1, 0, 0]]), 100)
  const before = seen(c, 130).x
  c.ingest(frame(3, [['w', 2, 0, 0]]), 130)
  expect(seen(c, 130).x).toBeCloseTo(before, 5)
})

it('turns the short way across south', () => {
  const c = new Crowd('walkers')
  c.ingest(frame(1, [['w', 0, 0, 3.1]]), 0)
  c.ingest(frame(2, [['w', 0, 0, -3.1]]), 100)
  for (let t = 100; t < 260; t += 10) expect(Math.abs(seen(c, t).yaw)).toBeGreaterThan(3.05)
  expect(Math.cos(seen(c, 400).yaw)).toBeCloseTo(Math.cos(-3.1))
})

it('fades people in, and out where they were last seen', () => {
  const c = new Crowd('walkers')
  c.ingest(frame(1, [['w', 5, 0, 0]]), 0)
  expect(seen(c, 0).fade).toBe(0)
  c.ingest(frame(2, [['w', 6, 0, 0]]), 100)
  c.advance(400)
  c.ingest(frame(3, []), 500)
  const going = seen(c, 550)
  expect(going.fade).toBeGreaterThan(0); expect(going.fade).toBeLessThan(1)
  expect(going.x).toBe(6)
  c.ingest(frame(4, []), 600)
  expect(c.people.size).toBe(0)
  c.ingest({ ...frame(1, [['w', 5, 0, 0]]), scenarioId: 'next' }, 700)
  expect(seen(c, 700).x).toBe(5) // a new session starts over
})
