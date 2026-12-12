import type { RoadScene, SimulationEvent } from '@interstate/contracts'

// What a scene allows, read from the scene itself so no screen needs per-map rules.
export interface Traits {
  /** Any lane open to trucks. FDR Drive has none, so a rollover there is a car. */
  trucks: boolean
  /** A runway in view. The fictional aircraft incident only makes sense beside one. */
  airfield: boolean
}
const cache = new WeakMap<RoadScene, Traits>()
export function traitsOf(scene: RoadScene): Traits {
  let t = cache.get(scene)
  if (!t) cache.set(scene, t = {
    trucks: scene.lanes.some(l => l.allowedClasses.includes('truck')),
    airfield: scene.scenery.some(s => s.kind === 'runway'),
  })
  return t
}

/** The wire has one rollover event. Its name follows the vehicles the road permits. */
export const isCarRollover = (type: SimulationEvent['type'], scene: RoadScene) =>
  type === 'TRUCK_ROLLOVER' && !traitsOf(scene).trucks
