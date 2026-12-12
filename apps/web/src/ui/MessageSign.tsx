import { useEffect, useMemo, useRef, useState } from 'react'
import type { RoadScene, SimulationEvent } from '@interstate/contracts'
import { useSimulationStore } from '../simulation'
import { useViewStore } from '../render/view'
import { COLUMNS, litDots, signLine } from './dotfont'
import { activeEvents, duration, eventLabel, placeOf } from './format'

const ON_SCREEN_MS = 7000
export function signMessage(event: SimulationEvent, scene: RoadScene): string[] {
  const road = placeOf(scene, event.affectedLaneIds[0])?.road.split('·')[0] ?? ''
  const last = event.type === 'AIRCRAFT_OBSTRUCTION' ? 'FICTIONAL EVENT'
    : event.type === 'HARD_BRAKE' ? 'EXPECT SUDDEN STOPS'
    : event.durationSec ? `${duration(event.durationSec)} - MERGE NOW` : 'MERGE NOW'
  return [eventLabel(event.type, scene), road, last].map(signLine)
}

export function DotBoard({ lines }: { lines: string[] }) {
  const lit = useMemo(() => lines.map((l, row) => litDots(l).map(([x, y]) => `M${x + .5} ${y + row * 10 + .5}h0`).join('')).join(''), [lines])
  const width = COLUMNS * 6, height = lines.length * 10 - 3
  return <svg viewBox={`-2 -2 ${width + 3} ${height + 4}`} role="img" aria-label={lines.filter(Boolean).join('. ')}>
    <defs><pattern id="unlit" width="1" height="1" patternUnits="userSpaceOnUse"><circle cx=".5" cy=".5" r=".3" fill="#2a261b" /></pattern></defs>
    <rect width={width} height={height} fill="url(#unlit)" />
    <path className="lit" d={lit} />
  </svg>
}

/** Announces an incident once the engine reports it, then gets out of the way. */
export function MessageSign() {
  const snapshot = useSimulationStore(s => s.snapshot)
  const scene = useSimulationStore(s => s.scene)
  const seen = useRef<{ session: string; ids: Set<string> } | null>(null)
  const [shown, setShown] = useState<{ id: string; lines: string[] } | null>(null)

  useEffect(() => {
    if (!snapshot || !scene) return
    const events = activeEvents(snapshot)
    // Incidents already running when the session opens are not news.
    if (seen.current?.session !== snapshot.scenarioId) {
      seen.current = { session: snapshot.scenarioId, ids: new Set(events.map(e => e.id)) }
      setShown(null)
      return
    }
    const known = seen.current.ids
    const fresh = events.filter(e => !known.has(e.id)).at(-1)
    events.forEach(e => known.add(e.id))
    if (!fresh) return
    setShown({ id: fresh.id, lines: signMessage(fresh, scene) })
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!still && fresh.type !== 'HARD_BRAKE' && fresh.type !== 'LANE_CLOSURE')
      useViewStore.getState().go({ kind: 'lane', laneId: fresh.affectedLaneIds[0] })
  }, [snapshot, scene])

  useEffect(() => {
    if (!shown) return
    const timer = setTimeout(() => setShown(null), ON_SCREEN_MS)
    return () => clearTimeout(timer)
  }, [shown])

  return <div aria-live="assertive">{shown && <div className="message-sign" key={shown.id}><DotBoard lines={shown.lines} /></div>}</div>
}
