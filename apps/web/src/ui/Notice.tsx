import { RefreshCw, TriangleAlert, Unplug } from 'lucide-react'
import type { SimulationSnapshot } from '@interstate/contracts'
import { useSimulationStore } from '../simulation'
import { exitSession, startSession, useControl } from './control'
import { formatPreciseTime } from './format'

type Status = ReturnType<typeof useSimulationStore.getState>['status']
export interface NoticeInfo { kind: 'info' | 'warning' | 'error'; title: string; detail: string }

/** One message for the one thing that most needs saying. Pause is not a fault, so it is not here. */
export function noticeFor(status: Status, snapshot: SimulationSnapshot | null, compare: string): NoticeInfo | null {
  if (compare === 'starting') return { kind: 'info', title: 'Starting both universes', detail: 'Same start time, same seed, same vehicles.' }
  if (status === 'offline') return { kind: 'error', title: 'Simulation disconnected',
    detail: snapshot ? `The map is frozen at ${formatPreciseTime(snapshot.simTimeISO)}. This run cannot be resumed.` : 'The engine stopped responding.' }
  if (status === 'stale') return { kind: 'warning', title: 'Connection interrupted, reconnecting',
    detail: snapshot ? `Showing the last update, from ${formatPreciseTime(snapshot.simTimeISO)}. This is not a pause.` : 'No update received yet.' }
  if (status === 'loading') return { kind: 'info', title: 'Loading roads', detail: 'Fetching the road network.' }
  if (status === 'connecting' || !snapshot) return { kind: 'info', title: 'Connecting to the engine', detail: 'Waiting for the first vehicles.' }
  if (snapshot.catchingUp) return { kind: 'warning', title: 'Engine is catching up',
    detail: `Traffic is computed in full but slower than ${snapshot.speedTarget}×.` }
  return null
}

export function Notice() {
  const status = useSimulationStore(s => s.status)
  const snapshot = useSimulationStore(s => s.snapshot)
  const { compare, compareError, request } = useControl()
  const info = noticeFor(status, snapshot, compare) ??
    (compareError ? { kind: 'error' as const, title: 'Comparison unavailable', detail: compareError } : null)
  return <div role="status" className="notice-slot">{info && <div className="notice" data-kind={info.kind}>
    {info.kind === 'info' ? <RefreshCw className="spin" aria-hidden="true" /> : info.kind === 'error' ? <Unplug aria-hidden="true" /> : <TriangleAlert aria-hidden="true" />}
    <p><b>{info.title}</b>{info.detail}</p>
    {status === 'offline' && request && <>
      <button type="button" onClick={() => void startSession(request)}>Restart run</button>
      <button type="button" onClick={exitSession}>Exit</button></>}
    {compareError && status !== 'offline' && <button type="button" onClick={() => useControl.setState({ compareError: null })}>Dismiss</button>}
  </div>}</div>
}
