import { Columns2, RotateCw, Rows3, Square, Zap } from 'lucide-react'
import { useSimulationStore } from '../../simulation'
import { showStreet, startSession, stopCompare, toggleCompare, useControl } from '../control'
import { formatTime } from '../format'
import { clockOf, STREETS, type Evening } from './streets'

/** The next step on a road with two streets: look at one, or at both. Nothing is built here. */
export function StreetBar({ evening }: { evening: Evening }) {
  const { session, snapshot, status } = useSimulationStore()
  const { compare, eventsOpen, metricsOpen, request, warming } = useControl()
  const shown = warming?.next ?? session?.layout ?? request?.layout ?? 'existing', both = compare === 'on' || compare === 'starting'
  const over = !!snapshot && snapshot.simSec >= evening.durationSec, ready = status === 'connected' && !warming
  return <section className="sign action-bar" aria-label="Next step" data-mode={both ? 'compare' : 'watch'}>
    <p className="design-state"><b>{both ? 'Today and the city proposal' : STREETS[shown].name}</b>
      <span>{warming ? 'Warming up' : over ? 'Finished' : snapshot?.speedTarget ? 'Playing' : 'Paused'}</span></p>
    <p className="action-hint" role="status">{over ? `This run ends at ${formatTime(clockOf(evening, evening.durationSec))}. Start it again to keep going.`
      : both ? 'Same travelers on both streets. An event you place happens on both.'
      : 'Switching starts the other street and brings it to this same moment.'}</p>
    <div className="action-row street-row">
      <button type="button" className="quiet" aria-pressed={eventsOpen} onClick={() => useControl.setState({ eventsOpen: !eventsOpen, armed: null })}><Zap aria-hidden="true" />Events</button>
      {!both && <div className="segmented" role="group" aria-label="Street shown">{(['existing', 'proposal'] as const).map(layout =>
        <button key={layout} type="button" aria-pressed={shown === layout} disabled={!ready || over} title={STREETS[layout].detail}
          onClick={() => void showStreet(layout)}>{STREETS[layout].name}</button>)}</div>}
      {over && request ? <button type="button" className="cta" onClick={() => void startSession(request)}><RotateCw aria-hidden="true" />Start again</button>
        : both ? <button type="button" className="cta" onClick={() => useControl.setState({ metricsOpen: !metricsOpen })}><Rows3 aria-hidden="true" />{metricsOpen ? 'Hide results' : 'What changed'}</button>
        : <button type="button" className="cta" disabled={!ready} aria-expanded={compare === 'confirm'} onClick={toggleCompare}><Columns2 aria-hidden="true" />See both</button>}
      {both && <button type="button" className="quiet" disabled={compare !== 'on'} onClick={stopCompare}><Square aria-hidden="true" />One street</button>}
    </div>
  </section>
}
