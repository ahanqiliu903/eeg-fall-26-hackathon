import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, type InstancedMesh, type Mesh } from 'three'
import { CITY_MODELS, MODELS, ROAD_MODELS, cityModelFor, modelFor, type ModelKey } from '../render/vehicles'
import { beam, glow } from '../render/textures'
import { useStage } from './context'
import { useViewStore } from '../render/view'

const CAP = 5000 // wire limit for vehicles in one snapshot
const KEYS = Object.keys(MODELS) as ModelKey[]
const paints = Object.fromEntries(KEYS.map(k => [k, MODELS[k].paints.map(p => new Color(p))])) as Record<ModelKey, Color[]>

/** Flat unit quad: x runs 0..1 along travel, z spans -0.5..0.5. */
function flatQuad() {
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, .5, 1, 0, .5, 1, 0, -.5, 0, 0, -.5]), 3))
  g.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2))
  g.setIndex([0, 1, 2, 0, 2, 3])
  return g
}
function place(a: Float32Array, i: number, x: number, y: number, z: number, fx: number, fy: number, fz: number, sx: number, sy: number, sz: number) {
  const l = Math.hypot(fx, fz) || 1, rx = -fz / l, rz = fx / l // right = forward x up, flattened
  const ux = -fy * fx / l, uy = l, uz = -fy * fz / l, o = i * 16
  a[o] = fx * sx; a[o + 1] = fy * sx; a[o + 2] = fz * sx; a[o + 3] = 0
  a[o + 4] = ux * sy; a[o + 5] = uy * sy; a[o + 6] = uz * sy; a[o + 7] = 0
  a[o + 8] = rx * sz; a[o + 9] = 0; a[o + 10] = rz * sz; a[o + 11] = 0
  a[o + 12] = x; a[o + 13] = y; a[o + 14] = z; a[o + 15] = 1
}

export function Vehicles() {
  const { motion, live, env, twin, world } = useStage()
  const city = !!world.street, shown = city ? CITY_MODELS : ROAD_MODELS
  const bodies = useRef<Partial<Record<ModelKey, InstancedMesh | null>>>({})
  const beams = useRef<InstancedMesh>(null), tails = useRef<InstancedMesh>(null), trails = useRef<InstancedMesh>(null), ring = useRef<Mesh>(null)
  const quad = useMemo(flatQuad, [])
  const maps = useMemo(() => ({ beam: beam(), glow: glow() }), [])
  useEffect(() => () => { quad.dispose(); maps.beam.dispose(); maps.glow.dispose() }, [quad, maps])
  useLayoutEffect(() => {
    for (const m of [...Object.values(bodies.current), beams.current, tails.current, trails.current]) {
      if (!m) continue
      m.count = 0; m.instanceMatrix.setUsage(DynamicDrawUsage)
      m.setColorAt(0, new Color(1, 1, 1))
    }
  }, [])

  useFrame(({ camera }) => {
    const hidden = twin ? null : useViewStore.getState().povVehicleId
    const now = performance.now()
    motion.advance(now)
    const b = beams.current!, t = tails.current!, s = trails.current!, n: Record<string, number> = {}
    const night = env.night.value, scale = live.snapshot?.speedTarget ?? 0
    const bm = b.instanceMatrix.array as Float32Array, tm = t.instanceMatrix.array as Float32Array, sm = s.instanceMatrix.array as Float32Array
    const tc = t.instanceColor!.array as Float32Array, sc = s.instanceColor!.array as Float32Array
    let nb = 0, nt = 0, ns = 0, i = 0
    for (const v of motion.tracks.values()) {
      if (i++ >= CAP) break
      if (v.id === hidden) continue
      const key = city ? cityModelFor(v.kind, v.hash, v.id) : modelFor(v.kind, v.hash), mesh = bodies.current[key]
      if (!mesh) continue
      const k = n[key] ??= 0, dx = v.pos.x - v.rear.x, dy = v.pos.y - v.rear.y, dz = v.pos.z - v.rear.z, l = Math.hypot(dx, dy, dz) || 1
      const fx = dx / l, fy = dy / l, fz = dz / l, f = Math.max(.01, v.fade), y = v.pos.y + .06
      n[key]!++
      place(mesh.instanceMatrix.array as Float32Array, k, v.pos.x, y, v.pos.z, fx, fy, fz, v.lengthM / MODELS[key].length * f, f, f)
      const c = paints[key][v.hash % paints[key].length]!
      c.toArray(mesh.instanceColor!.array as Float32Array, k * 3)
      if (night > .05) place(bm, nb++, v.pos.x, y + .12, v.pos.z, fx, fy, fz, 26, 1, 8 * f)
      const red = Math.max(v.braking ? 1 : 0, night * .42) * f
      if (red > .05) {
        // Up close each lamp glows for itself. From a highway's distance one glow per car is all that shows.
        const w = city ? v.braking ? 1.5 : 1 : v.braking ? 4.2 : 3, off = city ? MODELS[key].width * .37 : 0
        for (let o = -off; o <= off && nt < CAP; o += off * 2 || 1) {
          place(tm, nt, v.rear.x - fx * w * .72 - fz * o, v.rear.y + (city ? .75 : .95), v.rear.z - fz * w * .72 + fx * o, fx, fy, fz, w, 1, w)
          tc[nt * 3] = red; tc[nt * 3 + 1] = red * .07; tc[nt * 3 + 2] = red * .05; nt++
        }
      }
      // At 60x a car really does cover tens of metres per drawn frame. The trail is that distance.
      const streak = Math.min(46, v.speed * scale / 60)
      if (scale >= 60 && !v.leaving && streak > v.lengthM * .6) {
        place(sm, ns, v.rear.x, v.rear.y + .55, v.rear.z, -fx, -fy, -fz, streak, 1, 1.7 * f)
        sc[ns * 3] = c.r * .7 + .3; sc[ns * 3 + 1] = c.g * .7 + .3; sc[ns * 3 + 2] = c.b * .7 + .3; ns++
      }
    }
    for (const k of KEYS) {
      const m = bodies.current[k]
      if (!m) continue
      m.count = n[k] ?? 0; m.instanceMatrix.needsUpdate = true; m.instanceColor!.needsUpdate = true
    }
    for (const [m, c] of [[b, nb], [t, nt], [s, ns]] as const) { m.count = c; m.visible = c > 0; m.instanceMatrix.needsUpdate = true; m.instanceColor!.needsUpdate = true }
    const mat = b.material as unknown as { opacity: number }; mat.opacity = night * .5

    const pick = live.selectedVehicleId ? motion.tracks.get(live.selectedVehicleId) : undefined
    ring.current!.visible = !!pick && !pick.leaving && pick.id !== hidden
    if (pick) {
      // Kept at a readable size on screen while zoomed out.
      const r = Math.max(pick.lengthM * .75, camera.position.distanceTo(ring.current!.position) * .016)
      ring.current!.position.set((pick.pos.x + pick.rear.x) / 2, pick.pos.y + .3, (pick.pos.z + pick.rear.z) / 2)
      ring.current!.scale.setScalar(r)
    }
  }, -1)

  return <>
    {shown.map(k => <instancedMesh key={k} ref={m => { bodies.current[k] = m }} args={[MODELS[k].geometry, undefined, CAP]} frustumCulled={false} castShadow>
      <meshLambertMaterial vertexColors />
    </instancedMesh>)}
    <instancedMesh ref={trails} args={[quad, undefined, CAP]} frustumCulled={false} renderOrder={3}>
      <meshBasicMaterial map={maps.beam} transparent opacity={.5} depthWrite={false} side={2} />
    </instancedMesh>
    <instancedMesh ref={beams} args={[quad, undefined, CAP]} frustumCulled={false} renderOrder={4}>
      <meshBasicMaterial map={maps.beam} color="#ffe9bd" transparent depthWrite={false} blending={AdditiveBlending} side={2} />
    </instancedMesh>
    <instancedMesh ref={tails} args={[quad, undefined, CAP]} frustumCulled={false} renderOrder={5}>
      <meshBasicMaterial map={maps.glow} transparent depthWrite={false} blending={AdditiveBlending} side={2} toneMapped={false} />
    </instancedMesh>
    <mesh ref={ring} rotation-x={-Math.PI / 2} renderOrder={8} visible={false}>
      <ringGeometry args={[.86, 1, 48]} /><meshBasicMaterial color="#ffffff" transparent depthTest={false} toneMapped={false} />
    </mesh>
  </>
}
