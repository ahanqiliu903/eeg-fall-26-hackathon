import { MathUtils, type Vector3 } from 'three'
import { actionForCode, useControls } from '../render/controls'
import { useViewStore } from '../render/view'

// Keyboard camera. Arrows turn and tilt the view, WASD moves across the map.
const AXES: Record<string, [axis: 'turn' | 'tilt' | 'right' | 'ahead', sign: 1 | -1]> = {
  rotateRight: ['turn', 1], rotateLeft: ['turn', -1], tiltUp: ['tilt', 1], tiltDown: ['tilt', -1],
  panRight: ['right', 1], panLeft: ['right', -1], panForward: ['ahead', 1], panBackward: ['ahead', -1],
}
const TURN = 85 * MathUtils.DEG2RAD, TILT = 45 * MathUtils.DEG2RAD, PAN = .75 // per second; panning scales with distance
const MIN_TILT = .5 * MathUtils.DEG2RAD, MAX_TILT = 76 * MathUtils.DEG2RAD
// Sliders, menus and road choices use these keys themselves.
const OWN_KEYS = 'input, select, textarea, [contenteditable="true"]'

/** Orbit `pos` about `target`. A positive turn faces further clockwise; a positive tilt looks toward the horizon. */
export function orbit(pos: Vector3, target: Vector3, turn: number, tilt: number, lowest = MAX_TILT): void {
  const x = pos.x - target.x, y = pos.y - target.y, z = pos.z - target.z, r = Math.hypot(x, y, z)
  if (!r) return
  const yaw = Math.atan2(x, z) - turn, was = Math.acos(MathUtils.clamp(y / r, -1, 1))
  const polar = tilt ? MathUtils.clamp(was + tilt, MIN_TILT, lowest) : was
  pos.set(target.x + r * Math.sin(polar) * Math.sin(yaw), target.y + r * Math.cos(polar), target.z + r * Math.sin(polar) * Math.cos(yaw))
}

export class CameraKeys {
  private held = new Set<string>()
  private speed = { turn: 0, tilt: 0, right: 0, ahead: 0 }
  /** Turn still to make after a compass click, in radians. */
  private owed = 0

  constructor(private onMove: (pans: boolean) => void) {}

  listen(): () => void {
    const down = (e: KeyboardEvent) => {
      if (useControls.getState().panelOpen || useViewStore.getState().povVehicleId) return
      const action = actionForCode(e.code)
      const axis = action ? AXES[action] : undefined
      if (!axis || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.target instanceof Element && e.target.closest(OWN_KEYS)) return
      e.preventDefault()
      this.owed = 0
      this.held.add(e.code)
      this.onMove(axis[0] === 'right' || axis[0] === 'ahead')
    }
    // macOS sends no keyup for a key released while Command is down.
    const up = (e: KeyboardEvent) => { if (e.key === 'Meta') this.held.clear(); else this.held.delete(e.code) }
    const drop = () => this.held.clear()
    addEventListener('keydown', down); addEventListener('keyup', up); addEventListener('blur', drop)
    return () => { drop(); removeEventListener('keydown', down); removeEventListener('keyup', up); removeEventListener('blur', drop) }
  }

  clear(): void { this.held.clear(); this.speed = {turn:0,tilt:0,right:0,ahead:0}; this.owed = 0 }

  /** Swing the short way round until the camera faces north. */
  faceNorth(pos: Vector3, target: Vector3): void {
    this.speed.turn = 0 // or the rest of a turn just made would carry it past north
    this.owed = Math.atan2(pos.x - target.x, pos.z - target.z)
    this.onMove(false)
  }
  cancelTurn(): void { this.owed = 0 }

  step(pos: Vector3, target: Vector3, dt: number, instant: boolean, lowest?: number): void {
    const settings = useControls.getState()
    if (settings.panelOpen || useViewStore.getState().povVehicleId) { this.clear(); return }
    const want = { turn: 0, tilt: 0, right: 0, ahead: 0 }, s = this.speed
    for (const code of this.held) { const action = actionForCode(code); const axis = action && AXES[action]; if (axis) want[axis[0]] += axis[1] }
    const ease = instant ? 1 : 1 - Math.exp(-dt * 14)
    for (const axis of ['turn', 'tilt', 'right', 'ahead'] as const) {
      s[axis] += (want[axis] - s[axis]) * ease
      if (!want[axis] && Math.abs(s[axis]) < .01) s[axis] = 0
    }
    let turn = s.turn * TURN * settings.orbitSensitivity * dt
    if (this.owed) {
      const part = instant || Math.abs(this.owed) < .002 ? this.owed : this.owed * (1 - Math.exp(-dt * 7))
      this.owed -= part; turn += part
    }
    if (turn || s.tilt) orbit(pos, target, turn, s.tilt * TILT * settings.orbitSensitivity * dt, lowest)
    if (s.right || s.ahead) {
      const x = target.x - pos.x, z = target.z - pos.z, flat = Math.hypot(x, z) || 1
      const reach = pos.distanceTo(target) * PAN * settings.panSensitivity * dt
      const dx = (x * s.ahead - z * s.right) / flat * reach, dz = (z * s.ahead + x * s.right) / flat * reach
      pos.x += dx; target.x += dx; pos.z += dz; target.z += dz
    }
  }
}
