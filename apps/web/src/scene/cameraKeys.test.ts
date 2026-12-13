import { expect, test, vi } from 'vitest'
import { Vector3 } from 'three'
import { CameraKeys, orbit } from './cameraKeys'

const heading = (pos: Vector3, target: Vector3) => Math.atan2(target.x - pos.x, pos.z - target.z)

test('turning keeps distance and tilt, and goes clockwise', () => {
  const target = new Vector3(10, 0, -5), pos = new Vector3(10, 300, 395)
  orbit(pos, target, Math.PI / 2, 0)
  expect(heading(pos, target)).toBeCloseTo(Math.PI / 2)
  expect(pos.distanceTo(target)).toBeCloseTo(500)
  expect(pos.y).toBeCloseTo(300)
})

test('tilt stops before the horizon and before straight down', () => {
  const target = new Vector3(), pos = new Vector3(0, 300, 400)
  orbit(pos, target, 0, 9)
  expect(pos.y / pos.length()).toBeCloseTo(Math.cos(76 * Math.PI / 180))
  orbit(pos, target, 0, -9)
  expect(pos.z).toBeGreaterThan(0)
})

test('facing north swings round without changing distance', () => {
  const keys = new CameraKeys(() => {}), target = new Vector3(), pos = new Vector3(3, 300, -400)
  keys.faceNorth(pos, target)
  for (let i = 0; i < 200; i++) {
    keys.step(pos, target, 1 / 60, false)
    expect(pos.length()).toBeCloseTo(Math.hypot(3, 300, 400))
  }
  expect(heading(pos, target)).toBeCloseTo(0)
})

test('facing north lands on north even while a turn is still slowing down', () => {
  const on: Record<string, (e: unknown) => void> = {}
  vi.stubGlobal('addEventListener', (type: string, run: (e: unknown) => void) => { on[type] = run })
  vi.stubGlobal('Element', class {})
  const keys = new CameraKeys(() => {}), target = new Vector3(), pos = new Vector3(0, 300, 400)
  keys.listen()
  const key = { code: 'ArrowRight', target: null, preventDefault() {} }
  on.keydown(key)
  for (let i = 0; i < 30; i++) keys.step(pos, target, 1 / 60, false)
  on.keyup(key)
  keys.faceNorth(pos, target)
  for (let i = 0; i < 200; i++) keys.step(pos, target, 1 / 60, false)
  expect(heading(pos, target)).toBeCloseTo(0, 2)
  vi.unstubAllGlobals()
})
