import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { RoadScene } from '@interstate/contracts'
import { worldOf } from '../../../render/build'
import { isCarRollover, traitsOf } from '../../../render/traits'

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const file = read('../../../../../../data/roads/fdr_lower_manhattan/scenery.json')
const road = read('../../dev/fdr-placeholder.json')
const scene = RoadScene.parse({ ...road, scenery: file.scenery }) // throws if the scenery breaks wire v1
const item = (id: string) => scene.scenery.find(s => s.id === id)!
const { scenery, view } = worldOf(scene)

describe('FDR scenery', () => {
  it('shares its origin with the road and credits OpenStreetMap', () => {
    expect(file.originLatLon).toEqual(road.originLatLon)
    expect(file.provenance.attribution).toContain('OpenStreetMap')
  })
  it('orders the bridges south to north and gives each two towers the right distance apart', () => {
    const spans = { 'brooklyn-bridge': 486, 'manhattan-bridge': 448, 'williamsburg-bridge': 488 }
    const north = Object.entries(spans).map(([id, span]) => {
      const [, , a, b] = item(id).footprint
      expect(Math.abs(Math.hypot(a![0] - b![0], a![1] - b![1]) - span)).toBeLessThan(15)
      return a![1]
    })
    expect(north).toEqual([...north].sort((a, b) => a - b))
  })
  it('clears the roadway: no simulated lane is higher than a bridge deck it passes under', () => {
    for (const id of ['brooklyn-bridge', 'manhattan-bridge', 'williamsburg-bridge']) {
      const [, a, b] = item(id).footprint
      for (const lane of scene.lanes) for (const [e, n, u] of lane.centerline) {
        const dx = b![0] - a![0], dy = b![1] - a![1], t = ((e - a![0]) * dx + (n - a![1]) * dy) / (dx * dx + dy * dy)
        const off = Math.hypot(a![0] + dx * t - e, a![1] + dy * t - n)
        if (t > 0 && t < 1 && off < 12) expect(a![2] + (b![2] - a![2]) * t - u).toBeGreaterThan(6)
      }
    }
  })
  it('builds finite geometry for every landmark', () => {
    for (const g of [scenery.flats, ...scenery.blocks, scenery.bridges!.solid, scenery.bridges!.detail, scenery.boats!])
      expect(g.attributes.position!.array.every(Number.isFinite)).toBe(true)
    expect(scenery.blocks.length).toBeGreaterThan(10)
    expect(scenery.places.map(p => p.name)).toEqual(expect.arrayContaining(['One World Trade Center', '8 Spruce Street', 'Pier 17']))
    expect(view).not.toBeNull()
  })
  it('reads vehicle and airfield rules from the scene', () => {
    expect(traitsOf(scene)).toEqual({ trucks: false, airfield: false })
    expect(isCarRollover('TRUCK_ROLLOVER', scene)).toBe(true)
  })
})

it('leaves the Exit 14 scene on its own scenery path', () => {
  const exit14 = RoadScene.parse(read('../../../../../../data/roads/road_scene.json'))
  const w = worldOf(exit14)
  expect(traitsOf(exit14)).toEqual({ trucks: true, airfield: true })
  expect(w.view).toBeNull()
  expect(w.scenery.bridges).toBeNull()
  expect(w.scenery.blocks).toHaveLength(1)
  expect(w.scenery.aircraft).toHaveLength(18)
})
