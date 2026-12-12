import type { RoadScene } from '@interstate/contracts'
import { buildLaneIndex, type LaneIndex } from './lanes'
import { buildRoads, type RoadGeometry } from './roads'
import { buildScenery, type SceneryGeometry } from './scenery'

export interface World { index: LaneIndex; roads: RoadGeometry; scenery: SceneryGeometry }
const cache = new WeakMap<RoadScene, World>()
/** Built once per scene and shared by both Parallel Universes viewports. */
export function worldOf(scene: RoadScene): World {
  let w = cache.get(scene)
  if (!w) {
    const index = buildLaneIndex(scene)
    cache.set(scene, w = { index, roads: buildRoads(scene, index), scenery: buildScenery(scene, index) })
  }
  return w
}
