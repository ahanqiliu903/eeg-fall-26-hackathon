import { useEffect } from 'react'
import InterstateScene from '../scene/InterstateScene'
import { useSimulationStore } from '../simulation'
import { frameAt, trimTwin, useTwinStore, type Aligned } from './compare/twin'
import { startCompare, useControl } from './control'
import { activeEvents, duration, formatDate, formatTime } from './format'

export function CompareConfirm() {
  const { compare, request } = useControl()
  const connected = useSimulationStore(s => s.status === 'connected')
  if (compare !== 'confirm' || !request) return null
  return <section className="sign compare-confirm" aria-labelledby="compare-title">
    <h2 id="compare-title">Parallel Universes</h2>
    <p>Runs two copies side by side with the same vehicles. Incidents you trigger affect only the right one.</p>
    <p>Both restart from {formatDate(request.startTimeISO)}, {formatTime(request.startTimeISO)}, seed {request.seed}. Your current run ends.</p>
    <div className="panel-actions">
      <button type="button" className="primary" disabled={!connected} onClick={() => void startCompare()}>Restart both</button>
      <button type="button" onClick={() => useControl.setState({ compare: 'off' })}>Keep this run</button>
    </div>
  </section>
}

// At 120× with 5 frames a second, neighbouring frames are 24 simulated seconds apart.
const FRAME_SLACK_SEC = 24

/** Plain statement of how well the two clocks line up. */
export function clockNote(status: string, aligned: Aligned, waiting: boolean): string {
  if (status === 'offline') return 'Baseline disconnected'
  if (status === 'stale') return 'Baseline reconnecting'
  if (!aligned.snapshot) return 'Waiting for baseline clock'
  if (waiting) return 'Ready. Press play to release both.'
  return aligned.gapSec ? `${duration(aligned.gapSec)} behind the other clock` : 'Clocks matched'
}

export function Baseline() {
  const scene = useSimulationStore(s => s.scene)
  const main = useSimulationStore(s => s.snapshot)
  const laneId = useSimulationStore(s => s.selectedLaneId)
  const selectLane = useSimulationStore(s => s.selectLane)
  const xray = useSimulationStore(s => s.xray)
  const frames = useTwinStore(s => s.frames)
  const status = useTwinStore(s => s.status)
  const simSec = main?.simSec ?? 0
  useEffect(() => { if (main) trimTwin(simSec) }, [main, simSec])
  if (!scene) return null
  const aligned = frameAt(frames, simSec)
  return <div className="viewport baseline">
    <InterstateScene twin scene={scene} snapshot={aligned.snapshot} previous={aligned.previous}
      selectedLaneId={laneId} selectedVehicleId={null} xray={xray} onLaneClick={selectLane} onVehicleClick={() => {}} />
    <div className="sign plaque"><strong>Baseline</strong><span>No changes</span>
      <small data-warn={status !== 'connected' || aligned.gapSec > FRAME_SLACK_SEC || undefined}>{clockNote(status, aligned, main?.speedTarget === 0 && simSec <= 1)}</small></div>
  </div>
}

export function ChangedPlaque() {
  const n = useSimulationStore(s => activeEvents(s.snapshot).length)
  return <div className="sign plaque"><strong>Changed</strong><span>{n ? `${n} active ${n === 1 ? 'incident' : 'incidents'}` : 'No incidents yet'}</span></div>
}
