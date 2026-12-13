import type { TrafficProfileInfo } from '@interstate/contracts'

export type TrafficClock = { hour: number | null; day: 'weekday' | 'weekend' | null }
const local = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', hourCycle: 'h23',
})

/** Demand is indexed by the simulation's New York clock, including DST. */
export function trafficClock(instant?: string): TrafficClock {
  if (!instant || !Number.isFinite(new Date(instant).getTime())) return { hour: null, day: null }
  const parts = local.formatToParts(new Date(instant))
  const weekday = parts.find(p => p.type === 'weekday')?.value
  return {
    hour: Number(parts.find(p => p.type === 'hour')?.value),
    day: weekday === 'Sat' || weekday === 'Sun' ? 'weekend' : 'weekday',
  }
}

export const hourLabel = (hour: number) => String(hour % 24).padStart(2, '0') + ':00'
export const number = (value: number) => Math.round(value).toLocaleString('en-US')
/** The only hours a profile covers, or null when it covers the whole day. Elsewhere a zero means unknown, not empty. */
export function coveredHours(profile: TrafficProfileInfo): number[] | null {
  const hours = profile.weekdayHourlyVehPerHour.flatMap((value, hour) => value > 0 ? [hour] : [])
  return profile.basis === 'illustrative' && hours.length > 0 && hours.length < 24
    && profile.weekendHourlyVehPerHour.every(value => value === 0) ? hours : null
}
export function modeledHour(profile: TrafficProfileInfo, clock: TrafficClock): number | null {
  if (clock.hour === null || clock.day === null) return null
  const covered = coveredHours(profile)
  if (covered && !(clock.day === 'weekday' && covered.includes(clock.hour))) return null
  return (clock.day === 'weekday' ? profile.weekdayHourlyVehPerHour : profile.weekendHourlyVehPerHour)[clock.hour] ?? null
}

export function profilePaths(weekday: number[], weekend: number[]) {
  const max = Math.max(1, ...weekday, ...weekend)
  const x = (hour: number) => 45 + hour * 292 / 23
  const y = (value: number) => 102 - value / max * 76
  const line = (values: number[]) => values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(2)} ${y(v).toFixed(2)}`).join(' ')
  return { weekday: line(weekday), weekend: line(weekend), max, x, y }
}
