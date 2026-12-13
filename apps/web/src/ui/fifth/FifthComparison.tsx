import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Bike, BusFront, CarFront, Footprints, Pause, Play } from 'lucide-react'
import { count, formatPreciseTime, formatTime } from '../format'
import { FifthMap, MAP_COLORS } from './map'
import { findFrame, loadFifthPair, type FifthOutcome, type FifthPair, type LayoutId } from './replay'

const MODES = [
  { id: 'pedestrian', label: 'Walk', Icon: Footprints },
  { id: 'bike', label: 'Bike', Icon: Bike },
  { id: 'bus', label: 'Bus', Icon: BusFront },
  { id: 'car', label: 'Car', Icon: CarFront },
] as const
const LABELS = { existing: 'Existing street', proposal: 'City proposal · modeled design' } as const
const PLAYBACK_RATE = 10

function at(originTime: string, elapsedSec: number) {
  return new Date(Date.parse(originTime) + elapsedSec * 1000).toISOString()
}

const formatMetric = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })
function Outcome({ metric, layout, window, stepSec }: {
  metric: FifthOutcome; layout: LayoutId; window: string; stepSec: number
}) {
  const value = metric.values[layout]
  const other = metric.values[layout === 'existing' ? 'proposal' : 'existing']
  const delta = metric.difference
  const hasValue = value !== null
  return <div className="fifth-outcome">
    <h3>{metric.label}</h3>
    <p className="fifth-outcome-value">{hasValue ? `${formatMetric.format(value)} ${metric.unit}` : 'No result'}</p>
    {other !== null && <p className="fifth-other-value">
      {layout === 'existing' ? 'Proposal' : 'Existing'} {formatMetric.format(other)} {metric.unit}
    </p>}
    <p className="fifth-difference">{delta === null ? 'Comparison unavailable'
      : delta === 0 ? `Little or no change · 0 ${metric.unit} difference`
      : Math.abs(delta) <= stepSec ? 'Little or no change'
      : `Proposal ${formatMetric.format(Math.abs(delta))} ${metric.unit} ${delta < 0 ? 'less' : 'more'}`}
    </p>
    <p className="fifth-window">{count(metric.sampleSize)} matched {metric.cohort} · {window}</p>
    <p className="fifth-assumption">{metric.assumption}</p>
  </div>
}

function Playback({ pair, onBack }: { pair: FifthPair; onBack(): void }) {
  const [layout, setLayout] = useState<LayoutId>('existing')
  const [clock, setClock] = useState(pair.openSec)
  const [playing, setPlaying] = useState(false)
  const playbackStart = useRef(pair.openSec)
  const { startSec, endSec, timeOriginISO } = pair

  useEffect(() => {
    if (!playing) return
    const started = performance.now()
    let frame = 0
    function tick(now: number) {
      const current = Math.min(endSec, startAt + (now - started) * PLAYBACK_RATE / 1000)
      setClock(current)
      if (current < endSec) frame = requestAnimationFrame(tick)
      else setPlaying(false)
    }
    const startAt = playbackStart.current
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, endSec])

  const recording = pair.layouts[layout]
  const frame = findFrame(recording, clock)
  const clockISO = at(timeOriginISO, clock)
  const visible = MODES.map(mode => ({ ...mode, count: frame.actors.filter(actor => actor.mode === mode.id).length }))

  function toggle() {
    playbackStart.current = clock >= endSec ? startSec : clock
    if (clock >= endSec) setClock(playbackStart.current)
    setPlaying(!playing)
  }

  return <main className="fifth-page">
    <header className="fifth-header">
      <button className="fifth-back" type="button" onClick={onBack}><ArrowLeft aria-hidden="true" /> Roads</button>
      <div className="fifth-heading">
        <p>Fifth Avenue · 49th-51st</p>
        <h1>Compare this place</h1>
      </div>
      <div className="sign fifth-layouts">
        <div className="segmented" role="group" aria-label="Street layout">
          {(['existing', 'proposal'] as const).map(key => <button key={key} type="button" aria-pressed={layout === key}
            onClick={() => setLayout(key)}>{LABELS[key]}</button>)}
        </div>
        <p>{pair.illustrativeDemand ? 'Illustrative traffic' : 'Same estimated weekday demand in both layouts'}</p>
      </div>
    </header>
    <div className="fifth-grid">
      <section className="fifth-stage" aria-label="Street view at Fifth Avenue and 50th Street"
        data-camera={JSON.stringify(pair.camera)} data-frame-sec={frame.timeSec}
        data-layout={layout}>
        <FifthMap geometry={recording.geometry} camera={pair.camera} actors={frame.actors} signals={frame.signals} />
        <div className="fifth-place">
          <strong>{pair.place}</strong>
          <span>{LABELS[layout]}</span>
        </div>
        <div className="fifth-legend" aria-label="Visible travelers">
          {visible.map(({ id, label, Icon, count }) => <span key={id} data-mode={id}>
            <Icon aria-hidden="true" color={MAP_COLORS[id]} /> {label} <b>{count}</b>
          </span>)}
          <details className="fifth-signals">
            <summary>Signals</summary>
            <ul>{frame.signals.map(s => <li key={s.id}>{s.id} · {s.color}</li>)}</ul>
          </details>
        </div>
      </section>
      <aside className="fifth-results" aria-label="49th-51st results">
        <div className="fifth-results-head">
          <h2>What changed</h2>
          <p>49th-51st · {pair.fixture ? 'Illustrative sample' : 'Illustrative simulated results'}</p>
        </div>
        <div className="fifth-street-change">
          <h3>Clear sidewalk per side</h3>
          <p><strong>{formatMetric.format(recording.widthFt)} ft</strong><span>
            {layout === 'existing' ? 'Proposal' : 'Existing'} {formatMetric.format(pair.layouts[layout === 'existing' ? 'proposal' : 'existing'].widthFt)} ft
          </span></p>
          <p>Proposal adds a southbound protected bike lane.</p>
        </div>
        {pair.outcomes.map(metric => <Outcome key={metric.label} metric={metric} layout={layout} stepSec={pair.stepSec}
          window={metric.windowSec
            ? `${formatTime(at(timeOriginISO, metric.windowSec[0]))} to ${formatTime(at(timeOriginISO, metric.windowSec[1]))} ET`
            : 'Window unavailable'} />)}
      </aside>
    </div>
    <footer className="fifth-foot">
      <button type="button" className="fifth-play" onClick={toggle}>
        {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
        {playing ? 'Pause' : 'Play'} replay
      </button>
      <time dateTime={clockISO} aria-label="Replay clock">{formatPreciseTime(clockISO)} ET</time>
      <input type="range" aria-label="Replay time" aria-valuetext={formatPreciseTime(clockISO)}
        min={startSec} max={endSec} value={Math.floor(clock)} step={1}
        onChange={event => { setPlaying(false); setClock(Number(event.target.value)) }} />
      <details className="fifth-method">
        <summary>How this was modeled</summary>
        <div>
          <p>49th-51st · {pair.fixture ? 'Illustrative traffic fixture' : 'One paired SUMO replay'}</p>
          <p>{pair.sourceNote}</p>
          <p>{pair.cohortNote}</p>
          <p>Cutoff {formatTime(at(timeOriginISO, pair.cutoffSec))} ET.</p>
          <p>Same demand hash <code>{pair.demandHash}</code></p>
        </div>
      </details>
    </footer>
  </main>
}

export default function FifthComparison({ onBack }: { onBack(): void }) {
  const [pair, setPair] = useState<FifthPair | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const request = new AbortController()
    void loadFifthPair(request.signal).then(loaded => {
      if (!request.signal.aborted) setPair(loaded)
    }).catch((reason: unknown) => {
      if (!request.signal.aborted) setError(reason instanceof Error ? reason.message : 'The replay could not be opened.')
    })
    return () => request.abort()
  }, [])
  if (pair) return <Playback pair={pair} onBack={onBack} />
  return <main className="fifth-page fifth-empty">
    <button className="fifth-back" type="button" onClick={onBack}><ArrowLeft aria-hidden="true" /> Roads</button>
    <h1>Compare this place</h1>
    <p>Fifth Avenue · 49th-51st</p>
    {error ? <p role="alert">{error}</p> : <p role="status">Loading recorded layouts…</p>}
  </main>
}
