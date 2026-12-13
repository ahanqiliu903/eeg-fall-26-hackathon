import { afterEach, describe, expect, it } from 'vitest'
import { DesignRevision, RoadScene, type Point } from '@interstate/contracts'
import { Ray, Vector3 } from 'three'
import sceneFixture from '../../../../packages/contracts/fixtures/scene.json'
import { pickBuildRoad } from '../scene/build/picking'
import { useSimulationStore } from '../simulation'
import { pickBaseRoad } from './geometry'
import { existingLinkKey, laneLinkView } from './laneLinks'
import { useBuildStore } from './store'

const base = RoadScene.parse(sceneFixture)
const receive: Point = [0, -35, 0]
const scene: RoadScene = {
  ...base, version: 'editor-fixture',
  roadSegments: [...base.roadSegments, { id: 'receive', name: 'Receiving road', laneIds: ['receive_0'] }],
  lanes: [...base.lanes, {
    ...base.lanes[0], segmentId: 'receive', id: 'receive_0',
    centerline: [receive, [100, -35, 0], [200, -35, 0]],
  }],
}
const initial = useBuildStore.getInitialState()
const state = useBuildStore.getState
afterEach(() => {
  useBuildStore.setState(initial, true)
  useSimulationStore.setState({ scene: null })
})

describe('construction draft', () => {
  it('records a branch and dedicated merge in a single revision and undoes all three edits together', () => {
    state().begin('turnpike14', scene)
    const baseRevision = state().draft?.revisionId
    state().click(pickBaseRoad(scene, 'demo_1', [50, 3.6, 0]))
    state().click(pickBaseRoad(scene, 'receive_0', [150, -35, 0]))

    const draft = DesignRevision.parse(state().draft)
    expect(draft.parentRevisionId).toBe(baseRevision)
    expect(draft.edits.map(edit => edit.type)).toEqual(['addRoad', 'attachRoad', 'attachRoad'])
    expect(draft.edits[1]).toMatchObject({
      targetRoadId: 'demo', target: { kind: 'mid', distanceM: 50 },
      laneJoins: [{ roadLane: 0, targetLane: 1 }], join: 'existing',
    })
    expect(draft.edits[2]).toMatchObject({
      targetRoadId: 'receive', target: { kind: 'mid', distanceM: 150 }, join: 'own_lane',
    })
    state().undo()
    expect(state().draft?.revisionId).toBe(baseRevision)
    expect(state().draft?.edits).toEqual([])
    state().redo()
    expect(state().draft).toEqual(draft)
  })

  it('keeps the start when a dedicated merge is attempted at a road endpoint', () => {
    state().begin('turnpike14', scene)
    state().click(pickBaseRoad(scene, 'demo_0', [50, 0, 0]))
    state().click(pickBaseRoad(scene, 'receive_0', [2, -35, 0]))
    expect(state().notice).toContain('dedicated merge lane')
    expect(state().start?.roadId).toBe('demo')
    expect(state().draft?.edits).toEqual([])
    state().setOwnLane(false)
    state().click(pickBaseRoad(scene, 'receive_0', [2, -35, 0]))
    expect(state().draft?.edits[2]).toMatchObject({
      target: { kind: 'endpoint', endpoint: 'start' }, join: 'existing',
    })
  })

  it('inspects a lane from its body and follows its displayed junction connector', () => {
    const via = { ...scene.lanes[0], id: ':merge_0_0', segmentId: ':merge', nextLaneIds: ['receive_0'],
      centerline: [[203, -1, 0], [231, -24, 0]] as Point[] }
    const displayed = { ...scene, lanes: [
      { ...scene.lanes[0], nextLaneIds: [via.id] }, ...scene.lanes.slice(1), via,
    ] }
    state().begin('turnpike14', displayed)
    state().activate('connection')
    const pick = (laneId: string, y: number) => pickBuildRoad(
      new Ray(new Vector3(80, 30, -y), new Vector3(0, -1, 0)),
      { laneId, point: new Vector3(80, 0, -y), distance: 30 },
    )
    state().click(pick('demo_0', 0))
    const from = state().start!
    const view = laneLinkView(displayed, displayed, null, null, state().draft)
    expect(from).toMatchObject({ laneId: 'demo_0', target: { kind: 'endpoint', endpoint: 'end' } })
    const [outgoing] = view.outgoing(from.laneId)
    expect(outgoing.laneId).toBe('receive_0')
    expect(view.connectionPath(existingLinkKey(from, outgoing))).toEqual([from.point, ...via.centerline, outgoing.point])

    state().click(pick('demo_1', 3.6))
    expect(state().start?.laneId).toBe('demo_1')
    expect(state().draft?.edits).toEqual([])
  })

  it('links the displayed fourth lane across an existing wide junction after testing', () => {
    const receiving = { ...scene.lanes[2], centerline: [[245, 0, 0], [345, 0, 0]] as Point[] }
    const original = {
      ...scene,
      lanes: [scene.lanes[0], { ...scene.lanes[1], nextLaneIds: [receiving.id] }, receiving],
    }
    state().begin('turnpike14', original)
    state().activate('select')
    state().click(pickBaseRoad(original, receiving.id, [250, 0, 0]))
    expect(state().setLaneCount(4, 'left')).toBe(true)

    const receivingLanes = [0, 1, 2, 3].map(index => ({
      ...receiving, id: `receive_${index}`,
      centerline: [[245, index * 3.5, 0], [345, index * 3.5, 0]] as Point[],
    }))
    const laneIds = receivingLanes.map(lane => lane.id)
    const displayed = {
      ...original, version: 'compiled-editor-fixture',
      roadSegments: original.roadSegments.map(road => road.id === 'receive' ? { ...road, laneIds } : road),
      lanes: [...original.lanes.slice(0, 2), ...receivingLanes],
    }
    const tested = state().draft!
    const bundle = {
      bundleId: '0'.repeat(64), designId: tested.designId, revisionId: tested.revisionId, sceneVersion: displayed.version,
      portalMap: {}, roadLaneMap: { demo: ['demo_0', 'demo_1'], receive: laneIds }, splitLineage: {},
      compilerVersion: '1.29.0', compilerOptions: [], diagnostics: [],
    }
    state().acceptBundle(bundle)
    useSimulationStore.setState({ scene: displayed })
    state().activate('connection')

    const pick = (laneId: string, east: number, north: number) => {
      const point = new Vector3(east, 0, -north)
      const ray = new Ray(new Vector3(east, 30, -north), new Vector3(0, -1, 0))
      return pickBuildRoad(ray, { laneId, point, distance: 30 })
    }
    state().click(pick('demo_0', 198, 0))
    const view = () => laneLinkView(original, useSimulationStore.getState().scene, state().accepted, state().testedDraft, state().draft)
    expect(view().markers(state().start, 'add').map(lane => lane.laneIndex)).toContain(3)
    const fourth = pick('receive_3', 247, 10.5)
    expect(fourth).toMatchObject({ laneIndex: 3, point: [245, 10.5, 0] })
    state().click(fourth)
    expect(state().notice).toBe('Lane link added to draft.')
    expect(view().draftCount).toBe(1)
    const firstLink = state().draft
    state().click(pick('demo_0', 198, 0))
    state().click(fourth)
    expect(state().notice).toBe('These lanes are already linked.')
    expect(state().draft).toBe(firstLink)
    state().activate('connection')
    state().click(pick('demo_0', 198, 0))
    state().click(pick('receive_2', 247, 7))

    expect(state().draft?.edits.slice(1)).toEqual([3, 2].map(laneIndex => ({
      type: 'setConnection', action: 'add', from: { roadId: 'demo', laneIndex: 0 }, to: { roadId: 'receive', laneIndex },
    })))
    expect(view().draftCount).toBe(2)
    expect(view().appliedCount).toBe(0)

    const built = { ...displayed, version: 'compiled-with-links', lanes: displayed.lanes.map(lane => lane.id === 'demo_0'
      ? { ...lane, nextLaneIds: ['receive_2', 'receive_3'] } : lane) }
    state().acceptBundle({ ...bundle, sceneVersion: built.version, revisionId: state().draft!.revisionId })
    useSimulationStore.setState({ scene: built })
    expect(view().rows.map(row => row.status)).toEqual(['active', 'active'])
    expect(view().appliedCount).toBe(2)

    state().setConnectionAction('remove')
    state().click(pick('demo_0', 198, 0))
    expect(view().markers(state().start, 'remove').map(lane => lane.laneIndex)).toEqual([2, 3])
    state().click(fourth)
    expect(state().notice).toBe('Lane link marked for removal.')
    expect(view().rows).toContainEqual(expect.objectContaining({ status: 'draft', link: expect.objectContaining({ action: 'remove' }) }))
    state().undo()
    state().undo()
    state().undo()
    state().undo()
    expect(view().oldLayout).toBe(true)
    expect(view().connectionError(pick('demo_0', 198, 0), fourth, 'add')).toBe('Retest to see the current lanes on this road.')
  })

  it('retains the draft after diagnostic feedback and ignores a response for a previous revision', () => {
    state().begin('turnpike14', scene)
    const original = state().draft!.revisionId
    state().activate('select')
    state().click(pickBaseRoad(scene, 'demo_0', [40, 0, 0]))
    expect(state().setLaneCount(3, 'right')).toBe(true)
    const design = state().draft!
    expect(state().applyDiagnostics(original, [])).toBe(false)
    const diagnostics = [{
      roadId: 'demo', revisionId: design.revisionId, severity: 'error' as const,
      code: 'INVALID_TEST_EDIT', message: 'The edit failed to compile.',
    }]
    expect(state().applyDiagnostics(design.revisionId, diagnostics)).toBe(true)
    expect(state().draft).toEqual(design)
    expect(state().diagnostics).toEqual(diagnostics)
    state().undo()
    expect(state().draft?.revisionId).toBe(original)
    expect(state().diagnostics).toEqual([])
  })
})
