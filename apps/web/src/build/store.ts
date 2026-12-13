import { create } from 'zustand'
import { DesignRevision, validateDesignReferences, type BuildDiagnostic, type CompiledBundleReference,
  type DesignEdit, type Point, type RoadScene } from '@interstate/contracts'
import { authoredRoads, MIN_RAMP_M, MIN_SPLIT_M, rampShape, sampleShape,
  type RoadPick, type RoadShape, type WideningSide } from './geometry'
import { laneLinkView, type LaneLink } from './laneLinks'
import { useSimulationStore } from '../simulation'

export type BuildTool = 'select' | 'ramp' | 'connection'
type PropertyEdit = Omit<Extract<DesignEdit, { type: 'setRoad' }>, 'type' | 'roadId'>
const id = (kind: string) => `${kind}-${crypto.randomUUID()}`

interface BuildState {
  active: boolean
  scene: RoadScene | null
  draft: DesignRevision | null
  accepted: CompiledBundleReference | null
  testedDraft: DesignRevision | null
  diagnostics: BuildDiagnostic[]
  selected: RoadPick | null
  hover: RoadPick | null
  start: RoadPick | null
  tool: BuildTool
  shape: RoadShape['shape']
  ownLane: boolean
  connectionAction: 'add' | 'remove'
  focusedLink: string | null
  past: DesignRevision[]
  future: DesignRevision[]
  notice: string | null
  begin(sceneId: string, scene: RoadScene): boolean
  leave(): void
  activate(tool: BuildTool): void
  click(pick: RoadPick | null): void
  setHover(pick: RoadPick | null): void
  setShape(shape: RoadShape['shape']): void
  setOwnLane(ownLane: boolean): void
  setConnectionAction(action: 'add' | 'remove'): void
  focusLink(key: string): void
  deleteSelected(): boolean
  setProperties(properties: PropertyEdit): boolean
  setLaneCount(laneCount: number, wideningSide: WideningSide): boolean
  reshape(controlPoints: Point[]): boolean
  undo(): void
  redo(): void
  applyDiagnostics(revisionId: string, diagnostics: BuildDiagnostic[]): boolean
  acceptBundle(bundle: CompiledBundleReference): boolean
}

export function rampError(start: RoadPick, end: RoadPick, ownLane: boolean, shape: RoadShape['shape']): string | null {
  if (start.roadId === end.roadId) return 'Choose a different carriageway for the ramp end.'
  if (start.target.kind === 'endpoint' && start.target.endpoint !== 'end') return 'Start on an incoming lane or the end of its road.'
  if (end.target.kind === 'endpoint' && end.target.endpoint !== 'start') return 'Finish on an outgoing lane or the start of its road.'
  if (Math.hypot(end.point[0] - start.point[0], end.point[1] - start.point[1]) < MIN_RAMP_M) {
    return `Choose points at least ${MIN_RAMP_M} m apart.`
  }
  if (ownLane && end.target.kind !== 'mid') return 'For a dedicated merge lane, pick a point along the road or turn off Own merge lane.'
  if (ownLane && end.laneCount >= 12) return 'The receiving road already has twelve lanes.'
  if (ownLane && end.laneIndex !== 0 && end.laneIndex !== end.laneCount - 1) return 'Choose an outside lane for a dedicated merge.'
  if (!start.allowedClasses.some(vehicle => end.allowedClasses.includes(vehicle))) return 'These lanes allow different vehicle classes.'
  const path = sampleShape({ shape, controlPoints: rampShape(start, end, shape), type: 'reshapeRoad', roadId: 'preview' })
  if (path.some((p, i) => i > 0 && Math.abs(p[2] - path[i - 1][2]) >
    .12 * Math.hypot(p[0] - path[i - 1][0], p[1] - path[i - 1][1]))) {
    return 'This ramp is too steep. Choose points farther apart or at a similar elevation.'
  }
  return null
}

function splitError(design: DesignRevision | null, pick: RoadPick): string | null {
  const { target } = pick
  if (target.kind !== 'mid') return null
  const near = design?.edits.some(edit => edit.type === 'attachRoad' && edit.targetRoadId === pick.roadId &&
    edit.target.kind === 'mid' && Math.abs(edit.target.distanceM - target.distanceM) < MIN_SPLIT_M)
  return near ? 'Choose a point farther from the existing draft junction.' : null
}

const gesture = { start: null, hover: null, notice: null, focusedLink: null }

export const useBuildStore = create<BuildState>((set, get) => {
  function commit(edits: DesignEdit[]): boolean {
    const { draft, scene, past } = get()
    if (!draft || !scene) return false
    const next = DesignRevision.safeParse({ ...draft, revisionId: id('revision'), parentRevisionId: draft.revisionId, edits })
    if (!next.success) {
      const issue = next.error.issues[0]
      set({ notice: edits.length > 256 ? 'This draft has reached its edit limit.' :
        `Invalid edit. ${issue?.message ?? 'Check the road settings.'}` })
      return false
    }
    const diagnostics = validateDesignReferences(next.data, scene.roadSegments.map(s => s.id))
    if (diagnostics.length) { set({ notice: diagnostics[0].message }); return false }
    set({ ...gesture, draft: next.data, past: [...past, draft], future: [], diagnostics: [] })
    return true
  }

  return {
    active: false, scene: null, draft: null, accepted: null, testedDraft: null, diagnostics: [],
    selected: null, ...gesture, tool: 'ramp', shape: 'curved', ownLane: true, connectionAction: 'add',
    past: [], future: [],
    begin(sceneId, scene) {
      const { draft, accepted } = get()
      if (draft?.baseSceneId === sceneId &&
          (scene.version === draft.baseSceneVersion || scene.version === accepted?.sceneVersion)) {
        set({ active: true, ...gesture })
        return true
      }
      if (sceneId !== 'turnpike14') return false
      set({ active: true, scene, tool: 'ramp', ...gesture, diagnostics: [], selected: null, accepted: null, testedDraft: null,
        past: [], future: [],
        draft: { formatVersion: 1, designId: id('design'), revisionId: id('revision'), parentRevisionId: null,
          baseSceneId: sceneId, baseSceneVersion: scene.version, edits: [] } })
      return true
    },
    leave: () => set({ active: false, ...gesture }),
    activate: tool => set({ tool, ...gesture }),
    setHover: hover => set({ hover }),
    setShape: shape => set({ shape }),
    setOwnLane: ownLane => set({ ownLane }),
    setConnectionAction: connectionAction => set({ connectionAction, ...gesture }),
    focusLink: focusedLink => set({ hover: null, focusedLink }),
    click(pick) {
      const { active, draft, tool, start, shape, ownLane, connectionAction, scene, accepted, testedDraft } = get()
      if (!active || !draft) return
      if (tool === 'select') { set({ selected: pick, notice: null }); return }
      if (tool === 'connection') {
        const view = laneLinkView(scene, useSimulationStore.getState().scene, accepted, testedDraft, draft)
        // Receiving markers edit a link. Clicking another lane's body changes the lane being inspected.
        const incoming = view.incomingChoice(start, pick)
        if (incoming) {
          set({ start: incoming, selected: incoming, notice: null, focusedLink: null })
          return
        }
        const error = view.connectionError(start, pick, connectionAction)
        if (error || !pick) { set({ notice: error }); return }
        if (!start) { set({ start: pick, selected: pick, notice: null, focusedLink: null }); return }
        const edit: LaneLink = { type: 'setConnection', action: connectionAction,
          from: { roadId: start.roadId, laneIndex: start.laneIndex }, to: { roadId: pick.roadId, laneIndex: pick.laneIndex } }
        if (commit([...draft.edits, edit])) {
          set({ selected: pick, notice: connectionAction === 'add' ? 'Lane link added to draft.' : 'Lane link marked for removal.' })
        }
        return
      }
      if (!pick) { set({ notice: 'Pick a lane on a road.' }); return }
      const split = splitError(draft, pick)
      if (split) { set({ notice: split }); return }
      if (!start) {
        if (pick.target.kind === 'endpoint' && pick.target.endpoint !== 'end') {
          set({ notice: 'Start on an incoming lane or the end of its road.' }); return
        }
        set({ start: pick, selected: pick, notice: null })
        return
      }
      const error = rampError(start, pick, ownLane, shape)
      if (error) { set({ notice: error }); return }
      const roadId = id('ramp')
      const controlPoints = rampShape(start, pick, shape)
      if (commit([...draft.edits, { type: 'addRoad', roadId, shape, controlPoints, laneCount: 1,
        speedLimitMps: 20, allowedClasses: start.allowedClasses.filter(vehicle => pick.allowedClasses.includes(vehicle)) },
      { type: 'attachRoad', roadId, endpoint: 'start', targetRoadId: start.roadId,
        target: start.target, laneJoins: [{ roadLane: 0, targetLane: start.laneIndex }], join: 'existing' },
      { type: 'attachRoad', roadId, endpoint: 'end', targetRoadId: pick.roadId,
        target: pick.target, laneJoins: [{ roadLane: 0, targetLane: pick.laneIndex }], join: ownLane ? 'own_lane' : 'existing' }])) {
        set({ selected: pick, notice: 'Ramp added to the draft.' })
      }
    },
    deleteSelected() {
      const { draft, selected } = get()
      if (!selected || !draft) return false
      const roadId = selected.roadId
      // Prune explicit links in the same revision. An authored road can be
      // removed at its source so its attachments no longer split the base.
      const authored = draft.edits.some(edit => edit.type === 'addRoad' && edit.roadId === roadId)
      if (authored && draft.edits.some(edit => edit.type === 'attachRoad' && edit.targetRoadId === roadId)) {
        set({ notice: 'Remove the roads attached to this draft road first.' })
        return false
      }
      const edits = draft.edits.filter(edit => {
        if (edit.type === 'setConnection') return edit.from.roadId !== roadId && edit.to.roadId !== roadId
        if (authored && edit.roadId === roadId) return false
        return true
      })
      const ok = commit(authored ? edits : [...edits, { type: 'deleteRoad', roadId }])
      if (ok) set({ selected: null, notice: 'Road removed from the draft.' })
      return ok
    },
    setProperties(properties) {
      const { draft, selected } = get()
      if (!draft || !selected) return false
      return commit([...draft.edits, { type: 'setRoad', roadId: selected.roadId, ...properties }])
    },
    setLaneCount(laneCount, wideningSide) {
      return get().setProperties({ laneCount, wideningSide })
    },
    reshape(controlPoints) {
      const { draft, selected } = get()
      if (!draft || !selected) return false
      const road = authoredRoads(draft.edits).find(r => r.roadId === selected.roadId)
      if (!road) return false
      return commit([...draft.edits, { type: 'reshapeRoad', roadId: road.roadId, shape: road.shape, controlPoints }])
    },
    undo() {
      const { past, future, draft } = get(), previous = past.at(-1)
      if (previous && draft) set({ ...gesture, draft: previous, past: past.slice(0, -1),
        future: [draft, ...future], selected: null, diagnostics: [] })
    },
    redo() {
      const { past, future, draft } = get(), [next, ...rest] = future
      if (next && draft) set({ ...gesture, draft: next, future: rest,
        past: [...past, draft], selected: null, diagnostics: [] })
    },
    applyDiagnostics(revisionId, diagnostics) {
      if (get().draft?.revisionId !== revisionId || diagnostics.some(d => d.revisionId !== revisionId)) return false
      set({ diagnostics })
      return true
    },
    acceptBundle(bundle) {
      const { draft } = get()
      if (draft?.revisionId !== bundle.revisionId || draft.designId !== bundle.designId) return false
      set({ accepted: bundle, testedDraft: draft, diagnostics: bundle.diagnostics })
      return true
    },
  }
})
