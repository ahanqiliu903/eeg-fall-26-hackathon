import '../../styles/traffic.css'
import { useEffect, useId, useRef, useState } from 'react'
import { Info, X } from 'lucide-react'
import { TrafficProfileInfo } from '@interstate/contracts'
import { useBuildStore } from '../../build'
import { useSimulationStore } from '../../simulation'
import { pathId, request } from '../net'
import { coveredHours, hourLabel, modeledHour, number, profilePaths, trafficClock, type TrafficClock } from './model'

const cache = new Map<string, Promise<TrafficProfileInfo>>()
function loadProfile(key: string, endpoint: string) {
  const existing = cache.get(key)
  if (existing) return existing
  const promise = request(endpoint, TrafficProfileInfo).catch(error => { cache.delete(key); throw error })
  if (cache.size >= 16) cache.delete(cache.keys().next().value!)
  cache.set(key, promise)
  return promise
}

export function TrafficChart({ profile, clock }: { profile: TrafficProfileInfo; clock: TrafficClock }) {
  const p = profilePaths(profile.weekdayHourlyVehPerHour, profile.weekendHourlyVehPerHour)
  const current = modeledHour(profile, clock), covered = coveredHours(profile)
  const selected = clock.hour === null ? null : p.x(clock.hour)
  return <figure className="traffic-chart">
    <svg viewBox="0 0 354 128" role="img" aria-label={covered ? 'Modeled traffic demand. Other hours are not modeled.' : '24-hour modeled traffic demand profile'} data-selected-hour={clock.hour ?? undefined}>
      <title>{covered ? 'Modeled requests per hour, for the hours that are modeled.' : 'Weekday and weekend modeled requests per hour.'} The marker follows the simulated clock.</title>
      <line className="traffic-grid" x1="45" y1="26" x2="337" y2="26" />
      <line className="traffic-grid" x1="45" y1="64" x2="337" y2="64" />
      <line className="traffic-grid" x1="45" y1="102" x2="337" y2="102" />
      <text x="41" y="29" textAnchor="end">{number(p.max)}</text>
      <text x="41" y="105" textAnchor="end">0</text>
      {[0, 6, 12, 18, 23].map(h => <text key={h} x={p.x(h)} y="119" textAnchor="middle">{String(h).padStart(2, '0')}</text>)}
      {covered ? <>
        <rect className="traffic-unknown" x="45" y="26" width="292" height="76" />
        <text x={p.x(8)} y="68" textAnchor="middle">Not modeled</text>
        {covered.map(h => <rect key={h} className="traffic-bar" x={p.x(h) - 5} width="10" y={p.y(profile.weekdayHourlyVehPerHour[h]!)} height={102 - p.y(profile.weekdayHourlyVehPerHour[h]!)} />)}
      </> : <>
        <path className="traffic-line weekday" d={p.weekday} data-active={clock.day === 'weekday' || undefined} />
        <path className="traffic-line weekend" d={p.weekend} data-active={clock.day === 'weekend' || undefined} />
      </>}
      {selected !== null && <g className="traffic-hour-marker">
        <line x1={selected} x2={selected} y1="18" y2="104" />
        {current !== null && <circle cx={selected} cy={p.y(current)} r="4" />}
      </g>}
    </svg>
    <figcaption><span className="weekday">Weekday</span>{!covered && <span className="weekend">Weekend</span>}<span>vehicles/hour</span></figcaption>
  </figure>
}

const checked = (value: string) => new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
}).format(new Date(value))
const metric = { AADT: 'Annual average daily traffic', peak_hour_volume: 'Peak-hour volume', hourly_count: 'Hourly count', speed: 'Speed' }

export function TrafficProfileContent({ profile, instant }: { profile: TrafficProfileInfo; instant?: string }) {
  const clock = trafficClock(instant)
  const value = modeledHour(profile, clock), covered = coveredHours(profile)
  const stringEvidence = profile.evidence.some(e => e.retrievedWith === 'string')
  return <>
    <p className="traffic-heading">Typical traffic: {profile.roadName.replace(' — ', ', ')}{clock.day && `, ${clock.day}`}{clock.hour !== null && `, ${hourLabel(clock.hour)}`}</p>
    <p className="traffic-quality">{profile.basis === 'calibrated' ? 'Calibrated model' : 'Illustrative model'}</p>
    <TrafficChart profile={profile} clock={clock} />
    <p className="traffic-selected">{clock.hour === null ? 'Waiting for simulated clock' : `Selected hour ${hourLabel(clock.hour)}–${hourLabel(clock.hour + 1)}`}</p>
    <dl className="traffic-demand">
      <dt>{profile.metricLabel} at selected hour</dt>
      <dd>{value === null ? covered && clock.hour !== null ? 'Not modeled' : 'Unavailable' : number(value)}{value !== null && <small> veh/hour</small>}</dd>
    </dl>
    {covered && <p className="traffic-scope">Only {hourLabel(covered[0]!)} to {hourLabel(covered.at(-1)! + 1)} on a weekday is modeled. Nothing is known here about other hours. It does not mean the street is empty then.</p>}
    <p className="traffic-scope">{profile.scope}</p>
    <div className="traffic-evidence" aria-label="Published traffic observations">
      <h3>Published traffic count</h3>
      {!profile.evidence.length && <p>Published counts unavailable. Verified source excerpts are unavailable; see profile assumptions.</p>}
      {profile.evidence.map(e => <article key={e.id}>
        <strong>{e.value.toLocaleString('en-US', {maximumFractionDigits: 3})} <small>{e.units}</small></strong>
        <p><span className="traffic-observation-quality">{e.quality === 'observed' ? 'Observed' : e.quality === 'estimated' ? 'Estimated' : 'Illustrative'}</span> · {metric[e.metric]} · {e.sourceYear}{e.direction && ` · ${e.direction}`}</p>
        {e.segment && <p>{e.segment}</p>}
        <p className="traffic-source-note">{e.evidenceNote}</p>
        <a href={e.sourceUrl} target="_blank" rel="noreferrer">View source: {e.sourceName}</a>
      </article>)}
    </div>
    <p className="traffic-disclosure">{profile.basis === 'calibrated'
      ? 'Traffic is simulated using a profile calibrated from published observations and modeling assumptions.'
      : 'Traffic is simulated using an illustrative hourly profile with the assumptions listed below.'} These are not live counts or a precise future forecast.</p>
    {profile.assumptions.length > 0 && <details className="traffic-assumptions"><summary>Profile assumptions</summary><ul>{profile.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul></details>}
    <footer className="traffic-footer">
      <span>{stringEvidence ? 'Retrieved with String' : 'String retrieval unavailable for this profile'}</span>
      <span>{profile.retrievedAt ? `Last checked ${checked(profile.retrievedAt)}` : 'Last checked unavailable'}</span>
    </footer>
  </>
}

export function TrafficDataButton() {
  const sessionId = useSimulationStore(s => s.session?.scenarioId)
  const sceneId = useSimulationStore(s => s.mapId ?? s.session?.sceneId)
  const instant = useSimulationStore(s => s.snapshot?.simTimeISO)
  const building = useBuildStore(s => s.active)
  const [open, setOpen] = useState(false)
  const [retry, setRetry] = useState(0)
  const [loaded, setLoaded] = useState<{ key: string; data: TrafficProfileInfo | null; error: boolean } | null>(null)
  const wrapper = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const id = useId()
  const key = sessionId ? `session:${sessionId}` : sceneId ? `scene:${sceneId}` : null
  const endpoint = sessionId ? `/api/sessions/${pathId(sessionId)}/traffic-info` : sceneId ? `/api/scenes/${pathId(sceneId)}/traffic-info` : null

  useEffect(() => { setOpen(false) }, [building, key])
  useEffect(() => {
    if (!open || !key || !endpoint) return
    let active = true
    void loadProfile(key, endpoint).then(
      data => { if (active) setLoaded({ key, data, error: false }) },
      () => { if (active) setLoaded({ key, data: null, error: true }) },
    )
    return () => { active = false }
  }, [open, key, endpoint, retry])
  useEffect(() => {
    if (!open) return
    panel.current?.querySelector<HTMLButtonElement>('button')?.focus()
    const onDown = (event: PointerEvent) => {
      if (!wrapper.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open])
  const state = loaded?.key === key ? loaded : null
  return <div className="traffic-data" ref={wrapper}>
    <button type="button" className="traffic-trigger" ref={trigger} aria-haspopup="dialog" aria-expanded={open}
      aria-controls={id} disabled={!sessionId || building} title={building ? 'Leave the road editor to view traffic data' : 'Traffic model and published sources'}
      onClick={() => setOpen(!open)}><Info aria-hidden="true" />Traffic Data</button>
    {open && <div className="sign traffic-panel" role="dialog" aria-label="Traffic Data" aria-modal="false" id={id} ref={panel}>
      <div className="traffic-panel-head"><h2>Traffic Data</h2><button type="button" className="icon" aria-label="Close Traffic Data"
        onClick={() => { setOpen(false); trigger.current?.focus() }}><X aria-hidden="true" /></button></div>
      {!state && <p role="status">Loading traffic data…</p>}
      {state?.error && <div role="status"><p>Traffic data unavailable. The simulation can continue without this panel.</p>
        <button type="button" onClick={() => { if (key) cache.delete(key); setLoaded(null); setRetry(n => n + 1) }}>Retry traffic data</button></div>}
      {state?.data && <TrafficProfileContent profile={state.data} instant={instant} />}
    </div>}
  </div>
}
