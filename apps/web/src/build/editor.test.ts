import { afterEach, describe, expect, it } from 'vitest'
import { DesignRevision, RoadScene, type Point } from '@interstate/contracts'
import sceneFixture from '../../../../packages/contracts/fixtures/scene.json'
import { pickBaseRoad } from './geometry'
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
afterEach(() => useBuildStore.setState(initial, true))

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
