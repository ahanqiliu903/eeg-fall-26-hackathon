import { useEffect, useState } from 'react'
import { Check, Circle, Columns2, Construction, LocateFixed, PencilRuler, RefreshCw, RotateCw, TriangleAlert, Zap } from 'lucide-react'
import type { Stage } from './retest'

// The one obvious next step: Build, then Test, then Compare, then Edit again.
export type Mode = 'observe' | 'build' | 'draft' | 'tested' | 'compare' | 'watch'
export interface ActionBarProps {
  mode: Mode
  stage: Stage
  design: 'Original roads' | 'Draft, not tested' | 'Tested design' | 'Original and tested design'
  playing: boolean
  connected: boolean
  /** A design was tested before, so the next test is a retest. */
  again: boolean
  building: boolean
  /** Clock time the run in progress stops at. */
  stop: string | null
  share: number
  /** One sentence of context. */
  hint: string
  error: string | null
  /** Where the current jam is, or that one can be skipped to. */
  jam: 'show' | 'find' | null
  canComparePrevious: boolean
  eventsOpen: boolean
  onBuild(): void
  onTest(): void
  onCompare(against: 'original' | 'previous'): void
  onJam(): void
  onEvents(): void
  onCancel(): void
}

function Progress({ stage, stop, share, onCancel }: Pick<ActionBarProps, 'stage' | 'stop' | 'share' | 'onCancel'>) {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => { const timer = setInterval(() => setSeconds(s => s + 1), 1000); return () => clearInterval(timer) }, [])
  // The engine checks and compiles a design in one request, so these are one step.
  const steps: [Stage, string][] = stage === 'seeking' ? [['seeking', 'Looking for the first jam']]
    : [['building', 'Checking and compiling roads'], ['starting', 'Starting traffic'], ...stop ? [['running', `Running to ${stop}`] as [Stage, string]] : []]
  const at = steps.findIndex(([key]) => key === stage)
  return <div className="progress">
    <ol role="status">{steps.map(([key, label], i) => {
      const Icon = i < at ? Check : i === at ? RefreshCw : Circle
      return <li key={key} data-step={i < at ? 'done' : i === at ? 'now' : 'next'}><Icon aria-hidden="true" className={i === at ? 'spin' : undefined} />{label}</li>
    })}</ol>
    <progress max={1} value={stage === 'running' ? share : stage === 'seeking' ? undefined : 0} aria-label="Progress" />
    <span className="panel-sub">{seconds} s</span>
    <button type="button" onClick={onCancel}>Cancel</button>
  </div>
}

export function ActionBar(p: ActionBarProps) {
  const busy = p.stage !== 'idle'
  const cta = p.mode === 'compare' || p.mode === 'observe' ? { run: p.onBuild, icon: p.mode === 'compare' && p.again ? PencilRuler : Construction, label: p.mode === 'compare' && p.again ? 'Edit this design' : 'Build roads' }
    : p.mode === 'tested' ? { run: () => p.onCompare('original'), icon: Columns2, label: 'Compare with original' }
    : p.mode === 'watch' ? null : { run: p.onTest, icon: RotateCw, label: p.again ? 'Retest design' : 'Test design' }
  return <section className="sign action-bar" aria-label="Next step" data-mode={p.mode}>
    <p className="design-state"><b>{p.design}</b><span>{busy ? p.stage === 'seeking' ? 'Skipping ahead' : 'Testing' : p.playing ? 'Playing' : 'Paused'}</span></p>
    {busy ? <Progress key={p.stage === 'seeking' ? 'seek' : 'test'} stage={p.stage} stop={p.stop} share={p.share} onCancel={p.onCancel} /> : <>
      <p className={p.error ? 'action-hint action-error' : 'action-hint'} role="status">{p.error && <TriangleAlert aria-hidden="true" />}<span>{p.error ?? p.hint}</span></p>
      <div className="action-row">
        <button type="button" className="quiet" aria-pressed={p.eventsOpen} onClick={p.onEvents}><Zap aria-hidden="true" />Events</button>
        {cta && <button type="button" className="cta" disabled={!p.connected || p.mode === 'build'} onClick={cta.run}><cta.icon aria-hidden="true" />{cta.label}</button>}
        {!p.building && (p.mode === 'tested' || p.mode === 'draft') ? <button type="button" className="quiet" disabled={!p.connected} onClick={p.onBuild}><PencilRuler aria-hidden="true" />Edit</button>
          : p.mode === 'compare' && p.canComparePrevious ? <button type="button" className="quiet" disabled={!p.connected} onClick={() => p.onCompare('previous')}>Compare with previous</button>
          : p.jam && !p.building && <button type="button" className="quiet" disabled={!p.connected} onClick={p.onJam}><LocateFixed aria-hidden="true" />{p.jam === 'show' ? 'Show the jam' : 'Skip to first jam'}</button>}
      </div></>}
  </section>
}
