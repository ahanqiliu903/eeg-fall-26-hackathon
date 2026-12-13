import { useEffect, useRef, useState } from 'react'
import { Car, Construction, Eraser, OctagonAlert, Plane, TreePine, Truck, Zap, type LucideIcon } from 'lucide-react'
import type { RoadScene } from '@interstate/contracts'
import { useSimulationStore } from '../simulation'
import { isCarRollover, traitsOf } from '../render/traits'
import { clearAll, dropMouseFocus, incident, useControl, type Incident } from './control'
import { useTwinStore } from './compare/twin'
import { useEvening } from './fifth/streets'
import { activeEvents, eventLabel, placeOf } from './format'

const ACTIONS: { type: Incident; label: string; icon: LucideIcon }[] = [
  { type: 'LANE_CLOSURE', label: 'Close lane', icon: Construction },
  { type: 'TRUCK_ROLLOVER', label: 'Truck rollover', icon: Truck },
  { type: 'HARD_BRAKE', label: 'Hard brake', icon: OctagonAlert },
]
const CHAOS: { type: Incident; label: string; hint: string; icon: LucideIcon }[] = [
  { type: 'FALLEN_TREE', label: 'Fallen tree', hint: 'Blocks the lane', icon: TreePine },
  { type: 'AIRCRAFT_OBSTRUCTION', label: 'Aircraft on roadway', hint: 'Fictional. Blocks the lane', icon: Plane },
]
const CLOSURES = [[300, '5 min'], [900, '15 min'], [1800, '30 min'], [3600, '1 hour'], [7200, '2 hours']] as const
const BRAKES = [[3, '3 s'], [5, '5 s'], [10, '10 s'], [30, '30 s']] as const

function Hint() {
  const { armed, note, compare } = useControl()
  const scene = useSimulationStore(s => s.scene)
  const both = useEvening() !== null && compare === 'on', leftLaneId = useTwinStore(s => s.selectedLaneId)
  const laneId = useSimulationStore(s => s.selectedLaneId) ?? (both ? leftLaneId : null)
  const vehicleId = useSimulationStore(s => s.selectedVehicleId)
  const place = scene && laneId ? placeOf(scene, laneId) : null
  const text = armed === 'HARD_BRAKE' ? 'Click a vehicle to brake it. Esc cancels.'
    : armed ? 'Click a lane to place it. Esc cancels.'
    : note ? note.text
    : place ? both ? `Target: lane ${place.position} of ${place.road}, on both streets` : `Target: ${place.road}, lane ${place.position} of ${place.total}`
    : vehicleId ? 'Target: selected vehicle. Lane incidents use its lane.'
    : both ? 'Pick an action. It happens on both streets.'
    : 'Pick an action, or select a lane or vehicle first.'
  return <p className="dock-hint" role="status" data-state={armed ? 'armed' : note?.state}>{text}</p>
}

/** Incidents that make sense on this road: no aircraft without a runway, no truck where trucks are banned. */
export function actionsFor(scene: RoadScene | null) {
  return {
    main: ACTIONS.map(a => scene && isCarRollover(a.type, scene) ? { ...a, label: eventLabel(a.type, scene), icon: Car } : a),
    chaos: CHAOS.filter(c => c.type !== 'AIRCRAFT_OBSTRUCTION' || !scene || traitsOf(scene).airfield),
  }
}

export function Dock() {
  const scene = useSimulationStore(s => s.scene)
  const actions = actionsFor(scene)
  const connected = useSimulationStore(s => s.status === 'connected')
  const snapshot = useSimulationStore(s => s.snapshot)
  const laneId = useSimulationStore(s => s.selectedLaneId)
  const vehicleId = useSimulationStore(s => s.selectedVehicleId)
  const { armed, note, closureSec, brakeSec, compare, eventsOpen, warming } = useControl()
  const [chaos, setChaos] = useState(false)
  const menu = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!chaos) return
    const outside = (e: PointerEvent) => { if (!menu.current?.contains(e.target as Node)) setChaos(false) }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setChaos(false)
      menu.current?.querySelector('button')?.focus()
    }
    addEventListener('pointerdown', outside)
    addEventListener('keydown', escape, true)
    return () => { removeEventListener('pointerdown', outside); removeEventListener('keydown', escape, true) }
  }, [chaos])

  if (!eventsOpen) return null
  const busy = !connected || note?.state === 'pending' || compare === 'starting' || !!warming
  const closed = !!laneId && !!snapshot?.laneState.find(l => l.laneId === laneId)?.closed
  const braking = armed === 'HARD_BRAKE' || !!vehicleId
  const events = activeEvents(snapshot)
  const chaosArmed = actions.chaos.some(c => c.type === armed)

  return <section className="dock" aria-label="Incidents">
    <Hint />
    <div className="sign dock-row">
      {actions.main.map(({ type, label, icon: Icon }) => <button key={type} type="button" className="action" aria-pressed={armed === type}
        disabled={busy || (type === 'LANE_CLOSURE' && closed)} title={type === 'LANE_CLOSURE' && closed ? 'This lane is already closed' : undefined}
        onClick={() => incident(type)}><Icon aria-hidden="true" /><span>{label}</span></button>)}
      <div className="chaos" ref={menu}>
        <button type="button" className="action" aria-expanded={chaos} aria-pressed={chaosArmed} disabled={busy} onClick={() => setChaos(!chaos)}>
          <Zap aria-hidden="true" /><span>Chaos</span></button>
        {chaos && <div className="sign chaos-menu">
          {actions.chaos.map(({ type, label, hint, icon: Icon }) => <button key={type} type="button" disabled={busy}
            onClick={() => { setChaos(false); incident(type) }}><Icon aria-hidden="true" /><span><b>{label}</b><small>{hint}</small></span></button>)}
        </div>}
      </div>
      {armed !== 'HARD_BRAKE' && <label className="lasts">Lasts
        <select value={closureSec} onChange={e => { useControl.setState({ closureSec: Number(e.target.value) }); dropMouseFocus(e.target) }}>{CLOSURES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
      </label>}
      {braking && <label className="lasts">Brake for
        <select value={brakeSec} onChange={e => { useControl.setState({ brakeSec: Number(e.target.value) }); dropMouseFocus(e.target) }}>{BRAKES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
      </label>}
      <button type="button" className="action" disabled={busy || !events.length} onClick={() => void clearAll()}><Eraser aria-hidden="true" /><span>Clear all</span></button>
    </div>
  </section>
}
