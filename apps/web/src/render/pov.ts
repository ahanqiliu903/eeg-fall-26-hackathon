import { Vector3 } from 'three'
import type { Track } from './motion'

/** Driver eye and road-facing target derived only from the displayed vehicle. */
export function vehiclePov(track: Pick<Track, 'pos' | 'rear' | 'lengthM' | 'kind'>,
                           eye = new Vector3(), target = new Vector3()) {
  const { pos, rear, lengthM, kind } = track
  let dx = pos.x - rear.x, dy = pos.y - rear.y, dz = pos.z - rear.z
  let span = Math.hypot(dx, dy, dz)
  if (span < .01) { dx = pos.dx; dy = pos.dy; dz = pos.dz; span = Math.hypot(dx, dy, dz) || 1 }
  dx /= span; dy /= span; dz /= span
  const setback = Math.min(lengthM * (kind === 'bus' ? .12 : .38), 2.8)
  const height = kind === 'truck' ? 2.5 : kind === 'bus' ? 2.1 : 1.55
  eye.set(pos.x - dx * setback, pos.y - dy * setback + height, pos.z - dz * setback)
  target.set(eye.x + dx * 36, eye.y + dy * 36, eye.z + dz * 36)
  return { eye, target }
}
