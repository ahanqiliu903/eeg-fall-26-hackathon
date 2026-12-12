import type { RoadScene } from '@interstate/contracts'
import { buildLaneIndex, type LaneIndex } from './lanes'
import { buildRoads, type RoadGeometry } from './roads'
import type { V3 } from './soup'
import { buildScenery, type SceneryGeometry } from './scenery'

export interface World {
  index: LaneIndex; roads: RoadGeometry; scenery: SceneryGeometry
  /** Opening view a scene may carry as a `camera_home` scenery item: eye, then target, in Three.js space. */
  view: { eye: V3; target: V3 } | null
}
const cache = new WeakMap<RoadScene, World>()
/** Built once per scene and shared by both Parallel Universes viewports. */
export function worldOf(scene: RoadScene): World {
  let w = cache.get(scene)
  if (!w) {
    const index = buildLaneIndex(scene)
    const [eye, target] = scene.scenery.find(s => s.kind === 'camera_home')?.footprint.map(([e, n, u]): V3 => [e, u, -n]) ?? []
    cache.set(scene, w = { index, roads: buildRoads(scene, index), scenery: buildScenery(scene, index), view: eye && target ? { eye, target } : null })
  }
  return w
}
