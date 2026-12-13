import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { Bike, BusFront, CarFront, Footprints, TriangleAlert, X, type LucideIcon } from 'lucide-react'
import type { LayoutId, ReplayManifest, SimulationSnapshot } from '@interstate/contracts'
import { useSimulationStore } from '../../simulation'
import { frameAt, useTwinStore } from '../compare/twin'
import { useControl } from '../control'
import { count, duration, formatTime, NO_VALUE } from '../format'
import { MetricsTable } from '../Metrics'
import { CAVEAT, designOf, findingsOf, LIVE_MODES, loadPilot, progressOf, type LiveMode } from './results'
import { clockOf, STREETS, useEvening } from './streets'

const MODE: Record<LiveMode, { label: string; Icon: LucideIcon }> = {
  walk: { label: 'Walk', Icon: Footprints }, bike: { label: 'Bike', Icon: Bike },
  bus: { label: 'Bus', Icon: BusFront }, car: { label: 'Car', Icon: CarFront },
}
/** Trips asked for before this second only fill the street. */
const COUNTED_FROM_SEC = 900
const feet = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })
export type Side = [layout: LayoutId, snapshot: SimulationSnapshot | null]

const Heads = ({ sides }: { sides: LayoutId[] }) => <thead><tr><th scope="col"><span className="sr">Measure</span></th>
  {sides.map(layout => <th key={layout} scope="col">{STREETS[layout].name}</th>)}</tr></thead>

export function SoFar({ sides, since }: { sides: Side[]; since: string }) {
  const heads = sides.map(([layout]) => layout)
  if (!sides.some(([, s]) => s?.modes)) return <p className="panel-sub">No trip counts yet.</p>
  const crossing = (s: SimulationSnapshot | null) => progressOf(s, 'walk')?.meanCrossingWaitSec
  return <>
    <table className="metrics-table street-table">
      <caption className="sr">Average trip so far</caption>
      <Heads sides={heads} />
      <tbody>
        {LIVE_MODES.map(mode => {
          const { label, Icon } = MODE[mode]
          return <Fragment key={mode}>
            <tr>
              <th scope="row"><Icon aria-hidden="true" />{label}</th>
              {sides.map(([layout, s]) => {
                const p = progressOf(s, mode)
                return <td key={layout}>{duration(p?.meanTripSec)}
                  <small>{p ? <><span>{count(p.arrived)} arrived,</span> <span data-waiting={p.waitingToEnter > 0 || undefined}>{count(p.waitingToEnter)} waiting</span></> : 'No count'}</small></td>
              })}
            </tr>
            {mode === 'car' && <tr className="street-caveat"><td colSpan={heads.length + 1}>
              Only cars that finished are in this average, so a long line outside can hide behind a short trip. {CAVEAT}</td></tr>}
          </Fragment>
        })}
        <tr><th scope="row">Wait to cross <small>at 50th Street</small></th>{sides.map(([layout, s]) => <td key={layout}>{duration(crossing(s))}</td>)}</tr>
      </tbody>
    </table>
    <p className="qualifier">Averages so far, for trips asked for since {since}. Waiting means not yet let onto the street.
      {sides.length > 1 && ' This is not a matched comparison: different people have finished on each street.'}</p>
  </>
}

/** Counted by the lanes drawn on the map. The measurements come with the recording. */
const LANES = [['General traffic lanes', '3', '1'], ['Bus lanes', '2', '2'], ['Raised bike lane', 'None', 'New']] as const
export function Design({ manifest }: { manifest: ReplayManifest | null }) {
  const facts = manifest ? designOf(manifest).map(r => [r.id === 'walk.clear_width' ? 'Clear sidewalk, each side' : r.id === 'walk.crossing_distance' ? 'Roadway to cross' : r.label,
    ...([r.existing.value, r.proposal.value].map(v => v === null ? NO_VALUE : `${feet.format(v)} ${r.unit}`))] as const) : []
  return <table className="metrics-table street-table">
    <caption className="sr">What the design changes</caption>
    <Heads sides={['existing', 'proposal']} />
    <tbody>{[...facts, ...LANES].map(([label, before, after]) => <tr key={label}><th scope="row">{label}</th><td>{before}</td><td>{after}</td></tr>)}</tbody>
  </table>
}

export function Recorded({ manifest }: { manifest: ReplayManifest }) {
  const at = (sec: number) => formatTime(clockOf({ startTimeISO: manifest.clockStartISO, openSec: 0, durationSec: 0 }, sec))
  return <>
    <p className="panel-sub">One simulated hour, {at(manifest.measuredSec[0])} to {at(manifest.measuredSec[1])}. The same travelers, matched on both streets. Illustrative, not measured. Only people who finished on both count here, so these differ a little from the averages above.</p>
    <ul className="findings">{findingsOf(manifest).map(f => <li key={f.id}>
      <p><b>{f.label}</b><strong data-kind={f.verdict === 'Much slower' ? 'worse' : undefined}>{f.verdict}</strong></p>
      <p className="finding-values">{STREETS.existing.name} {duration(f.values.existing)}, proposal {duration(f.values.proposal)}
        <small>{f.average ? 'average' : 'median'} of {count(f.matched)}</small></p>
      {f.note && <p className="finding-note">{f.note}</p>}
    </li>)}</ul>
  </>
}

function usePilot(): { manifest: ReplayManifest | null; failed: boolean } {
  const [state, set] = useState<{ manifest: ReplayManifest | null; failed: boolean }>({ manifest: null, failed: false })
  useEffect(() => {
    let live = true
    loadPilot().then(manifest => { if (live) set({ manifest, failed: false }) }, () => { if (live) set({ manifest: null, failed: true }) })
    return () => { live = false }
  }, [])
  return state
}

const Part = ({ title, children }: { title: string; children: ReactNode }) =>
  <section className="street-part"><h3>{title}</h3>{children}</section>

/** Before and after, in the metrics panel's place. Live counts first, then the design, then the matched recording. */
export function StreetResults() {
  const evening = useEvening()
  const snapshot = useSimulationStore(s => s.snapshot)
  const layout = useSimulationStore(s => s.session?.layout)
  const frames = useTwinStore(s => s.frames)
  const { compare, warming } = useControl()
  const { manifest, failed } = usePilot()
  if (!evening) return null
  const both = compare === 'on'
  const left = both && snapshot ? frameAt(frames, snapshot.simSec).snapshot : null
  const sides: Side[] = both ? [['existing', left], ['proposal', snapshot]] : [[layout ?? 'existing', snapshot]]
  return <section className="sign metrics street-results" data-compare={both || undefined} aria-label="Before and after">
    <div className="panel-head"><h2>{both ? 'Before and after' : STREETS[layout ?? 'existing'].name}</h2>
      <button type="button" className="icon" aria-label="Close metrics" onClick={() => useControl.setState({ metricsOpen: false })}><X aria-hidden="true" /></button></div>
    <div className="street-scroll" tabIndex={0} role="group" aria-label="Results">
    <Part title="Average trip so far">
      {warming ? <p className="panel-sub">Counting starts once the street has warmed up.</p>
        : <SoFar sides={sides} since={formatTime(clockOf(evening, COUNTED_FROM_SEC))} />}
    </Part>
    <Part title="What the design changes"><Design manifest={manifest} /></Part>
    <Part title="The full hour, recorded">
      {manifest ? <Recorded manifest={manifest} /> : failed
        ? <p className="street-failed"><TriangleAlert aria-hidden="true" />The recorded results did not load.</p>
        : <p className="panel-sub" role="status">Loading the recorded results.</p>}
    </Part>
    {snapshot && <details className="street-part"><summary>All motor traffic, last {duration(snapshot.metrics.windowSec)}</summary>
      <MetricsTable metrics={snapshot.metrics} baseline={both ? left?.metrics ?? null : undefined} /></details>}
    </div>
  </section>
}
