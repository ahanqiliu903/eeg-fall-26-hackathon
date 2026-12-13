import { Vector3, type Ray } from 'three'
import type { Point } from '@interstate/contracts'
import { authoredRoads, LANE_WIDTH_M, pickAuthoredRoad, pickBaseCarriageway, pickBaseRoad, sampleShape } from '../../build/geometry'
import { useBuildStore } from '../../build'
import { laneLinkView } from '../../build/laneLinks'
import { useSimulationStore } from '../../simulation'

const worldPoint = ([x, y, z]: Point) => new Vector3(x, z, -y)
export const mapPoint = (point: Vector3): Point => [point.x, -point.z, point.y]

/** A draft ribbon participates in picking before SUMO has generated its lanes. */
export function pickBuildRoad(ray: Ray, hit: { laneId: string; point: Vector3; distance: number } | null) {
  const { scene, draft, accepted, testedDraft, start, tool, connectionAction } = useBuildStore.getState()
  if (!scene || !draft) return null
  const displayed = useSimulationStore.getState().scene
  const compiled = displayed?.version === accepted?.sceneVersion ? accepted : null
  const roads = authoredRoads(draft.edits)
  const deleted = new Set(draft.edits.flatMap(edit => edit.type === 'deleteRoad' ? [edit.roadId] : []))
  const roadFromBundle = hit && compiled && Object.entries(compiled.roadLaneMap)
    .find(([, lanes]) => lanes.includes(hit.laneId))?.[0]
  const hitPoint = hit && mapPoint(hit.point)
  if (tool === 'connection') {
    const view = laneLinkView(scene, displayed, accepted, testedDraft, draft)
    let marker, nearest = 1.55 ** 2
    const markerPoint = new Vector3()
    for (const pick of view.markers(start, connectionAction)) {
      markerPoint.set(pick.point[0], pick.point[2] + .65, -pick.point[1])
      const distance = ray.distanceSqToPoint(markerPoint)
      if (distance < nearest) { marker = pick; nearest = distance }
    }
    if (marker) return marker
    if (!start) return hit ? view.incoming(hit.laneId) ?? null : null
    if (compiled && displayed && roadFromBundle && hit && hitPoint) {
      const pick = pickBaseRoad(displayed, hit.laneId, hitPoint)
      if (pick) return { ...pick, roadId: roadFromBundle }
    }
  }
  let best = hit && hitPoint ? pickBaseRoad(scene, hit.laneId, hitPoint) : null
  if (roadFromBundle && hitPoint) {
    const road = roads.find(candidate => candidate.roadId === roadFromBundle)
    if (road) best = pickAuthoredRoad(road, hitPoint)
    else best = pickBaseCarriageway(scene, roadFromBundle, hitPoint)
  }
  if (best && deleted.has(best.roadId)) best = null
  let distance = best && hit ? hit.distance + .5 : Infinity
  const onRay = new Vector3(), onRoad = new Vector3()
  for (const road of roads) {
    const path = sampleShape(road)
    const reach = (LANE_WIDTH_M * road.laneCount / 2 + 1.5) ** 2
    for (let i = 1; i < path.length; i++) {
      if (ray.distanceSqToSegment(worldPoint(path[i - 1]), worldPoint(path[i]), onRay, onRoad) > reach) continue
      const length = ray.origin.distanceTo(onRay)
      if (length >= distance) continue
      const pick = pickAuthoredRoad(road, mapPoint(onRoad))
      if (pick) { distance = length; best = pick }
    }
  }
  if (best) {
    // Changes within a draft are visible before applying the compiler's lane mapping.
    for (const edit of draft.edits) {
      if (edit.type === 'setRoad' && edit.roadId === best.roadId) {
        const laneCount: number = edit.laneCount ?? best.laneCount
        best = { ...best, laneCount, laneIndex: tool === 'connection' ? best.laneIndex : Math.min(best.laneIndex, laneCount - 1),
          allowedClasses: edit.allowedClasses ?? best.allowedClasses }
      }
    }
  }
  return best
}
