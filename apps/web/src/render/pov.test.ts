import { expect, test } from 'vitest'
import { vehiclePov } from './pov'

const track = { pos:{x:50,y:7,z:20,dx:1,dy:0,dz:0}, rear:{x:45.5,y:7,z:20}, lengthM:4.5, kind:'passenger' as const }

test('driver eye stays in the vehicle and looks along its direction of travel', () => {
  const {eye,target}=vehiclePov(track)
  expect(eye.x).toBeGreaterThan(track.rear.x)
  expect(eye.x).toBeLessThan(track.pos.x)
  expect(eye.y).toBeCloseTo(8.55)
  expect(target.clone().sub(eye).normalize().toArray()).toEqual([1,0,0])
  expect(track.pos).toEqual({x:50,y:7,z:20,dx:1,dy:0,dz:0})
})

test('eye and heading follow an elevated descending road in either direction', () => {
  const ramp={...track,pos:{x:20,y:11,z:10,dx:0,dy:-.2,dz:-1},rear:{x:20,y:12,z:15}}
  const {eye,target}=vehiclePov(ramp)
  expect(eye.y).toBeGreaterThan(ramp.pos.y+1.55)
  expect(target.z).toBeLessThan(eye.z)
  expect(target.y).toBeLessThan(eye.y)
  expect(target.clone().sub(eye).normalize().y).toBeCloseTo(-1/Math.sqrt(26))
})

test('a degenerate body uses the road tangent and truck eye height', () => {
  const {eye,target}=vehiclePov({...track,kind:'truck',rear:{...track.pos}})
  expect(eye.y).toBeCloseTo(9.5)
  expect(target.x).toBeGreaterThan(eye.x)
  expect([...eye.toArray(),...target.toArray()].every(Number.isFinite)).toBe(true)
})
