import { useEffect, useState } from 'react'
import { ChartNoAxesColumn, Columns2, House, Layers, Pause } from 'lucide-react'
import { useSimulationStore } from '../simulation'
import { useViewStore } from '../render/view'
import { dropMouseFocus, exitSession, setSpeed, toggleCompare, useControl, type Speed } from './control'
import { formatDate, formatTime, roadIndex } from './format'
import { scenarioOf } from './scenarios'

const SPEEDS: { value: Speed; label: string; meaning: string }[] = [
  { value: 1, label: '1×', meaning: 'Real time' },
  { value: 60, label: '60×', meaning: '1 simulated hour per real minute' },
  { value: 120, label: '120×', meaning: '2 simulated hours per real minute' },
]

function SpeedSlider({ confirmed, connected }: { confirmed: number | undefined; connected: boolean }) {
  const [draft, setDraft] = useState<number | null>(null)
  const pending = useControl(s => s.pendingSpeed)
  const resume = useControl(s => s.resumeSpeed)
  // Coalesce slider updates so dragging stays below the server command limit.
  useEffect(() => {
    if (draft === null) return
    const timer = setTimeout(() => { void setSpeed(draft); setDraft(null) }, 180)
    return () => clearTimeout(timer)
  }, [draft])
  const value = draft ?? (pending || confirmed || resume)
  return <label className="speed-slider">
    <span>1×</span><input type="range" aria-label="Simulation speed" aria-valuetext={value + ' times real time'}
      min={1} max={120} step={1} value={Math.max(1, value)} disabled={!connected}
      onPointerUp={e => dropMouseFocus(e.currentTarget)} onChange={e => setDraft(Number(e.target.value))} /><output>{value || resume}×</output>
  </label>
}

function RoadFinder() {
  const scene = useSimulationStore(s => s.scene)
  const selectLane = useSimulationStore(s => s.selectLane)
  const go = useViewStore(s => s.go)
  const [cache, setCache] = useState<{ scene: typeof scene; roads: ReturnType<typeof roadIndex> }>({ scene: null, roads: [] })
  if (scene && cache.scene !== scene) setCache({ scene, roads: roadIndex(scene) })
  return <select className="finder" aria-label="Go to road" value="" disabled={!scene} onChange={e => {
    selectLane(e.target.value)
    go({ kind: 'lane', laneId: e.target.value })
    dropMouseFocus(e.target)
  }}>
    <option value="" disabled>Go to road</option>
    {cache.roads.map(r => <option key={r.name} value={r.laneId}>{r.name}</option>)}
  </select>
}

export function TopBar() {
  const simTime = useSimulationStore(s => s.snapshot?.simTimeISO)
  const confirmed = useSimulationStore(s => s.snapshot?.speedTarget)
  const connected = useSimulationStore(s => s.status === 'connected')
  const xray = useSimulationStore(s => s.xray)
  const setXray = useSimulationStore(s => s.setXray)
  const sceneId = useSimulationStore(s => s.session?.sceneId)
  const name = useSimulationStore(s => s.scenes.find(x => x.id === s.session?.sceneId)?.name)
  const road = sceneId ? scenarioOf(sceneId, name) : null
  const { pendingSpeed, compare, metricsOpen } = useControl()
  const meaning = confirmed === 0 ? 'Paused' : SPEEDS.find(s => s.value === confirmed)?.meaning ?? (confirmed ? confirmed + ' simulated seconds per real second' : 'Waiting for clock')
  const speedClass = (value: Speed) => pendingSpeed === value && confirmed !== value ? 'pending' : undefined

  return <header className="topbar">
    <div className="sign place">
      <button type="button" className="icon" aria-label="Exit to road select" title="Home: choose another map" onClick={exitSession}><House aria-hidden="true" /></button>
      {road?.topMarker}
      <div className="place-name"><strong>{road?.short.title ?? 'Loading'}</strong>{road?.short.detail && <span>{road.short.detail}</span>}</div>
      <RoadFinder />
    </div>

    <div className="sign clock">
      <time dateTime={simTime}>
        <span className="clock-date">{simTime ? formatDate(simTime) : 'Simulated date'}</span>
        <strong>{simTime ? formatTime(simTime) : '--:--'}</strong>
      </time>
      <div className="speed">
        <div className="segmented" role="group" aria-label="Simulation speed">
          <button type="button" aria-label="Pause" title="Pause or resume (Space)" aria-pressed={confirmed === 0} disabled={!connected}
            className={speedClass(0)} onClick={() => void setSpeed(0)}><Pause aria-hidden="true" /></button>
          {SPEEDS.map(s => <button key={s.value} type="button" title={`${s.meaning} (+ and − change speed)`} aria-label={`${s.label}, ${s.meaning}`}
            aria-pressed={confirmed === s.value} disabled={!connected} className={speedClass(s.value)}
            onClick={() => void setSpeed(s.value)}>{s.label}</button>)}
        </div>
        <SpeedSlider confirmed={confirmed} connected={connected} />
        <span className="speed-meaning">{meaning}</span>
      </div>
    </div>

    <div className="sign tools" role="group" aria-label="View">
      <button type="button" aria-pressed={xray} title="Color lanes by speed (X)" onClick={() => setXray(!xray)}><Layers aria-hidden="true" /><span>X-Ray</span></button>
      <button type="button" aria-pressed={compare === 'on'} aria-expanded={compare === 'confirm'} disabled={!connected && compare !== 'on'}
        title="Parallel Universes (C)" onClick={toggleCompare}><Columns2 aria-hidden="true" /><span>Compare</span></button>
      <button type="button" aria-pressed={metricsOpen} title="Traffic metrics" onClick={() => useControl.setState({ metricsOpen: !metricsOpen })}>
        <ChartNoAxesColumn aria-hidden="true" /><span>Metrics</span></button>
    </div>
  </header>
}
