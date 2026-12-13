import { useEffect } from 'react'
import { useThree } from '@react-three/fiber'
import { Raycaster, Vector2, Vector3, Mesh, type PerspectiveCamera } from 'three'
import { releaseOnPan } from './CameraRig'
import { useStage } from './context'
import { useViewStore } from '../render/view'
import { useControls } from '../render/controls'
import { useBuildStore } from '../build'
import { BuildPreview } from './build/BuildPreview'
import { pickBuildRoad } from './build/picking'

const VEHICLE_PX = 13

/** Click and hover handling. Cars win over the lane beneath them, with a forgiving hit area. */
export function Picker({ onLaneClick, onVehicleClick }: { onLaneClick(id: string): void; onVehicleClick(id: string): void }) {
  const { world, motion, live, twin } = useStage()
  const gl = useThree(s => s.gl), camera = useThree(s => s.camera)
  useEffect(() => {
    const el = gl.domElement, ray = new Raycaster(), v = new Vector3(), road = new Mesh(world.roads.asphalt)
    ;(road.material as { side?: number }).side = 2
    let down: { x: number; y: number; moved: boolean; button: number; pointerId: number } | null = null, queued = 0
    const at = (e: PointerEvent) => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height } }
    const roadAt = (p: ReturnType<typeof at>) => {
      ray.setFromCamera(new Vector2(p.x / p.w * 2 - 1, 1 - p.y / p.h * 2), camera)
      const hit = ray.intersectObject(road)[0]
      if (!hit?.face) return null
      const laneId = world.index.list[Math.round(world.roads.asphalt.attributes.aLane!.getX(hit.face.a))]?.id
      return laneId ? { laneId, point: hit.point, distance: hit.distance } : null
    }
    const building = () => !twin && useBuildStore.getState().active
    const buildAt = (p: ReturnType<typeof at>) => {
      const hit = roadAt(p)
      return pickBuildRoad(ray.ray, hit)
    }
    const vehicleAt = (p: ReturnType<typeof at>) => {
      let best: string | null = null, d = VEHICLE_PX
      const { fov } = camera as PerspectiveCamera
      for (const t of motion.tracks.values()) {
        if (t.leaving) continue
        v.set((t.pos.x + t.rear.x) / 2, t.pos.y + 1, (t.pos.z + t.rear.z) / 2).project(camera)
        if (v.z > 1) continue
        const q = Math.hypot((v.x + 1) / 2 * p.w - p.x, (1 - v.y) / 2 * p.h - p.y)
        // Up close in the city a bus is far larger than the hit area, so its body counts too.
        const body = world.street ? t.lengthM * .3 * p.h / (2 * Math.tan(fov * Math.PI / 360) * camera.position.distanceTo(v.set(t.pos.x, t.pos.y, t.pos.z))) : 0
        const miss = Math.max(0, q - body) + (body ? q * .01 : 0)
        if (miss < d) { d = miss; best = t.id }
      }
      return best
    }
    const blocked = () => !!useViewStore.getState().povVehicleId || useControls.getState().panelOpen
    const onDown = (e: PointerEvent) => {
      if (blocked()) return
      if (down) { down.moved = true; return } // A two-finger gesture is never a pick.
      cancelAnimationFrame(queued); queued = 0
      down = { x: e.clientX, y: e.clientY, moved: false, button: e.button, pointerId: e.pointerId }
    }
    const onMove = (e: PointerEvent) => {
      if (blocked()) { live.hoverLaneId = null; return }
      if (down) {
        if (e.pointerId !== down.pointerId) return
        if (!down.moved && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) {
          down.moved = true; live.hoverLaneId = null; el.style.cursor = 'grabbing'
          releaseOnPan(down.button, e.shiftKey || e.ctrlKey || e.metaKey)
          if (building()) useBuildStore.getState().setHover(null)
        }
        return
      }
      if (e.target !== el || queued || e.pointerType === 'touch') return
      queued = requestAnimationFrame(() => {
        queued = 0
        const p = at(e)
        if (building()) {
          const pick = buildAt(p)
          live.hoverLaneId = null
          useBuildStore.getState().setHover(pick)
          el.style.cursor = pick ? 'crosshair' : 'grab'
          return
        }
        const car = twin ? null : vehicleAt(p)
        live.hoverLaneId = car ? null : roadAt(p)?.laneId ?? null
        el.style.cursor = car || live.hoverLaneId ? 'pointer' : 'grab'
      })
    }
    const onUp = (e: PointerEvent) => {
      if (blocked()) { down = null; return }
      if (down && e.pointerId !== down.pointerId) return
      const click = down && !down.moved && down.button === 0 && e.type !== 'pointercancel'
      down = null; el.style.cursor = 'grab'
      if (!click) return
      const p = at(e)
      if (building()) { useBuildStore.getState().click(buildAt(p)); return }
      const car = twin ? null : vehicleAt(p)
      if (car) return onVehicleClick(car)
      const lane = roadAt(p)?.laneId
      if (lane) onLaneClick(lane)
    }
    const onLeave = () => {
      live.hoverLaneId = null
      if (building()) useBuildStore.getState().setHover(null)
    }
    el.style.cursor = 'grab'
    el.addEventListener('pointerdown', onDown); el.ownerDocument.addEventListener('pointermove', onMove)
    el.ownerDocument.addEventListener('pointerup', onUp); el.ownerDocument.addEventListener('pointercancel', onUp); el.addEventListener('pointerleave', onLeave)
    return () => {
      cancelAnimationFrame(queued)
      el.removeEventListener('pointerdown', onDown); el.ownerDocument.removeEventListener('pointermove', onMove)
      el.ownerDocument.removeEventListener('pointerup', onUp); el.ownerDocument.removeEventListener('pointercancel', onUp); el.removeEventListener('pointerleave', onLeave)
    }
  }, [gl, camera, world, motion, live, twin, onLaneClick, onVehicleClick])
  return twin ? null : <BuildPreview />
}
