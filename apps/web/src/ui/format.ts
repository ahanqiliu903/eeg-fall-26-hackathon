import type { RoadScene, SimulationEvent, SimulationSnapshot } from '@interstate/contracts'
import { isCarRollover } from '../render/traits'

// Everything here is in New York time, which covers every road, whatever the viewer's browser is set to.
const ZONE = 'America/New_York'
const part = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-US', { timeZone: ZONE, ...options })
const dateFormat = part({ weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
const timeFormat = part({ hour: 'numeric', minute: '2-digit' })
const preciseFormat = part({ hour: 'numeric', minute: '2-digit', second: '2-digit' })
const offsetFormat = part({ timeZoneName: 'longOffset' })

export const NO_VALUE = '–'
export const formatDate = (iso: string) => dateFormat.format(new Date(iso))
export const formatTime = (iso: string) => timeFormat.format(new Date(iso))
export const formatPreciseTime = (iso: string) => preciseFormat.format(new Date(iso))

/** Clock time of a simulation second, anchored to a confirmed snapshot. */
export const timeAt = (snapshot: SimulationSnapshot, simSec: number) =>
  formatPreciseTime(new Date(Date.parse(snapshot.simTimeISO) + (simSec - snapshot.simSec) * 1000).toISOString())

function offsetOf(at: Date): string {
  const name = offsetFormat.formatToParts(at).find(p => p.type === 'timeZoneName')?.value ?? ''
  return name.replace('GMT', '') || '+00:00'
}

/** Local wall-clock date and time to an offset-aware instant. Null when not a real date. */
export function toInstant(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null
  const guess = new Date(`${date}T${time}:00-05:00`)
  if (Number.isNaN(guess.getTime()) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) return null
  return `${date}T${time}:00${offsetOf(guess)}`
}

const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
export const count = (n: number | null | undefined) => n == null ? NO_VALUE : whole.format(n)
export const mph = (mps: number | null | undefined) => mps == null ? NO_VALUE : whole.format(mps * 2.236936)
export const perMile = (perKm: number) => whole.format(perKm * 1.609344)

/** 45 s, 12 min 5 s, 1 h 30 min */
export function duration(seconds: number | null | undefined): string {
  if (seconds == null) return NO_VALUE
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return `${s} s`
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), rest = s % 60
  if (h) return m ? `${h} h ${m} min` : `${h} h`
  return rest ? `${m} min ${rest} s` : `${m} min`
}

export const EVENT_LABEL: Record<SimulationEvent['type'], string> = {
  LANE_CLOSURE: 'Lane closed',
  TRUCK_ROLLOVER: 'Truck rollover',
  HARD_BRAKE: 'Hard brake',
  FALLEN_TREE: 'Fallen tree',
  AIRCRAFT_OBSTRUCTION: 'Aircraft on roadway',
  CLEAR: 'Cleared',
}
/** The event's name on this road. Where trucks are banned, the vehicle that overturned is a car. */
export const eventLabel = (type: SimulationEvent['type'], scene: RoadScene | null) =>
  scene && isCarRollover(type, scene) ? 'Overturned car' : EVENT_LABEL[type]

/** Events the engine still reports as running at this snapshot. Zero duration means until cleared. */
export const activeEvents = (snapshot: SimulationSnapshot | null): SimulationEvent[] =>
  snapshot?.events.filter(e => e.type !== 'CLEAR' &&
    (e.durationSec === 0 || e.startSimTime + e.durationSec > snapshot.simSec)) ?? []

export interface LanePlace { road: string; position: number; total: number; laneIds: string[] }
export const NEW_ROAD = 'New road'
export function placeOf(scene: RoadScene, laneId: string): LanePlace | null {
  const segment = scene.roadSegments.find(s => s.laneIds.includes(laneId))
  if (!segment) return null
  return {
    // A road drawn by a player has no name of its own, only its id.
    road: segment.name === segment.id ? NEW_ROAD : segment.name, position: segment.laneIds.indexOf(laneId) + 1,
    total: segment.laneIds.length, laneIds: segment.laneIds,
  }
}

/** One entry per road name, pointing at the first lane of its longest segment. */
export function roadIndex(scene: RoadScene): { name: string; laneId: string }[] {
  const lanes = new Map(scene.lanes.map(l => [l.id, l]))
  const best = new Map<string, { laneId: string; length: number }>()
  for (const segment of scene.roadSegments) {
    if (segment.id.startsWith(':')) continue // inside a junction, so not a road anybody looks for
    const lane = lanes.get(segment.laneIds[0]), name = segment.name === segment.id ? NEW_ROAD : segment.name
    if (lane && lane.lengthM > (best.get(name)?.length ?? 0))
      best.set(name, { laneId: lane.id, length: lane.lengthM })
  }
  return [...best].map(([name, b]) => ({ name, laneId: b.laneId })).sort((a, b) => a.name.localeCompare(b.name))
}
