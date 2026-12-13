import { Bus, CarFront, ChevronLeft, ChevronRight, LocateFixed, Truck, Video, X, type LucideIcon } from 'lucide-react'
import type { VehicleClass } from '@interstate/contracts'
import { useSimulationStore } from '../simulation'
import { middleOf } from '../render/lanes'
import { useViewStore } from '../render/view'
import { selectReferenceLane } from './Compare'
import { useTwinStore } from './compare/twin'
import { useEvening } from './fifth/streets'
import { count, mph, perMile, placeOf } from './format'
import { RoadShield } from './Shield'

const CLASS: Record<VehicleClass, { label: string; icon: LucideIcon }> = {
  passenger: { label: 'Car', icon: CarFront }, truck: { label: 'Truck', icon: Truck }, bus: { label: 'Bus', icon: Bus },
}
const laneRule = (allowed: VehicleClass[]) =>
  allowed.length === 3 ? 'All vehicles' : allowed.length === 1 && allowed[0] === 'passenger' ? 'Cars only'
    : allowed.map(c => CLASS[c].label).join(' and ') + ' only'

function Fact({ name, value, unit }: { name: string; value: string; unit?: string }) {
  return <div><dt>{name}</dt><dd>{value}{unit && value !== '–' && <small> {unit}</small>}</dd></div>
}

export function Inspector() {
  const main = useSimulationStore()
  const twin = useTwinStore()
  const { selectedVehicleId: vehicleId } = main, evening = useEvening()
  // A lane picked on a baseline with its own roads is described by that side's scene and counts.
  const other = !main.selectedLaneId && !vehicleId && !!twin.selectedLaneId
  const { scene, snapshot, laneId, selectLane } = other
    ? { scene: twin.referenceScene, snapshot: twin.frames.at(-1) ?? null, laneId: twin.selectedLaneId, selectLane: selectReferenceLane }
    : { scene: main.scene, snapshot: main.snapshot, laneId: main.selectedLaneId, selectLane: main.selectLane }
  const { go, tracking, setTracking, povVehicleId, enterPov, exitPov } = useViewStore()
  if (!scene || (!laneId && !vehicleId)) return null
  const close = <button type="button" className="icon" aria-label="Clear selection" title="Clear selection (Esc)" onClick={() => { main.selectLane(null); twin.selectLane(null) }}><X aria-hidden="true" /></button>

  if (vehicleId) {
    const vehicle = snapshot?.vehicles.find(v => v.id === vehicleId)
    const place = vehicle && placeOf(scene, vehicle.laneId)
    const Icon = vehicle && CLASS[vehicle.class].icon
    return <section className="sign inspector" aria-label="Selected vehicle">
      <div className="panel-head">{Icon && <Icon aria-hidden="true" />}<h2>{vehicle ? CLASS[vehicle.class].label : 'Vehicle'}</h2>{close}</div>
      {vehicle ? <>
        <p className="panel-sub">{place ? `${place.road}, lane ${place.position} of ${place.total}` : vehicle.laneId}</p>
        <dl className="facts">
          <Fact name="Speed" value={mph(vehicle.speedMps)} unit="mph" />
          <Fact name="Length" value={count(vehicle.lengthM * 3.28084)} unit="ft" />
        </dl>
        <div className="panel-actions">
          <button type="button" aria-pressed={tracking} onClick={() => {
            if (tracking) return setTracking(false)
            go({ kind: 'vehicle', vehicleId })
            setTracking(true)
          }} disabled={!!povVehicleId}><LocateFixed aria-hidden="true" />{tracking ? 'Following' : 'Follow'}</button>
          <button type="button" aria-pressed={povVehicleId === vehicleId} onClick={() => {
            if (povVehicleId === vehicleId) exitPov()
            else enterPov(vehicleId)
          }}><Video aria-hidden="true" />{povVehicleId === vehicleId ? 'Exit POV' : 'Vehicle POV'}</button>
        </div>
      </> : <p className="panel-sub">This vehicle has left the network.</p>}
    </section>
  }

  const lane = scene.lanes.find(l => l.id === laneId)
  const place = placeOf(scene, laneId!)
  if (!lane || !place) return null
  const state = snapshot?.laneState.find(l => l.laneId === laneId)
  const step = (by: 1 | -1) => selectLane(place.laneIds[place.position - 1 + by])
  return <section className="sign inspector" aria-label={other ? evening ? 'Selected lane on today’s street' : 'Selected baseline lane' : 'Selected lane'}>
    <div className="panel-head"><RoadShield road={place.road} size={26} /><h2>{place.road}</h2>{close}</div>
    {other && <p className="panel-sub">{evening ? 'On today’s street' : 'On the baseline'}</p>}
    <div className="lane-step">
      <button type="button" className="icon" aria-label="Previous lane" disabled={place.position === 1} onClick={() => step(-1)}><ChevronLeft aria-hidden="true" /></button>
      <span>Lane {place.position} of {place.total}</span>
      <button type="button" className="icon" aria-label="Next lane" disabled={place.position === place.total} onClick={() => step(1)}><ChevronRight aria-hidden="true" /></button>
      <span className={state?.closed ? 'tag tag-work' : 'tag'}>{state?.closed ? 'Closed' : laneRule(lane.allowedClasses)}</span>
    </div>
    <dl className="facts">
      <Fact name="Mean speed" value={mph(state?.meanSpeedMps)} unit="mph" />
      <Fact name="Limit" value={mph(lane.speedLimitMps)} unit="mph" />
      <Fact name="Queued" value={count(state?.queued)} unit="veh" />
      <Fact name="Density" value={state ? perMile(state.densityVehPerKm) : '–'} unit="veh/mi" />
      <Fact name="Occupancy" value={state ? `${Math.round(state.occupancy * 100)}%` : '–'} />
    </dl>
    <div className="panel-actions">
      <button type="button" onClick={() => go(other ? { kind: 'place', at: middleOf(lane) } : { kind: 'lane', laneId: lane.id })}><LocateFixed aria-hidden="true" />Center lane</button>
      <code>{lane.id}</code>
    </div>
  </section>
}
