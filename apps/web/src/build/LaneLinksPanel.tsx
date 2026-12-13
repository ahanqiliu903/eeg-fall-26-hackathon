import { useShallow } from 'zustand/react/shallow'
import { useViewStore } from '../render/view'
import { useSimulationStore } from '../simulation'
import { formatTime } from '../ui/format'
import { portalName } from '../ui/results/text'
import { existingLinkKey, laneLinkView } from './laneLinks'
import { useLaneTraffic } from './laneTraffic'
import { useBuildStore } from './store'
import type { RoadPick } from './geometry'

function showLink(key: string, from: RoadPick, to: RoadPick) {
  const [x, y, z] = from.point.map((value, i) => (value + to.point[i]) / 2)
  useBuildStore.getState().focusLink(key)
  useViewStore.getState().go({ kind: 'place', at: [x, z, -y] })
}

export function LaneLinksPanel() {
  const displayed = useSimulationStore(s => s.scene)
  const { scene, accepted, testedDraft, draft, start, hover, focusedLink } = useBuildStore(useShallow(s => ({
    scene: s.scene, accepted: s.accepted, testedDraft: s.testedDraft, draft: s.draft, start: s.start,
    hover: s.hover, focusedLink: s.focusedLink,
  })))
  const view = laneLinkView(scene, displayed, accepted, testedDraft, draft)
  const existing = view.outgoing(start?.laneId)
  const traffic = useLaneTraffic(start?.laneId)
  const counts = new Map(traffic?.nextLanes.map(lane => [lane.laneId, lane.vehicles]))
  const other = traffic?.nextLanes.filter(lane => !existing.some(to => to.laneId === lane.laneId)) ?? []
  const unresolved = traffic ? traffic.vehicles - traffic.nextLanes.reduce((total, lane) => total + lane.vehicles, 0) : 0
  const label = (lane: { roadId: string; laneIndex: number }) => `${view.name(lane.roadId)} · lane ${lane.laneIndex + 1}`
  const latest = hover && (start || hover.target.kind === 'endpoint') ? hover : start

  return <section className="lane-links" aria-label="Lane link details">
    {view.oldLayout && <p className="link-layout">Map shows the last tested roads. Retest to see lane changes in this draft.</p>}
    {view.originalLayout && <p className="link-layout">Map shows the original roads. Test the design to see road changes.</p>}
    {start && <p><b>Incoming</b> {label(start)} of {start.laneCount} from the right</p>}
    {latest && latest !== start && <p><b>{start && !view.incomingChoice(start, latest) ? 'Receiving' : 'Under pointer'}</b> {label(latest)} of {latest.laneCount} from the right</p>}
    {start && <>
      <div className="lane-traffic-heading"><b>Outgoing lanes</b>{!!traffic?.vehicles && <span>Planned vehicle counts</span>}</div>
      {existing.length ? <ul className="link-list" aria-label="Outgoing lanes">{existing.map(lane => {
        const key = existingLinkKey(start, lane)
        const count = lane.laneId && traffic?.vehicles ? counts.get(lane.laneId) ?? 0 : undefined
        return <li key={key}><button type="button" aria-pressed={focusedLink === key} title="Show on map"
          className="link-turn" onClick={() => showLink(key, start, lane)}>
          <span><span aria-hidden="true">→ </span>{label(lane)}</span>
          {count !== undefined && <span className="link-count" aria-label={`${count} vehicles`}>{count}</span>}
        </button></li>
      })}</ul> : <p>No outgoing link from this lane in the current simulation.</p>}
      <p className="lane-traffic-note" role="status">{traffic === undefined ? 'Checking the vehicles in this lane…' : traffic === null
        ? 'Vehicle routes are unavailable.' : traffic.vehicles === 0 ? 'No vehicles in this lane right now.'
        : `${traffic.vehicles} ${traffic.vehicles === 1 ? 'vehicle' : 'vehicles'} in this lane at ${formatTime(traffic.simTimeISO)}.`}</p>
      {other.length > 0 && <div className="lane-traffic-extra">
        <b>Planned turns from other lanes</b>
        {other.map(turn => {
          const lane = view.receiving(turn.laneId)
          const access = start.laneId ? view.lanesForTurn(start.laneId, turn.laneId) : []
          const via = access.length ? ` via ${access.length === 1 ? 'lane' : 'lanes'} ${access.map(pick => pick.laneIndex + 1).join(', ')}` : ''
          return <div key={turn.laneId}>{lane ? label(lane) : turn.laneId} · {turn.vehicles}{via}</div>
        })}
      </div>}
      {unresolved > 0 && <p className="lane-traffic-note">{unresolved === 1 ? '1 vehicle has' : `${unresolved} vehicles have`} no next lane reported.</p>}
      {!!traffic?.destinations.length && <details><summary>Where these vehicles are headed</summary>
        <ul className="lane-destinations">{[...traffic.destinations].sort((a, b) => b.vehicles - a.vehicles).map(exit =>
          <li key={exit.portalId}><span>{portalName(exit.portalId, [displayed, scene])}</span><strong>{exit.vehicles}</strong></li>)}</ul>
      </details>}
    </>}
    <div className="link-totals"><b>{view.draftCount} pending</b><span>{view.appliedCount} applied</span></div>
    {view.rows.length > 0 && <ul className="link-list" aria-label="Lane link changes">
      {view.rows.map(row => {
        const endpoints = view.endpoints(row.link, row.status !== 'draft')
        const action = row.link.action === 'add' ? 'Add' : 'Remove'
        const status = row.status === 'draft' ? `Draft ${row.link.action === 'add' ? 'addition' : 'removal'}`
          : row.status === 'unavailable' ? 'Unavailable in simulation'
          : row.link.action === 'add' ? 'Active in simulation' : 'Removed in simulation'
        return <li key={row.key}>
          <button type="button" aria-pressed={focusedLink === row.key} disabled={!endpoints} onClick={() => {
            if (endpoints) showLink(row.key, endpoints.from, endpoints.to)
          }} title={endpoints ? 'Show on map' : 'Lane location unavailable in the displayed roads'}>
            <span className="link-state" data-state={row.status}>{status}</span>
            <span>{action} {label(row.link.from)}</span><span>→ {label(row.link.to)}</span>
          </button>
        </li>
      })}
    </ul>}
  </section>
}
