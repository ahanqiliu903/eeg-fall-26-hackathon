import { useEffect } from 'react'
import InterstateScene from '../scene/InterstateScene'
import { useBuildStore } from '../build'
import { useSimulationStore } from '../simulation'
import { frameAt, trimTwin, useTwinStore, type Aligned } from './compare/twin'
import { startCompare, useControl } from './control'
import { clockOf, STREETS, useEvening } from './fifth/streets'
import { activeEvents, duration, formatDate, formatTime } from './format'

export function CompareConfirm() {
  const { compare, request } = useControl()
  const connected = useSimulationStore(s => s.status === 'connected')
  const evening = useEvening()
  if (compare !== 'confirm' || !request) return null
  return <section className="sign compare-confirm" aria-labelledby="compare-title">
    <h2 id="compare-title">Parallel Universes</h2>
    {evening ? <>
      <p>The same travelers on two streets: today’s on the left, the city’s proposal, as we modeled it, on the right.</p>
      <p>An incident you place happens on both streets, so the test stays fair. On the other roads it changes only the right side.</p>
      <p>Both start again at {formatTime(clockOf(evening, evening.openSec))}, seed {request.seed}. Your current run ends.</p>
    </> : <>
      <p>Runs two copies side by side with the same vehicles. Incidents you trigger affect only the right one.</p>
      <p>Both restart from {formatDate(request.startTimeISO)}, {formatTime(request.startTimeISO)}, seed {request.seed}. Your current run ends.</p>
    </>}
    <div className="panel-actions">
      <button type="button" className="primary" disabled={!connected} onClick={() => void startCompare()}>{evening ? 'Start both streets' : 'Restart both'}</button>
      <button type="button" onClick={() => useControl.setState({ compare: 'off' })}>Keep this run</button>
    </div>
  </section>
}

// At 120× with 5 frames a second, neighbouring frames are 24 simulated seconds apart.
const FRAME_SLACK_SEC = 24

/** Plain statement of how well the two clocks line up. */
export function clockNote(status: string, aligned: Aligned, waiting: boolean, warming = false): string {
  if (status === 'offline') return 'Baseline disconnected'
  if (status === 'stale') return 'Baseline reconnecting'
  if (status === 'frozen') return 'Stopped. Previous test.'
  if (warming) return 'Warming up'
  if (!aligned.snapshot) return 'Waiting for baseline clock'
  if (waiting) return 'Ready. Press play to release both.'
  return aligned.gapSec ? `${duration(aligned.gapSec)} behind the other clock` : 'Clocks matched'
}

/** Lane clicks on roads that differ from the main view's belong to this side only. */
export function selectReferenceLane(id: string) {
  useSimulationStore.getState().selectLane(null)
  useTwinStore.getState().selectLane(id)
}

export function Baseline() {
  const mainScene = useSimulationStore(s => s.scene)
  const mapId = useSimulationStore(s => s.mapId)
  const reference = useTwinStore(s => s.referenceScene)
  const scene = reference ?? mainScene, separate = scene !== mainScene
  const main = useSimulationStore(s => s.snapshot)
  const mainLaneId = useSimulationStore(s => s.selectedLaneId)
  const mainPick = useSimulationStore(s => s.selectedLaneId ?? s.selectedVehicleId)
  const ownLaneId = useTwinStore(s => s.selectedLaneId)
  const selectLane = useSimulationStore(s => s.selectLane)
  const xray = useSimulationStore(s => s.xray)
  const frames = useTwinStore(s => s.frames)
  const status = useTwinStore(s => s.status)
  const base = useBuildStore(s => s.scene?.version), previous = !!base && !!reference && reference.version !== base && separate
  const evening = useEvening(), warming = useControl(s => s.warming !== null)
  const simSec = main?.simSec ?? 0
  useEffect(() => { if (main) trimTwin(simSec) }, [main, simSec])
  useEffect(() => { if (mainPick) useTwinStore.getState().selectLane(null) }, [mainPick])
  if (!scene) return null
  const aligned = frameAt(frames, simSec)
  return <div className="viewport baseline">
    <InterstateScene twin scene={scene} snapshot={aligned.snapshot} previous={aligned.previous}
      selectedLaneId={separate ? ownLaneId : mainLaneId} selectedVehicleId={null} xray={xray} mapId={mapId}
      onLaneClick={separate ? selectReferenceLane : selectLane} onVehicleClick={() => {}} />
    <div className="sign plaque"><strong>{evening ? STREETS.existing.name : previous ? 'Previous tested' : 'Original'}</strong>
      <span>{evening ? STREETS.existing.detail : separate ? 'Same drivers, its own roads' : 'No changes'}</span>
      <small data-warn={status !== 'connected' || (!warming && aligned.gapSec > FRAME_SLACK_SEC) || undefined}>{clockNote(status, aligned, main?.speedTarget === 0 && simSec <= 1, warming)}</small></div>
  </div>
}

export function ChangedPlaque() {
  const n = useSimulationStore(s => activeEvents(s.snapshot).length)
  const rebuilt = useSimulationStore(s => !!s.scene && s.session?.referenceSceneVersion !== undefined && s.session.referenceSceneVersion !== s.scene.version)
  const evening = useEvening()
  if (evening) return <div className="sign plaque"><strong>{STREETS.proposal.name}</strong><span>{STREETS.proposal.detail}</span>
    <small>{n ? `${n} ${n === 1 ? 'incident' : 'incidents'}, on both streets` : 'Same travelers'}</small></div>
  return <div className="sign plaque"><strong>{rebuilt ? 'Current tested' : 'Changed'}</strong><span>{n ? `${n} active ${n === 1 ? 'incident' : 'incidents'}` : rebuilt ? 'Your design' : 'No incidents yet'}</span></div>
}
