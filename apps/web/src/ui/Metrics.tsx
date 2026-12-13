import { useId } from 'react'
import { X } from 'lucide-react'
import type { Metrics } from '@interstate/contracts'
import { useSimulationStore } from '../simulation'
import { frameAt, useTwinStore } from './compare/twin'
import { useControl } from './control'
import { NO_VALUE, count, duration, mph } from './format'
import { StreetResults } from './fifth/StreetResults'
import { useEvening } from './fifth/streets'
import { trafficQualifier } from './Home'

interface Row {
  name: string
  unit?: string
  define: string
  read(m: Metrics): number | null
  show(value: number | null): string
}
/** Table cells are narrow: 2m 30s. */
const shortDuration = (s: number | null) => duration(s).replace(/ (min|s|h)\b/g, (_, u: string) => u[0])

const ROWS: Row[] = [
  { name: 'Journeys completed', read: m => m.completedTrips, show: count,
    define: 'Vehicles that finished their whole route inside the window.' },
  { name: 'Average journey', read: m => m.meanTripSec, show: shortDuration,
    define: 'Mean travel time of completed journeys only. Vehicles still driving are not counted.' },
  { name: 'Average delay', read: m => m.meanDelaySec, show: shortDuration,
    define: 'Mean extra time per completed journey compared with free-flowing traffic.' },
  { name: 'Mean speed', unit: 'mph now', read: m => m.meanSpeedMps, show: mph,
    define: 'Average speed of every vehicle on the network at this moment.' },
  { name: 'Longest queue', unit: 'veh', read: m => m.maxQueueVeh, show: count,
    define: 'Largest queue seen in any single lane during the window.' },
  { name: 'Throughput', unit: 'veh/h', read: m => m.throughputVehPerHour, show: count,
    define: 'Vehicles leaving the network, as an hourly rate. Shown once a full 5 minute window has passed.' },
  { name: 'Entered', read: m => m.entries, show: count,
    define: 'Demand served: vehicles admitted at the edges of the map during the window.' },
  { name: 'Waiting to enter', unit: 'now', read: m => m.backlog, show: count,
    define: 'Demand not yet served: vehicles held outside the map because the road is full.' },
]

/** Signed change from baseline, in the row's own format. */
export function difference(row: Pick<Row, 'show'>, base: number | null, now: number | null): string {
  if (base === null || now === null) return NO_VALUE
  const size = row.show(Math.abs(now - base))
  return /^0s?$/.test(size) ? '0' : (now > base ? '+' : '−') + size
}

function Definition({ row }: { row: Row }) {
  const id = useId()
  return <span className="define">
    <button type="button" aria-describedby={id}>{row.name}</button>
    <span role="tooltip" id={id}>{row.define}</span>
  </span>
}

export function MetricsTable({ metrics, baseline }: { metrics: Metrics; baseline?: Metrics | null }) {
  const comparing = baseline !== undefined
  const fair = !comparing || (!!baseline && baseline.windowSec === metrics.windowSec)
  return <>
    <table className="metrics-table">
      <thead className={comparing ? undefined : 'sr'}>
        <tr><th scope="col"><span className="sr">Metric</span></th>
          {comparing && <th scope="col">Left</th>}
          <th scope="col">{comparing ? 'Right' : 'Value'}</th>
          {comparing && <th scope="col">Difference</th>}</tr>
      </thead>
      <tbody>{ROWS.map(row => <tr key={row.name}>
        <th scope="row"><Definition row={row} />{row.unit && <small>{row.unit}</small>}</th>
        {comparing && <td>{baseline ? row.show(row.read(baseline)) : NO_VALUE}</td>}
        <td>{row.show(row.read(metrics))}</td>
        {comparing && <td>{fair && baseline ? difference(row, row.read(baseline), row.read(metrics)) : NO_VALUE}</td>}
      </tr>)}</tbody>
    </table>
    {!fair && <p className="metrics-warning">Not comparable yet: the two measurement windows differ.</p>}
  </>
}

export function MetricsPanel() {
  const snapshot = useSimulationStore(s => s.snapshot)
  const quality = useSimulationStore(s => s.session?.demandQuality ?? s.scenes.find(x => x.id === s.session?.sceneId)?.quality)
  const frames = useTwinStore(s => s.frames)
  const { metricsOpen, compare } = useControl()
  const evening = useEvening()
  if (!metricsOpen) return null
  if (evening) return <StreetResults />
  const baseline = compare === 'on' && snapshot ? frameAt(frames, snapshot.simSec).snapshot?.metrics ?? null : undefined
  const m = snapshot?.metrics
  return <section className="sign metrics" data-compare={baseline !== undefined || undefined} aria-label="Traffic metrics">
    <div className="panel-head"><h2>{m ? `Last ${duration(m.windowSec)}` : 'Traffic metrics'}</h2>
      <button type="button" className="icon" aria-label="Close metrics" onClick={() => useControl.setState({ metricsOpen: false })}><X aria-hidden="true" /></button></div>
    {m ? <MetricsTable metrics={m} baseline={baseline} /> : <p className="panel-sub">Waiting for the first measurement.</p>}
    {m && m.completedTrips === 0 && <p className="panel-sub">No journeys have finished in this window, so there are no averages yet.</p>}
    <p className="qualifier">{trafficQualifier(quality)}.</p>
  </section>
}
