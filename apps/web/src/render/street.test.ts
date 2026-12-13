import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { RoadScene } from '@interstate/contracts'
import { worldOf } from './build'
import { blocking, hides } from './cutaway'
import { seasonHour } from './daylight'
import { samplePath } from './lanes'
import { cityModelFor } from './vehicles'

const read = (name: string) => RoadScene.parse(JSON.parse(readFileSync(new URL(`../../../../data/roads/fifth_avenue/${name}.scene.json`, import.meta.url), 'utf8')))

describe.each(['existing', 'proposal'])('Fifth Avenue, %s', name => {
  const scene = read(name), { street, roads, scenery, index, view } = worldOf(scene)
  it('draws the street from its surfaces and leaves out highway furniture', () => {
    expect(street).not.toBeNull(); expect(view).not.toBeNull()
    for (const part of [roads.structure, roads.paint]) expect(part.attributes.position!.count).toBe(0)
    expect(roads.lamps).toHaveLength(0)
    expect(roads.asphalt.attributes.aLane!.count).toBeGreaterThan(0) // clicks still need the lanes
    for (const g of [street!.ground, street!.words, street!.solid, street!.glass, ...scenery.blocks]) expect(g.attributes.position!.array.every(Number.isFinite)).toBe(true)
  })
  it('keeps every signal head and tree of the scene', () => {
    const heads = scene.scenery.filter(s => s.kind.startsWith('signal:'))
    expect(street!.heads.map(h => h.id)).toEqual(heads.map(h => h.id))
    expect(street!.trees).toHaveLength(scene.scenery.filter(s => s.kind === 'tree').length)
    const h = heads[0]!, [a, b] = h.footprint
    expect(Math.cos(street!.heads[0]!.yaw) * (b![0] - a![0]) + Math.sin(street!.heads[0]!.yaw) * (b![1] - a![1])).toBeGreaterThan(.9)
  })
  it('knows the height of sidewalk, road and bike lane', () => {
    const middle = (kind: string, h: number) => { const f = scene.scenery.find(s => s.kind === kind && s.heightM === h)!.footprint, n = f.length; return street!.heightAt(f.reduce((s, p) => s + p[0], 0) / n, -f.reduce((s, p) => s + p[1], 0) / n) }
    expect(middle('surface:sidewalk', .15)).toBeCloseTo(.15); expect(middle('surface:bus', 0)).toBe(0)
    if (name === 'proposal') expect(middle('surface:bike', .08)).toBeCloseTo(.08)
  })
  it('gives every lane a direction, even the ones SUMO makes without length', () => {
    for (const l of index.list) { const o = samplePath(l, 0); expect(Math.hypot(o.dx, o.dz)).toBeCloseTo(1) }
  })
  it('sinks only buildings in the way, and keeps landmarks that hide little', () => {
    const { cut } = street!, eye = { x: view!.eye[0], y: view!.eye[1], z: view!.eye[2] }, target = { x: view!.target[0], y: view!.target[1], z: view!.target[2] }
    const down = blocking(cut, eye, target, [])
    expect(down[cut.tags.get('cathedral-1')!]).toBe(false)
    expect(cut.tags.get('cathedral-20')).toBe(cut.tags.get('cathedral-1'))
    expect(cut.blocks.some(b => hides(b, eye, target.x, target.z) && !down[cut.blocks.indexOf(b)])).toBe(false)
    const straightDown = blocking(cut, { x: 0, y: 200, z: 0.1 }, { x: 0, y: 0, z: 0 }, [])
    expect(straightDown.filter(Boolean)).toHaveLength(0)
  })
})

it('sees through a wall only above its roof', () => {
  const b = { p: [[0, 0], [10, 0], [10, 10], [0, 10]].map(([x, y]) => ({ x, y })) as never, top: 20, box: [0, 0, 10, 10], named: false }
  expect(hides(b, { x: -20, y: 10, z: -5 }, 30, -5)).toBe(true)
  expect(hides(b, { x: -20, y: 200, z: -5 }, 30, -5)).toBe(false)
  expect(hides(b, { x: -20, y: 10, z: -5 }, -5, -5)).toBe(false)
})
it('reads October daylight from the date', () => {
  const lat = 40.7585, lon = -73.977
  expect(seasonHour('2026-10-20T18:05:00-04:00', lat, lon)).toBeCloseTo(16.5, 0) // sunset
  expect(seasonHour('2026-10-20T17:05:00-04:00', lat, lon)).toBeLessThan(15.8)
  expect(seasonHour('2026-12-14T12:00:00-05:00', lat, lon)).toBeCloseTo(12, 0)
})
it('picks city vehicles from the id alone', () => {
  expect(cityModelFor('bus', 1, 'a')).toBe('citybus')
  expect(cityModelFor('passenger', 257, 'taxi.7')).toBe('cab')
  expect(cityModelFor('passenger', 256, 'car.1')).not.toBe('cab')
})
