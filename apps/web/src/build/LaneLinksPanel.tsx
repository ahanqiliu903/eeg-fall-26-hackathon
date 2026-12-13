import { useShallow } from 'zustand/react/shallow'
import { useViewStore } from '../render/view'
import { useSimulationStore } from '../simulation'
import { existingLinkKey, laneLinkView } from './laneLinks'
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
  const existing = start ? view.existing(start) : []
  const label = (lane: { roadId: string; laneIndex: number }) => `${view.name(lane.roadId)} · lane ${lane.laneIndex + 1}`
  const latest = hover && (start || hover.target.kind === 'endpoint') ? hover : start

  return <section className="lane-links" aria-label="Lane link details">
    {view.oldLayout && <p className="link-layout">Map shows the last tested roads. Retest to see lane changes in this draft.</p>}
    {view.originalLayout && <p className="link-layout">Map shows the original roads. Test the design to see road changes.</p>}
    {start && <p><b>Incoming</b> {label(start)} of {start.laneCount} from the right</p>}
    {latest && latest !== start && <p><b>{start ? 'Receiving' : 'Under pointer'}</b> {label(latest)} of {latest.laneCount} from the right</p>}
    {start && existing.length > 0 && <details><summary>Existing links from this lane ({existing.length})</summary>
      <ul className="link-list">{existing.map(lane => {
        const key = existingLinkKey(start, lane)
        return <li key={key}><button type="button" aria-pressed={focusedLink === key} title="Show on map"
          onClick={() => showLink(key, start, lane)}>→ {label(lane)}</button></li>
      })}</ul>
    </details>}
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
