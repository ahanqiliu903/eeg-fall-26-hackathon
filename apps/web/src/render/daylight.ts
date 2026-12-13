import { Color, MathUtils, Vector3 } from 'three'

/** Hours after local midnight, read from the snapshot's own offset-aware clock. */
export function localHour(iso: string): number {
  const m = /T(\d\d):(\d\d):(\d\d)/.exec(iso)
  return m ? Number(m[1]) + Number(m[2]) / 60 + Number(m[3]) / 3600 : 12
}

/** Clock time moved to where the December day below has the same light, from the sunrise and sunset of the date itself. */
export function seasonHour(iso: string, lat: number, lon: number): number {
  const h = localHour(iso), zone = /([+-]\d\d):(\d\d)$/.exec(iso), day = (Date.parse(iso.slice(0, 10)) - Date.parse(iso.slice(0, 4) + '-01-01')) / 864e5 + 1
  const tilt = -23.44 * MathUtils.DEG2RAD * Math.cos(2 * Math.PI * (day + 10) / 365), b = 2 * Math.PI * (day - 81) / 364
  const half = Math.acos(MathUtils.clamp(-Math.tan(lat * MathUtils.DEG2RAD) * Math.tan(tilt), -1, 1)) * MathUtils.RAD2DEG / 15
  const noon = 12 - lon / 15 + (zone ? Number(zone[1]) : 0) - (9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b)) / 60
  const rise = noon - half, set = noon + half
  if (h < rise) return Math.max(0, RISE + h - rise)
  return h > set ? Math.min(24, SET + h - set) : RISE + (SET - RISE) * (h - rise) / (set - rise)
}
const RISE = 7.17, SET = 16.5

interface Key { h: number; sky: string; sun: string; sunI: number; hemi: string; ground: string; hemiI: number; night: number }
// Mid-December light at Newark: sunrise about 07:10, sunset about 16:30.
const KEYS: Key[] = [
  { h: 0, sky: '#0f1a2b', sun: '#b4c3dc', sunI: 0.95, hemi: '#7685a0', ground: '#2b3038', hemiI: 1.15, night: 1 },
  { h: 5.9, sky: '#1b2c47', sun: '#b4c3dc', sunI: 0.9, hemi: '#7d8ca8', ground: '#2e333b', hemiI: 1.2, night: 1 },
  { h: 7.1, sky: '#d9a58c', sun: '#ffb37a', sunI: 2.3, hemi: '#c3c8de', ground: '#6b6a64', hemiI: 1.9, night: 0.4 },
  { h: 8.4, sky: '#c3d8e2', sun: '#ffe2b8', sunI: 2.7, hemi: '#cfe1ee', ground: '#77756a', hemiI: 1.9, night: 0 },
  { h: 12, sky: '#bdd9e8', sun: '#fff4dd', sunI: 3.1, hemi: '#d6e8f2', ground: '#858371', hemiI: 2, night: 0 },
  { h: 15.2, sky: '#cdd8dc', sun: '#ffe0ad', sunI: 2.8, hemi: '#d3dfe8', ground: '#7c7566', hemiI: 1.9, night: 0 },
  { h: 16.5, sky: '#e0a07c', sun: '#ff9d5c', sunI: 2.3, hemi: '#c8bcd2', ground: '#6a625a', hemiI: 1.8, night: 0.5 },
  { h: 17.7, sky: '#1b2942', sun: '#b4c3dc', sunI: 0.9, hemi: '#7d8ca8', ground: '#2e333b', hemiI: 1.2, night: 1 },
  { h: 24, sky: '#0f1a2b', sun: '#b4c3dc', sunI: 0.95, hemi: '#7685a0', ground: '#2b3038', hemiI: 1.15, night: 1 },
]
export interface Daylight { sky: Color; sun: Color; sunI: number; hemi: Color; ground: Color; hemiI: number; night: number; dir: Vector3 }
export const newDaylight = (): Daylight => ({
  sky: new Color(), sun: new Color(), sunI: 0, hemi: new Color(), ground: new Color(), hemiI: 0, night: 0, dir: new Vector3(),
})
const cols = KEYS.map(k => ({ sky: new Color(k.sky), sun: new Color(k.sun), hemi: new Color(k.hemi), ground: new Color(k.ground) }))

export function daylightAt(hour: number, out: Daylight): Daylight {
  let i = 1
  while (i < KEYS.length - 1 && KEYS[i]!.h < hour) i++
  const a = KEYS[i - 1]!, b = KEYS[i]!, t = MathUtils.smoothstep(hour, a.h, b.h)
  for (const k of ['sky', 'sun', 'hemi', 'ground'] as const) out[k].lerpColors(cols[i - 1]![k], cols[i]![k], t)
  out.sunI = MathUtils.lerp(a.sunI, b.sunI, t)
  out.hemiI = MathUtils.lerp(a.hemiI, b.hemiI, t)
  out.night = MathUtils.lerp(a.night, b.night, t)
  // East to west by day. Height is floored so shadows stay readable, and the moon holds still.
  const day = MathUtils.clamp((hour - 7) / 9.6, 0, 1), moon = MathUtils.smoothstep(out.night, 0.5, 1)
  const az = MathUtils.lerp(-1, 1, day) * 1.05, high = 0.42 + 0.5 * Math.sin(day * Math.PI)
  out.dir.set(-Math.sin(az), high, Math.cos(az) * 0.8).normalize()
    .lerp(new Vector3(0.45, 0.85, 0.3), moon).normalize()
  return out
}
