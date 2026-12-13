import type { CompiledBundleReference, DesignEdit, DesignRevision, Point, RoadScene } from '@interstate/contracts'
import { logicalLaneIndex, pickBaseRoad, type RoadPick } from './geometry'

export type LaneLink = Extract<DesignEdit, { type: 'setConnection' }>
interface LinkRow { key: string; link: LaneLink; status: 'draft' | 'active' | 'unavailable' }
type LaneRef = LaneLink['from']
const laneKey = ({ roadId, laneIndex }: LaneRef) => `${roadId}:${laneIndex}`
const linkKey = ({ from, to }: Pick<LaneLink, 'from' | 'to'>) => `${laneKey(from)}>${laneKey(to)}`
export const existingLinkKey = (from: RoadPick, to: RoadPick) => `existing:${from.laneId}>${to.laneId}`
const roadPair = (from: string, to: string) => `${from}>${to}`

function roadEdits(revision: DesignRevision | null) {
  return (revision?.edits ?? []).filter(edit => edit.type !== 'setConnection')
}

function roadLayout(revision: DesignRevision | null) {
  const result = new Map<string, unknown[]>()
  for (const edit of roadEdits(revision)) {
    if (edit.type === 'setRoad' && edit.laneCount === undefined) continue
    const record = edit.type === 'setRoad' ? { laneCount: edit.laneCount, wideningSide: edit.wideningSide } : edit
    for (const id of edit.type === 'attachRoad' ? [edit.roadId, edit.targetRoadId] : [edit.roadId]) {
      const edits = result.get(id) ?? []
      edits.push(record)
      result.set(id, edits)
    }
  }
  return result
}

function linkLayout(scene: RoadScene | null, bundle: CompiledBundleReference | null) {
  const names = new Map<string, string>()
  const lanes = new Map(scene?.lanes.map(lane => [lane.id, lane]))
  const mapped = new Map(Object.entries(bundle?.roadLaneMap ?? {}).flatMap(([roadId, ids]) => ids.map(id => [id, roadId] as const)))
  const starts: RoadPick[] = [], ends: RoadPick[] = []
  const startsById = new Map<string, RoadPick>(), endsById = new Map<string, RoadPick>()
  const outgoing = new Map<string, RoadPick[]>()
  const paths = new Map<string, Point[]>()
  const links = new Map<string, LaneLink>(), pairs = new Set<string>()
  const external = new Map<string, LaneRef>()
  const startNodes = new Map<string, Set<string>>(), endNodes = new Map<string, Set<string>>()
  const remember = (index: Map<string, Set<string>>, laneId: string, node: string) => {
    const segment = lanes.get(laneId)?.segmentId
    if (!segment) return
    const nodes = index.get(segment) ?? new Set<string>()
    nodes.add(node)
    index.set(segment, nodes)
  }
  for (const road of scene?.roadSegments ?? []) {
    if (road.id.startsWith(':')) continue
    for (const laneId of road.laneIds) {
      const lane = lanes.get(laneId)
      if (!lane || !scene) continue
      const roadId = mapped.get(laneId) ?? road.id
      names.set(roadId, road.name)
      external.set(laneId, { roadId, laneIndex: logicalLaneIndex(laneId) })
      const start = pickBaseRoad(scene, laneId, lane.centerline[0])
      const end = pickBaseRoad(scene, laneId, lane.centerline.at(-1)!)
      if (start) {
        const pick: RoadPick = { ...start, roadId, point: lane.centerline[0], target: { kind: 'endpoint', endpoint: 'start' } }
        starts.push(pick)
        startsById.set(laneId, pick)
      }
      if (end) {
        const pick: RoadPick = { ...end, roadId, point: lane.centerline.at(-1)!, target: { kind: 'endpoint', endpoint: 'end' } }
        ends.push(pick)
        endsById.set(laneId, pick)
      }
    }
  }
  for (const [id, from] of external) {
    const targets: RoadPick[] = []
    const pending = (lanes.get(id)?.nextLaneIds ?? []).map(next => ({
      next, node: /^:(.+)_\d+_\d+$/.exec(next)?.[1], via: [] as Point[],
    }))
    const seen = new Set<string>()
    for (const { next, node, via } of pending) {
      if (seen.has(next)) continue
      seen.add(next)
      if (node) remember(endNodes, id, node)
      const to = external.get(next)
      if (to) {
        if (node) remember(startNodes, next, node)
        const pick = startsById.get(next)
        if (pick) {
          targets.push(pick)
          const incoming = endsById.get(id)
          if (incoming && via.length) paths.set(existingLinkKey(incoming, pick), [incoming.point, ...via, pick.point])
        }
        if (from.roadId === to.roadId) continue
        const link: LaneLink = { type: 'setConnection', from, to, action: 'add' }
        links.set(linkKey(link), link)
        pairs.add(roadPair(from.roadId, to.roadId))
      } else if (next.startsWith(':')) {
        const lane = lanes.get(next)
        if (lane) pending.push(...lane.nextLaneIds.map(next => ({ next, node, via: [...via, ...lane.centerline] })))
      }
    }
    if (targets.length) outgoing.set(id, targets)
  }
  return { names, starts, ends, endsById, startsById, outgoing, paths, links, pairs, lanes, startNodes, endNodes }
}

function projectLinks(base: RoadScene | null, revision: DesignRevision | null, defaults: Map<string, LaneLink>) {
  const counts = new Map(base?.roadSegments.map(road => [road.id, road.laneIds.length]))
  let links = new Map(defaults)
  for (const edit of revision?.edits ?? []) {
    if (edit.type === 'setConnection') links.set(linkKey(edit), edit)
    if (edit.type === 'addRoad') counts.set(edit.roadId, edit.laneCount)
    if (edit.type === 'deleteRoad') {
      links = new Map([...links].filter(([, link]) => link.from.roadId !== edit.roadId && link.to.roadId !== edit.roadId))
    }
    if (edit.type !== 'setRoad' || edit.laneCount === undefined) continue
    const count = edit.laneCount
    const delta = count - (counts.get(edit.roadId) ?? count)
    counts.set(edit.roadId, count)
    if (!delta) continue
    const shift = edit.wideningSide === 'right' ? delta : edit.wideningSide === 'center' ? Math.floor(delta / 2) : 0
    const resize = (ref: LaneRef) => ref.roadId === edit.roadId ? { ...ref, laneIndex: ref.laneIndex + shift } : ref
    const exists = (ref: LaneRef) => ref.roadId !== edit.roadId || (ref.laneIndex >= 0 && ref.laneIndex < count)
    const resized = new Map<string, LaneLink>()
    for (const link of links.values()) {
      const moved = { ...link, from: resize(link.from), to: resize(link.to) }
      if (exists(moved.from) && exists(moved.to)) resized.set(linkKey(moved), moved)
    }
    links = resized
  }
  return { links, counts }
}

const distance = (a: RoadPick, b: RoadPick) => Math.hypot(...a.point.map((value, i) => value - b.point[i]))

export function createLaneLinkView(base: RoadScene | null, displayed: RoadScene | null, bundle: CompiledBundleReference | null,
  tested: DesignRevision | null, draft: DesignRevision | null) {
  const original = linkLayout(base, null)
  const showingTest = !!bundle && displayed?.version === bundle.sceneVersion
  const active = showingTest ? linkLayout(displayed, bundle) : original
  const draftLayout = roadLayout(draft), testedLayout = roadLayout(tested)
  const stale = new Set(showingTest ? [...new Set([...draftLayout.keys(), ...testedLayout.keys()])]
    .filter(road => JSON.stringify(draftLayout.get(road)) !== JSON.stringify(testedLayout.get(road))) : [])
  const layout = showingTest ? active : original
  const changes = projectLinks(base, draft, new Map())
  const applied = projectLinks(base, showingTest ? tested : null, new Map()).links
  const baseline = projectLinks(base, draft && { ...draft, edits: roadEdits(draft) }, original.links).links
  const authoredNames = new Map((draft?.edits ?? []).flatMap((edit, index) => edit.type === 'addRoad' ? [[edit.roadId, `New ramp ${index + 1}`] as const] : []))
  const discarded = new Set(draft?.edits.flatMap(edit => edit.type === 'deleteRoad' ? [edit.roadId] : []))

  function linked(link: Pick<LaneLink, 'from' | 'to'>) {
    const key = linkKey(link), change = changes.links.get(key)
    if (change) return change.action === 'add'
    return showingTest && !stale.has(link.from.roadId) && !stale.has(link.to.roadId) && !applied.has(key)
      ? active.links.has(key) : baseline.has(key)
  }

  function connectionError(start: RoadPick | null, pick: RoadPick | null, action: LaneLink['action']) {
    if (!pick || pick.target.kind !== 'endpoint' || pick.target.endpoint !== (start ? 'start' : 'end')) {
      return start ? 'Click a receiving lane marker where the lane begins beyond the merge.'
        : 'Click an incoming lane marker where the lane ends before the merge.'
    }
    if (!start) return null
    if (stale.has(pick.roadId) || stale.has(start.roadId)) return 'Retest to see the current lanes on this road.'
    if ([start, pick].some(lane => discarded.has(lane.roadId) || lane.laneIndex < 0 ||
        lane.laneIndex >= (showingTest ? lane.laneCount : changes.counts.get(lane.roadId) ?? lane.laneCount))) {
      return 'This lane was removed from the draft. Test the design to see its lanes.'
    }
    const incoming = start.laneId && layout.lanes.get(start.laneId)
    const outgoing = pick.laneId && layout.lanes.get(pick.laneId)
    const fromNodes = incoming && layout.endNodes.get(incoming.segmentId)
    const toNodes = outgoing && layout.startNodes.get(outgoing.segmentId)
    const sameJunction = fromNodes && toNodes ? [...fromNodes].some(node => toNodes.has(node))
      : layout.pairs.has(roadPair(start.roadId, pick.roadId)) || distance(start, pick) <= 30
    if (start.roadId === pick.roadId || !sameJunction) {
      return 'Choose a receiving lane at the same junction.'
    }
    if (action === 'add' && !start.allowedClasses.some(vehicle => pick.allowedClasses.includes(vehicle))) {
      return 'These lanes allow different vehicle classes.'
    }
    const exists = linked({ from: start, to: pick })
    if (action === 'add' && exists) return 'These lanes are already linked.'
    if (action === 'remove' && !exists) return 'There is no link between these lanes to remove.'
    return null
  }

  function incomingChoice(start: RoadPick | null, pick: RoadPick | null) {
    if (!pick?.laneId || (start && (pick.laneId === start.laneId ||
        (pick.target.kind === 'endpoint' && pick.target.endpoint === 'start')))) return undefined
    return layout.endsById.get(pick.laneId)
  }

  function lanesForTurn(fromLaneId: string, toLaneId: string) {
    const segmentId = layout.lanes.get(fromLaneId)?.segmentId
    if (!segmentId) return []
    return layout.ends.filter(lane => lane.laneId && layout.lanes.get(lane.laneId)?.segmentId === segmentId &&
      layout.outgoing.get(lane.laneId)?.some(to => to.laneId === toLaneId))
  }

  let lastMarkers: { start: RoadPick | null; action: LaneLink['action']; picks: RoadPick[] } | undefined
  const incomingRoads = new Set([...layout.pairs].map(pair => pair.split('>')[0]))
  function markers(start: RoadPick | null, action: LaneLink['action']) {
    if (lastMarkers?.start === start && lastMarkers.action === action) return lastMarkers.picks
    const candidates = start ? layout.starts : layout.ends
    const picks = candidates.filter(pick => !discarded.has(pick.roadId) && !stale.has(pick.roadId) && (start
      ? !connectionError(start, pick, action)
      : incomingRoads.has(pick.roadId)))
      .map(pick => showingTest ? pick : { ...pick, laneCount: changes.counts.get(pick.roadId) ?? pick.laneCount })
      .filter(pick => pick.laneIndex < pick.laneCount)
    lastMarkers = { start, action, picks }
    return picks
  }

  function endpoints(link: LaneLink, testedLayout = false) {
    const source = testedLayout ? active : layout
    const from = source.ends.filter(pick => laneKey(pick) === laneKey(link.from))
    const to = source.starts.filter(pick => laneKey(pick) === laneKey(link.to))
    let nearest: { from: RoadPick; to: RoadPick } | undefined
    for (const a of from) for (const b of to) {
      if (!nearest || distance(a, b) < distance(nearest.from, nearest.to)) nearest = { from: a, to: b }
    }
    return nearest
  }

  const rows = [...new Set([...changes.links.keys(), ...applied.keys()])].flatMap<LinkRow>(key => {
    const proposed = changes.links.get(key), previous = applied.get(key)
    const confirmed = !!previous && active.links.has(key) === (previous.action === 'add')
    if (proposed?.action === previous?.action && proposed) {
      return [{ key, link: proposed, status: confirmed ? 'active' : 'unavailable' }]
    }
    const restored: LaneLink | undefined = !proposed && previous && !stale.has(previous.from.roadId) && !stale.has(previous.to.roadId)
      && baseline.has(key) !== (previous.action === 'add')
      ? { ...previous, action: baseline.has(key) ? 'add' : 'remove' } : undefined
    return [
      ...(proposed || restored ? [{ key: `${key}:draft`, link: (proposed ?? restored)!, status: 'draft' as const }] : []),
      ...(previous ? [{ key: `${key}:tested`, link: previous, status: confirmed ? 'active' as const : 'unavailable' as const }] : []),
    ]
  })

  return { rows, endpoints, markers, connectionError, incomingChoice, lanesForTurn, lanes: layout.lanes,
    incoming: (laneId: string) => layout.endsById.get(laneId),
    receiving: (laneId: string) => layout.startsById.get(laneId),
    outgoing: (laneId?: string) => laneId ? layout.outgoing.get(laneId) ?? [] : [],
    connectionPath: (key: string) => layout.paths.get(key),
    name: (roadId: string) => active.names.get(roadId) ?? original.names.get(roadId) ?? authoredNames.get(roadId) ?? roadId,
    oldLayout: stale.size > 0,
    originalLayout: !showingTest && draftLayout.size > 0,
    draftCount: rows.filter(row => row.status === 'draft').length,
    appliedCount: [...applied].filter(([key, link]) => active.links.has(key) === (link.action === 'add')).length,
  }
}

type LinkViewArgs = Parameters<typeof createLaneLinkView>
let cached: { args: LinkViewArgs; view: ReturnType<typeof createLaneLinkView> } | undefined
export function laneLinkView(...args: LinkViewArgs) {
  if (cached && args.every((value, index) => value === cached?.args[index])) return cached.view
  const view = createLaneLinkView(...args)
  cached = { args, view }
  return view
}
