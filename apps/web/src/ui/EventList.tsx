import { Construction, OctagonAlert, Plane, TreePine, Truck, type LucideIcon } from 'lucide-react'
import type { SimulationEvent } from '@interstate/contracts'
import { useSimulationStore } from '../simulation'
import { useViewStore } from '../render/view'
import { clearEvent, useControl } from './control'
import { EVENT_LABEL, activeEvents, duration, placeOf } from './format'

const ICON: Record<SimulationEvent['type'], LucideIcon> = {
  LANE_CLOSURE: Construction, TRUCK_ROLLOVER: Truck, HARD_BRAKE: OctagonAlert,
  FALLEN_TREE: TreePine, AIRCRAFT_OBSTRUCTION: Plane, CLEAR: Construction,
}

export function EventList() {
  const scene = useSimulationStore(s => s.scene)
  const snapshot = useSimulationStore(s => s.snapshot)
  const connected = useSimulationStore(s => s.status === 'connected')
  const pending = useControl(s => s.note?.state === 'pending')
  const go = useViewStore(s => s.go)
  const events = activeEvents(snapshot)
  if (!scene || !snapshot || !events.length) return null
  return <section className="events" aria-label="Active incidents">
    <ul>{events.map(e => {
      const Icon = ICON[e.type]
      const place = placeOf(scene, e.affectedLaneIds[0])
      const left = e.durationSec === 0 ? 'until cleared' : `${duration(e.startSimTime + e.durationSec - snapshot.simSec)} left`
      return <li key={e.id} className="work-sign">
        <button type="button" className="event-go" title="Show on map" onClick={() => go({ kind: 'lane', laneId: e.affectedLaneIds[0] })}>
          <Icon aria-hidden="true" />
          <span><b>{EVENT_LABEL[e.type]}</b>
            <small>{place ? `${place.road}, lane ${place.position}` : e.affectedLaneIds[0]}</small>
            <small>{e.type === 'AIRCRAFT_OBSTRUCTION' ? 'Fictional event, ' : ''}{left}</small></span>
        </button>
        <button type="button" className="event-clear" aria-label={`Clear ${EVENT_LABEL[e.type]}`} disabled={!connected || pending}
          onClick={() => void clearEvent(e.id, EVENT_LABEL[e.type])}>Clear</button>
      </li>
    })}</ul>
  </section>
}
