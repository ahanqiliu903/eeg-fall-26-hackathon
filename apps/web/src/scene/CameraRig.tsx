import { useCallback, useEffect, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { MapControls } from '@react-three/drei'
import { MathUtils, MOUSE, TOUCH, Vector3, type PerspectiveCamera } from 'three'
import type { MapControls as Controls } from 'three-stdlib'
import { samplePath } from '../render/lanes'
import { useViewStore } from '../render/view'
import { useControls } from '../render/controls'
import { vehiclePov } from '../render/pov'
import { CameraKeys } from './cameraKeys'
import { reducedMotion, useStage } from './context'

// Both universes follow one pose. Whichever viewport the user last touched writes it.
const shared = { pos: new Vector3(), target: new Vector3(), owner: null as object | null, set: false, map: '' }

const MOUSE_BUTTONS = { LEFT: MOUSE.PAN, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.ROTATE }
const TOUCH_ACTIONS = { ONE: TOUCH.PAN, TWO: TOUCH.DOLLY_ROTATE }

/** How the camera behaves on highways, and at the scale of two city blocks. Distances are metres from the point looked at. */
const HIGHWAY = { closest: 22, farthest: 3600, lowest: 76, near: .6, lane: 260, vehicle: 130, fog: [2300, 1.6, 5200, 2.6], edge: 0 }
const CITY = { closest: 5, farthest: 620, lowest: 86, near: .2, lane: 60, vehicle: 34, fog: [420, 1.5, 1500, 3], edge: 12 }
const HOME = { dist: 900, tilt: 57, yaw: 24 } // degrees; tilt 0 looks straight down
const spherical = (target: Vector3, dist: number, tiltDeg: number, yawDeg: number) => {
  const t = tiltDeg * MathUtils.DEG2RAD, y = yawDeg * MathUtils.DEG2RAD
  return new Vector3(Math.sin(t) * Math.sin(y), Math.cos(t), Math.sin(t) * Math.cos(y)).multiplyScalar(dist).add(target)
}

export function CameraRig({ map }: { map: string }) {
  const { world, motion, live, twin } = useStage()
  const scale = world.street ? CITY : HIGHWAY
  const camera = useThree(s => s.camera) as PerspectiveCamera
  const controls = useRef<Controls>(null)
  const me = useRef({}).current
  const tween = useRef<{ p0: Vector3; t0: Vector3; p1: Vector3; t1: Vector3; at: number; ms: number } | null>(null)
  const heading = useRef(999)
  const povId = useViewStore(s => s.povVehicleId)
  const panSensitivity = useControls(s => s.panSensitivity)
  const orbitSensitivity = useControls(s => s.orbitSensitivity)
  const zoomSensitivity = useControls(s => s.zoomSensitivity)
  const invertScroll = useControls(s => s.invertScroll)
  const panelOpen = useControls(s => s.panelOpen)
  const originalFov = useRef(camera.fov)
  const wasPov = useRef(false)
  const povEye = useRef(new Vector3()).current
  const povTarget = useRef(new Vector3()).current
  const [keys] = useState(() => new CameraKeys(pans => {
    shared.owner = me
    tween.current = null
    if (pans) useViewStore.getState().setTracking(false) // turning keeps following the vehicle
  }))

  const homePose = () => {
    if (world.view) { // narrow windows back away so the opening view still fits
      const target = new Vector3(...world.view.target)
      return { target, pos: new Vector3(...world.view.eye).sub(target).multiplyScalar(Math.max(1, 1.5 / Math.max(.6, camera.aspect))).add(target) }
    }
    const target = new Vector3(world.roads.home.x, 0, world.roads.home.z)
    return { target, pos: spherical(target, HOME.dist * Math.max(1, 1.25 / Math.max(.6, camera.aspect)), HOME.tilt, HOME.yaw) }
  }
  useEffect(() => {
    const arriving = shared.map !== map, home = !shared.set || (!twin && (arriving || useViewStore.getState().opening))
    if (!twin && arriving && useViewStore.getState().povVehicleId) useViewStore.getState().exitPov()
    if (home) {
      const { target, pos } = homePose()
      shared.pos.copy(pos); shared.target.copy(target); shared.set = true; shared.owner = me
    }
    camera.position.copy(shared.pos)
    controls.current?.target.copy(shared.target)
    controls.current?.update()
    // Arriving at a map with its own opening view, glide down into it.
    if (!twin && world.view && arriving && !reducedMotion()) {
      const { target, pos } = homePose(), off = pos.clone().sub(target)
      camera.position.copy(off.clone().applyAxisAngle(new Vector3(0, 1, 0), -.55).multiplyScalar(1.5)).add(target)
      tween.current = { p0: camera.position.clone(), t0: target.clone(), p1: pos, t1: target, at: performance.now() + 500, ms: 4200 }
    }
    if (!twin) { shared.map = map; useViewStore.setState({ opening: false }) }
    // Rebuilding or retesting the same map changes `world` but not the pose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [world, map])

  const startManualMove = useCallback(() => {
    shared.owner = me
    tween.current = null
    keys.cancelTurn()
    if (useViewStore.getState().tracking) pan.armed = true
  }, [me, keys])

  // One listener for both viewports. The twin follows the shared pose.
  useEffect(() => twin ? undefined : keys.listen(), [twin, keys])

  const fly = (pos: Vector3, target: Vector3) => {
    const c = controls.current
    if (!c) return
    shared.owner = me
    keys.cancelTurn()
    tween.current = { p0: camera.position.clone(), t0: c.target.clone(), p1: pos, t1: target, at: performance.now(), ms: reducedMotion() ? 0 : 850 }
  }
  useEffect(() => {
    if (twin) return // the primary viewport carries out requests; the twin follows the shared pose
    return useViewStore.subscribe((now, before) => {
      const c = controls.current
      if (!c || !now.move || now.move === before.move) return
      // Leaving a driver's seat, distance and angle come from the overview before it, not from the road.
      const from = wasPov.current ? shared : { pos: camera.position, target: c.target }
      const m = now.move, off = from.pos.clone().sub(from.target), dist = off.length()
      const near = (at: Vector3, d: number) => fly(off.clone().setLength(d).add(at), at)
      if (m.kind === 'north') keys.faceNorth(camera.position, c.target)
      else if (m.kind === 'home') { const h = homePose(); fly(h.pos, h.target) }
      else if (m.kind === 'top') {
        const level = Math.acos(MathUtils.clamp(off.y / dist, -1, 1)) < .08
        const yaw = Math.atan2(off.x, off.z) * MathUtils.RAD2DEG
        fly(spherical(from.target, dist, level ? HOME.tilt : .5, level ? HOME.yaw : yaw * 0), from.target.clone())
      } else if (m.kind === 'zoom') near(from.target.clone(), MathUtils.clamp(dist * m.factor, scale.closest, c.maxDistance))
      else if (m.kind === 'lane') {
        const p = world.index.byId.get(m.laneId)
        if (p) { const s = samplePath(p, p.length / 2); near(new Vector3(s.x, s.y, s.z), Math.min(dist, scale.lane)) }
      } else if (m.kind === 'place') near(new Vector3(...m.at), Math.min(dist, scale.lane))
      else {
        const t = motion.tracks.get(m.vehicleId)
        if (t) near(new Vector3(t.pos.x, t.pos.y, t.pos.z), Math.min(dist, scale.vehicle))
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [world, twin])

  const step = useRef(new Vector3()).current
  useFrame(({ scene }, dt) => {
    const c = controls.current
    if (!c) return
    if (import.meta.env.DEV && !twin) {
      const probe = window as unknown as { __interstate?: Record<string, unknown> }
      Object.assign(probe.__interstate ??= {}, { cameraTarget: c.target })
    }
    const view = useViewStore.getState()
    if (!twin && view.povVehicleId) {
      motion.advance(performance.now())
      const vehicle = motion.tracks.get(view.povVehicleId)
      if (!vehicle || vehicle.leaving || live.selectedVehicleId !== view.povVehicleId) view.exitPov()
      else {
        if (!wasPov.current) originalFov.current = camera.fov
        wasPov.current = true
        shared.owner = me
        tween.current = null
        keys.clear()
        vehiclePov(vehicle, povEye, povTarget)
        // MapControls also updates in Drei's frame loop while disabled. Its
        // ordinary overhead-angle constraints must be relaxed for a road view.
        c.minDistance = 0
        c.maxPolarAngle = Math.PI
        c.enableDamping = false
        camera.position.copy(povEye)
        c.target.copy(povTarget)
        c.update()
        camera.position.copy(povEye)
        camera.lookAt(povTarget)
        camera.near = .08
        camera.far = 12000
        camera.fov = 74
        camera.updateProjectionMatrix()
        const deg = (Math.atan2(povTarget.x-povEye.x, povEye.z-povTarget.z)*MathUtils.RAD2DEG+360)%360
        if (Math.abs(deg-heading.current)>.5) {
          heading.current=deg; useViewStore.setState({headingDeg:Math.round(deg)})
        }
        // Keep shared's overview pose intact so the comparison stays readable.
        return
      }
    }
    if (wasPov.current) {
      wasPov.current = false
      camera.fov = originalFov.current
      c.minDistance = scale.closest
      c.maxPolarAngle = scale.lowest * MathUtils.DEG2RAD
      c.enableDamping = !reducedMotion()
      camera.updateProjectionMatrix()
    }
    const t = tween.current
    if (t) {
      const u = t.ms ? MathUtils.clamp((performance.now() - t.at) / t.ms, 0, 1) : 1, k = 1 - (1 - u) ** 4
      camera.position.lerpVectors(t.p0, t.p1, k); c.target.lerpVectors(t.t0, t.t1, k)
      if (u >= 1) tween.current = null
    } else if (shared.owner !== me) {
      camera.position.copy(shared.pos); c.target.copy(shared.target)
    }
    if (!twin) keys.step(camera.position, c.target, Math.min(dt, .1), reducedMotion(), scale.lowest * MathUtils.DEG2RAD)
    if (!twin && view.tracking && live.selectedVehicleId) {
      const car = motion.tracks.get(live.selectedVehicleId)
      if (car && !car.leaving) {
        // Follow by shifting camera and target together, which leaves zoom and orbit to the user.
        step.set(car.pos.x, car.pos.y, car.pos.z).sub(c.target).multiplyScalar(1 - Math.exp(-dt * 9))
        c.target.add(step); camera.position.add(step)
        shared.owner = me
      } else view.setTracking(false)
    }
    // Stop at the map edge. Moving the camera along with the target keeps the angle.
    // Only the viewport being moved decides, since two designs can end in different places.
    if (shared.owner === me) {
      step.copy(c.target)
      c.target.x = MathUtils.clamp(c.target.x, world.index.min[0] - scale.edge, world.index.max[0] + scale.edge)
      c.target.z = MathUtils.clamp(c.target.z, world.index.min[1] - scale.edge, world.index.max[1] + scale.edge)
      camera.position.add(step.subVectors(c.target, step))
    }
    c.update()
    if (shared.owner === me) { shared.pos.copy(camera.position); shared.target.copy(c.target) }
    // Depth precision follows zoom, so painted lines do not flicker from far away.
    const dist = camera.position.distanceTo(c.target), near = Math.max(scale.near, dist * .06)
    if (Math.abs(near - camera.near) > near * .1) { camera.near = near; camera.far = 9000 + dist * 4; camera.updateProjectionMatrix() }
    if (scene.fog && 'near' in scene.fog) { scene.fog.near = scale.fog[0]! + dist * scale.fog[1]!; scene.fog.far = scale.fog[2]! + dist * scale.fog[3]! }
    if (!twin) {
      const deg = (Math.atan2(c.target.x - camera.position.x, camera.position.z - c.target.z) * MathUtils.RAD2DEG + 360) % 360
      if (Math.abs(deg - heading.current) > .5) { heading.current = deg; useViewStore.setState({ headingDeg: Math.round(deg) }) }
    }
  }, -2)

  // Keep listener callbacks stable. Snapshot updates must not dispose controls
  // while the user is dragging or scrolling.
  return <MapControls ref={controls} makeDefault enabled={!povId && !panelOpen} enablePan enableZoom enableRotate
    panSpeed={panSensitivity} rotateSpeed={orbitSensitivity}
    mouseButtons={MOUSE_BUTTONS} touches={TOUCH_ACTIONS} screenSpacePanning={false}
    enableDamping={!reducedMotion()} dampingFactor={.12} zoomSpeed={.9 * zoomSensitivity * (invertScroll ? -1 : 1)}
    minDistance={scale.closest} maxDistance={scale.farthest} minPolarAngle={0} maxPolarAngle={scale.lowest * MathUtils.DEG2RAD}
    onStart={startManualMove} />
}
const pan = { armed: false }
/** A drag that pans (not an orbit or zoom) releases the followed vehicle. */
export function releaseOnPan(button: number, shift: boolean) {
  if (pan.armed && button === 0 && !shift) useViewStore.getState().setTracking(false)
  pan.armed = false
}
