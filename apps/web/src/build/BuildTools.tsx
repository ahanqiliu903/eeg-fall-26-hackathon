import { useEffect, useMemo, useState } from 'react'
import { Construction, Redo2, Undo2, X } from 'lucide-react'
import type { DesignEdit, Point, VehicleClass } from '@interstate/contracts'
import { useShallow } from 'zustand/react/shallow'
import { useSimulationStore } from '../simulation'
import { useViewStore } from '../render/view'
import { setSpeed, useControl } from '../ui/control'
import { authoredRoads, type AuthoredRoad, type WideningSide } from './geometry'
import { useBuildStore } from './store'
import { LaneLinksPanel } from './LaneLinksPanel'
import { laneLinkView } from './laneLinks'
import './build.css'

function RoadProperties({ count, speed, classes }: { count: number; speed: number; classes: VehicleClass[] }) {
  const [lanes, setLanes] = useState(String(count))
  const [mph, setMph] = useState(String(Math.round(speed / .44704)))
  const [allowed, setAllowed] = useState(classes)
  const [side, setSide] = useState<WideningSide>('right')
  const properties = useBuildStore(s => s.setProperties)
  const speedMph = Number(mph)
  const laneCount = Number(lanes)
  const changedCount = laneCount !== count
  const changedSpeed = speedMph !== Math.round(speed / .44704)
  const changedClasses = allowed.length !== classes.length || allowed.some(vehicle => !classes.includes(vehicle))
  const valid = Number.isInteger(laneCount) && laneCount > 0 && laneCount <= 12 &&
    Number.isFinite(speedMph) && speedMph > 0 && speedMph <= 100 && allowed.length > 0
  return <form className="build-form" onSubmit={event => {
    event.preventDefault()
    if (!valid || !(changedCount || changedSpeed || changedClasses)) return
    properties({
      ...(changedCount && { laneCount, wideningSide: side }),
      ...(changedSpeed && { speedLimitMps: speedMph * .44704 }),
      ...(changedClasses && { allowedClasses: allowed }),
    })
  }}>
    <div className="build-fields">
      <label>Lanes <input type="number" min={1} max={12} value={lanes} onChange={e => setLanes(e.currentTarget.value)} /></label>
      <label>Speed (mph) <input type="number" min={1} max={100} value={mph} onChange={e => setMph(e.currentTarget.value)} /></label>
      <label>Widening <select value={side} onChange={e => setSide(e.currentTarget.value as WideningSide)}>
        <option value="right">Right</option><option value="left">Left</option><option value="center">Center</option>
      </select></label>
    </div>
    <fieldset className="build-classes"><legend>Allow</legend>
      {(['passenger', 'truck', 'bus'] as const).map(vehicle => <label key={vehicle}>
        <input type="checkbox" checked={allowed.includes(vehicle)} onChange={event => setAllowed(
          event.currentTarget.checked ? [...allowed, vehicle] : allowed.filter(item => item !== vehicle)
        )} />{vehicle === 'passenger' ? 'Cars' : vehicle === 'truck' ? 'Trucks' : 'Buses'}
      </label>)}
    </fieldset>
    <button type="submit" disabled={!valid || !(changedCount || changedSpeed || changedClasses)}>Apply road settings</button>
  </form>
}

function Reshape({ road }: { road: AuthoredRoad }) {
  const reshape = useBuildStore(s => s.reshape)
  const [pointIndex, setIndex] = useState(1)
  const [points, setPoints] = useState(road.controlPoints)
  const point = points[pointIndex]
  return <details className="build-shape">
    <summary>Reshape ramp</summary>
    <form className="build-form" onSubmit={event => { event.preventDefault(); reshape(points) }}>
      <label>Control point <select value={pointIndex} onChange={event => setIndex(Number(event.currentTarget.value))}>
        {points.slice(1, -1).map((_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
      </select></label>
      <div className="build-fields">{(['East (m)', 'North (m)', 'Elevation (m)'] as const).map((name, axis) =>
        <label key={name}>{name}
          <input type="number" step=".1" required value={point[axis]} onChange={event => {
            const value = event.currentTarget.valueAsNumber
            if (!Number.isFinite(value)) return
            setPoints(previous => previous.map((saved, i): Point => {
              if (i !== pointIndex) return saved
              const next: Point = [...saved]
              next[axis] = value
              return next
            }))
          }} />
        </label>
      )}</div>
      <button type="submit">Apply shape</button>
    </form>
  </details>
}

function BuildPanel() {
  const { draft, scene, shape, ownLane, start, tool, selected, notice, diagnostics, canUndo, canRedo, connectionAction } =
    useBuildStore(useShallow(s => ({
      draft: s.draft, scene: s.scene, shape: s.shape, ownLane: s.ownLane, start: s.start, tool: s.tool,
      selected: s.selected, notice: s.notice, diagnostics: s.diagnostics,
      canUndo: s.past.length > 0, canRedo: s.future.length > 0, connectionAction: s.connectionAction,
    })))
  const [confirming, confirm] = useState(false)
  const controls = useBuildStore.getState
  const road = scene?.roadSegments.find(road => road.id === selected?.roadId)
  const authored = useMemo(() => authoredRoads(draft?.edits ?? []), [draft])
  const ramp = authored.find(road => road.roadId === selected?.roadId)
  const lane = road && scene?.lanes.find(lane => lane.id === road.laneIds[0])
  const settings = draft?.edits.filter((edit): edit is Extract<DesignEdit, { type: 'setRoad' }> =>
    edit.type === 'setRoad' && edit.roadId === selected?.roadId).reverse() ?? []
  const count = ramp?.laneCount ?? settings.find(edit => edit.laneCount !== undefined)?.laneCount ?? road?.laneIds.length ?? 1
  const speed = ramp?.speedLimitMps ?? settings.find(edit => edit.speedLimitMps !== undefined)?.speedLimitMps ?? lane?.speedLimitMps ?? 20
  const classes: VehicleClass[] = ramp?.allowedClasses ?? settings.find(edit => edit.allowedClasses !== undefined)?.allowedClasses ?? lane?.allowedClasses ?? ['passenger']
  const selectedName = road?.name ?? (ramp ? 'Draft ramp' : null)
  useEffect(() => confirm(false), [selected?.roadId, draft?.revisionId, tool])

  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (e.target instanceof Element && e.target.closest('input, select, textarea, [contenteditable="true"]')) return
      if (e.key === 'Escape') {
        if (!controls().start && !confirming) return
        confirm(false)
        controls().activate(controls().tool)
      } else if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'z') {
        if (e.shiftKey) controls().redo(); else controls().undo()
      } else return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', keydown, true)
    return () => window.removeEventListener('keydown', keydown, true)
  }, [confirming])

  const hint = tool === 'ramp' ? start ? 'Point to a receiving lane to preview. Click to connect.' : 'Click the lane where the ramp should start.'
    : tool === 'connection' ? start ? `Click an outgoing marker to ${connectionAction} a link.` : 'Click an incoming lane to see where it leads.'
    : 'Click a road to edit its settings or remove it.'

  return <section className="sign build-panel" aria-label="Build roads">
    <div className="panel-head">
      <h2>Build roads</h2>
      <button type="button" className="icon" aria-label="Undo build edit" disabled={!canUndo} onClick={() => controls().undo()}><Undo2 size={18} /></button>
      <button type="button" className="icon" aria-label="Redo build edit" disabled={!canRedo} onClick={() => controls().redo()}><Redo2 size={18} /></button>
      <button type="button" className="icon" aria-label="Close build tools" onClick={() => controls().leave()}><X size={18} /></button>
    </div>
    <div className="build-modes" role="group" aria-label="Road tool">
      <button type="button" aria-pressed={tool === 'ramp'} onClick={() => controls().activate('ramp')}>Draw ramp</button>
      <button type="button" aria-pressed={tool === 'select'} onClick={() => controls().activate('select')}>Select road</button>
      <button type="button" aria-pressed={tool === 'connection'} onClick={() => controls().activate('connection')}>Lane links</button>
    </div>
    {tool === 'ramp' && <div className="build-fields">
      <label>Shape <select value={shape} onChange={e => controls().setShape(e.currentTarget.value === 'straight' ? 'straight' : 'curved')}>
        <option value="curved">Curved</option><option value="straight">Straight</option>
      </select></label>
      <label className="build-check"><input type="checkbox" checked={ownLane} onChange={e => controls().setOwnLane(e.currentTarget.checked)} /> Own merge lane</label>
    </div>}
    {tool === 'connection' && <label>Lane connection <select value={connectionAction}
      onChange={e => controls().setConnectionAction(e.currentTarget.value === 'remove' ? 'remove' : 'add')}>
      <option value="add">Add</option><option value="remove">Remove</option>
    </select></label>}
    {tool === 'connection' ? <>
      <p className="build-hint">{hint}</p>
      {notice && <p className="build-hint" role="status">{notice}</p>}
      {start && <button type="button" onClick={() => controls().activate(tool)}>Clear incoming lane</button>}
      <LaneLinksPanel />
    </> : <>
      <p className="build-hint" role="status">{notice ?? hint}</p>
      {notice && start && <button type="button" onClick={() => controls().activate(tool)}>Cancel placement</button>}
    </>}
    {tool === 'select' && selectedName && <div className="build-selected">
      <h3>{selectedName}</h3>
      <RoadProperties key={`${selected?.roadId}-${draft?.revisionId}`} count={count} speed={speed} classes={classes} />
      {ramp && ramp.controlPoints.length > 2 && <Reshape key={`${ramp.roadId}-${draft?.revisionId}`} road={ramp} />}
      {confirming ? <div className="build-modes">
        <button type="button" onClick={() => { controls().deleteSelected(); confirm(false) }}>Confirm removal</button>
        <button type="button" onClick={() => confirm(false)}>Keep road</button>
      </div> : <button type="button" onClick={() => confirm(true)}>Remove road</button>}
    </div>}
    {diagnostics.length > 0 && <ul className="build-diagnostics" aria-label="Build diagnostics">
      {diagnostics.map(({ message, roadId }, i) => <li key={i}>{roadId && <b>{roadId} </b>}{message}</li>)}
    </ul>}
  </section>
}

export function BuildTools() {
  const scene = useSimulationStore(s => s.scene)
  const sceneId = useSimulationStore(s => s.session?.sceneId)
  const connected = useSimulationStore(s => s.status === 'connected')
  const compare = useControl(s => s.compare)
  const active = useBuildStore(s => s.active)
  const { original, accepted, testedDraft } = useBuildStore(useShallow(s => ({
    original: s.scene, accepted: s.accepted, testedDraft: s.testedDraft,
  })))
  useEffect(() => () => useBuildStore.getState().leave(), [])
  useEffect(() => {
    if (compare !== 'off' || (sceneId && sceneId !== 'turnpike14')) useBuildStore.getState().leave()
  }, [compare, sceneId])
  if (sceneId !== 'turnpike14' || !scene) return null
  if (active && compare === 'off') return <BuildPanel />
  const applied = laneLinkView(original, scene, accepted, testedDraft, testedDraft).appliedCount
  if (applied) return <div className="sign link-applied" role="status">
    {applied} lane {applied === 1 ? 'link change' : 'link changes'} applied
  </div>
  if (compare !== 'off') return null
  return <div className="sign build-launch">
    <button type="button" disabled={!connected} onClick={() => {
      if (!useBuildStore.getState().begin(sceneId, scene)) return
      useViewStore.getState().setTracking(false)
      if (useSimulationStore.getState().snapshot?.speedTarget !== 0) void setSpeed(0)
    }}><Construction size={17} />Build roads</button>
  </div>
}
