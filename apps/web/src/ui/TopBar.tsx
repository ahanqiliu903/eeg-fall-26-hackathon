import { useEffect, useState } from 'react'
import { ChartNoAxesColumn, ClipboardCheck, Columns2, House, Layers, Pause } from 'lucide-react'
import { useSimulationStore } from '../simulation'
import { useViewStore } from '../render/view'
import { dropMouseFocus, exitSession, setSpeed, toggleCompare, useControl, type Speed } from './control'
import { formatDate, formatTime, roadIndex } from './format'
import { useReports } from './results/reports'
import { compareDesign, useRetest } from './results/retest'
import { scenarioOf } from './scenarios'
import { keyHint, useControls } from '../render/controls'
import { TrafficDataButton } from './traffic/TrafficData'

const SPEEDS: { value: Speed; label: string; meaning: string }[] = [
  { value: 1, label: '1×', meaning: 'Real time' },
  { value: 60, label: '60×', meaning: '1 simulated hour per real minute' },
  { value: 120, label: '120×', meaning: '2 simulated hours per real minute' },
]

function SpeedSlider({ connected }: { connected: boolean }) {
  const [draft, setDraft] = useState<number | null>(null)
  const resume = useControl(s => s.resumeSpeed)
  // Coalesce slider updates so dragging stays below the server command limit.
  useEffect(() => {
    if (draft === null) return
    const timer = setTimeout(() => { void setSpeed(draft); setDraft(null) }, 180)
    return () => clearTimeout(timer)
  }, [draft])
  // The last speed asked for. Frames sent just before a change still carry the old one and would pull the thumb back.
  const value = draft ?? resume
  return <label className="speed-slider">
    <span>1×</span><input type="range" aria-label="Simulation speed" aria-valuetext={value + ' times real time'}
      min={1} max={120} step={1} value={Math.max(1, value)} disabled={!connected}
      onPointerUp={e => dropMouseFocus(e.currentTarget)} onChange={e => setDraft(Number(e.target.value))} /><output>{value}×</output>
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
  useControls(s => s.bindings) // the tooltips name the current keys
  const { pendingSpeed, compare, metricsOpen, resultsOpen, warming } = useControl()
  const ready = connected && !warming
  const tested = useRetest(s => !!s.tested && s.stage === 'idle')
  const measured = useReports(s => !!(s.main ?? s.previous))
  const meaning = warming ? 'Warming up' : confirmed === 0 ? 'Paused' : SPEEDS.find(s => s.value === confirmed)?.meaning ?? (confirmed ? confirmed + ' simulated seconds per real second' : 'Waiting for clock')
  const speedClass = (value: Speed) => pendingSpeed === value && confirmed !== value ? 'pending' : undefined

  return <header className="topbar">
    <div className="sign place">
      <button type="button" className="icon" aria-label="Exit to road select" title="Home: choose another map" onClick={exitSession}><House aria-hidden="true" /></button>
      {road?.topMarker}
      <div className="place-name"><strong>{road?.short.title ?? 'Loading'}</strong>{road?.short.detail && <span>{road.short.detail}</span>}</div>
      <RoadFinder />
    </div>

    <div className="sign clock">
      <div className="clock-reading"><time dateTime={simTime}>
        <span className="clock-date">{simTime ? formatDate(simTime) : 'Simulated date'}</span>
        <strong>{simTime ? formatTime(simTime) : '--:--'}</strong>
      </time><TrafficDataButton /></div>
      <div className="speed">
        <div className="segmented" role="group" aria-label="Simulation speed">
          <button type="button" aria-label="Pause" title={`Pause or resume ${keyHint('pause')}`} aria-pressed={confirmed === 0} disabled={!ready}
            className={speedClass(0)} onClick={() => void setSpeed(0)}><Pause aria-hidden="true" /></button>
          {SPEEDS.map(s => <button key={s.value} type="button" title={`${s.meaning}. Faster ${keyHint('speedUp')}, slower ${keyHint('speedDown')}`} aria-label={`${s.label}, ${s.meaning}`}
            aria-pressed={confirmed === s.value} disabled={!ready} className={speedClass(s.value)}
            onClick={() => void setSpeed(s.value)}>{s.label}</button>)}
        </div>
        <SpeedSlider connected={ready} />
        <span className="speed-meaning">{meaning}</span>
      </div>
    </div>

    <div className="sign tools" role="group" aria-label="View">
      <button type="button" aria-pressed={xray} title={`Color lanes by speed ${keyHint('xray')}`} onClick={() => setXray(!xray)}><Layers aria-hidden="true" /><span>X-Ray</span></button>
      <button type="button" aria-pressed={compare === 'on'} aria-expanded={compare === 'confirm'} disabled={!ready && compare !== 'on'}
        title={`Parallel Universes ${keyHint('compare')}`} onClick={() => compare === 'off' && tested ? void compareDesign('original') : toggleCompare()}><Columns2 aria-hidden="true" /><span>Compare</span></button>
      <button type="button" aria-pressed={metricsOpen} title="Traffic metrics" onClick={() => useControl.setState({ metricsOpen: !metricsOpen, resultsOpen: false })}>
        <ChartNoAxesColumn aria-hidden="true" /><span>Metrics</span></button>
      {measured && <button type="button" aria-pressed={resultsOpen} title="Test results" onClick={() => useControl.setState({ resultsOpen: !resultsOpen, metricsOpen: false })}>
        <ClipboardCheck aria-hidden="true" /><span>Results</span></button>}
    </div>
  </header>
}
