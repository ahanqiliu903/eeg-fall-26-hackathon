import { Pause, RefreshCw, TriangleAlert, Unplug } from 'lucide-react'
import type { SimulationSnapshot } from '@interstate/contracts'
import { useSimulationStore } from '../simulation'
import { exitSession, startSession, useControl, type Warming } from './control'
import { clockOf, eveningFor, STREETS, useEvening, type Evening } from './fifth/streets'
import { formatPreciseTime, formatTime } from './format'

type Status = ReturnType<typeof useSimulationStore.getState>['status']
export interface NoticeInfo { kind: 'info' | 'warning' | 'error'; title: string; detail: string }

/** What is being prepared on an evening road, and why the clock is running ahead. */
export function warmingNotice({ toSec, next }: Warming, evening: Evening, street: string): NoticeInfo {
  const from = formatTime(evening.startTimeISO), to = formatTime(clockOf(evening, toSec))
  if (next) return { kind: 'info', title: `Starting ${STREETS[next].spoken}`, detail: `It picks up at ${to}. The camera stays where it is.` }
  return { kind: 'info', title: `Warming up ${street}`, detail: toSec > evening.openSec
    ? `Running again from ${from} to reach ${to}. The camera stays where it is.`
    : `The clock runs fast from ${from} so the street is already busy. You join at ${to}.` }
}

/** One message for the one thing that most needs saying. Pause is not a fault, so it is not here. */
export function noticeFor(status: Status, snapshot: SimulationSnapshot | null, compare: string, warming: NoticeInfo | null = null): NoticeInfo | null {
  if (compare === 'starting' && warming) return warming
  if (compare === 'starting') return { kind: 'info', title: 'Starting both universes', detail: 'Same start time, same seed, same vehicles.' }
  if (status === 'offline') return { kind: 'error', title: 'Simulation disconnected',
    detail: snapshot ? `The map is frozen at ${formatPreciseTime(snapshot.simTimeISO)}. This run cannot be resumed.` : 'The engine stopped responding.' }
  if (warming && (status === 'connected' || status === 'frozen')) return warming
  if (status === 'frozen') return { kind: 'info', title: 'Previous design, stopped',
    detail: `${snapshot ? `Showing ${formatPreciseTime(snapshot.simTimeISO)}. ` : ''}The server needed its place for the next test.` }
  if (status === 'stale') return { kind: 'warning', title: 'Connection interrupted, reconnecting',
    detail: snapshot ? `Showing the last update, from ${formatPreciseTime(snapshot.simTimeISO)}. This is not a pause.` : 'No update received yet.' }
  if (status === 'loading') return { kind: 'info', title: 'Loading roads', detail: 'Fetching the road network.' }
  if (status === 'connecting' || !snapshot) return { kind: 'info', title: 'Connecting to the engine', detail: 'Waiting for the first vehicles.' }
  if (snapshot.catchingUp && snapshot.speedTarget) return { kind: 'warning', title: 'Engine is catching up',
    detail: `Traffic is computed in full but slower than ${snapshot.speedTarget}×.` }
  return null
}

export function Notice() {
  const status = useSimulationStore(s => s.status)
  const snapshot = useSimulationStore(s => s.snapshot)
  const replacing = useSimulationStore(s => s.replacing)
  const { compare, compareError, request, warming, streetError } = useControl()
  const layout = useSimulationStore(s => s.session?.layout) ?? request?.layout ?? 'existing'
  const evening = useEvening() ?? (request && eveningFor(request.sceneId))
  const preparing = !evening ? null
    : compare === 'starting' ? { kind: 'info' as const, title: 'Starting both streets', detail: 'Same start, same travelers.' }
    : warming && warmingNotice(warming, evening, compare === 'on' ? 'both streets' : STREETS[layout].spoken)
  const info = noticeFor(status, snapshot, compare, preparing) ??
    (compareError ? { kind: 'error' as const, title: 'Comparison unavailable', detail: compareError }
      : streetError ? { kind: 'warning' as const, title: 'Not quite there', detail: streetError } : null)
  const share = warming && !warming.next && status === 'connected' && snapshot ? Math.min(1, snapshot.simSec / warming.toSec) : null
  return <div role="status" className="notice-slot">{info && <div className="notice" data-kind={info.kind}>
    {status === 'frozen' ? <Pause aria-hidden="true" /> : info.kind === 'info' ? <RefreshCw className="spin" aria-hidden="true" /> : info.kind === 'error' ? <Unplug aria-hidden="true" /> : <TriangleAlert aria-hidden="true" />}
    <p><b>{info.title}</b>{info.detail}{share !== null && <progress max={1} value={share} aria-label="Warm-up" />}</p>
    {(status === 'offline' || (status === 'frozen' && !replacing)) && request && <>
      <button type="button" onClick={() => void startSession(request)}>Restart run</button>
      <button type="button" onClick={exitSession}>Exit</button></>}
    {(compareError || streetError) && !preparing && status !== 'offline' && <button type="button" onClick={() => useControl.setState({ compareError: null, streetError: null })}>Dismiss</button>}
  </div>}</div>
}
