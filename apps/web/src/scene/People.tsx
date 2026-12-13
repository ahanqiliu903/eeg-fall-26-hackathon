import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { DynamicDrawUsage, InstancedBufferAttribute, type InstancedMesh } from 'three'
import { PEDAL_M, STRIDE_M, cyclistGeometry, peopleMaterial, walkerGeometry, type Crowd, type Person } from '../render/people'
import type { Street } from '../render/street'
import { reducedMotion, useStage } from './context'

const CAP = 5000 // wire limit

/** Everyone on the street, in two instanced meshes. Poses are written straight into the instance buffers. */
export function People({ street }: { street: Street }) {
  const { walkers, cyclists } = useStage()
  return <><Group crowd={walkers} street={street} /><Group crowd={cyclists} street={street} riding /></>
}

function Group({ crowd, street, riding = false }: { crowd: Crowd; street: Street; riding?: boolean }) {
  const { env } = useStage()
  const mesh = useRef<InstancedMesh>(null)
  const { geometry, material, anim } = useMemo(() => {
    const geometry = riding ? cyclistGeometry() : walkerGeometry(), anim = new InstancedBufferAttribute(new Float32Array(CAP * 3), 3)
    anim.setUsage(DynamicDrawUsage); geometry.setAttribute('aAnim', anim)
    return { geometry, anim, material: peopleMaterial(env, riding) }
  }, [env, riding])
  useEffect(() => () => { geometry.dispose(); material.dispose() }, [geometry, material])
  useLayoutEffect(() => { mesh.current!.count = 0; mesh.current!.instanceMatrix.setUsage(DynamicDrawUsage) }, [])
  /** Legs ease in and out of a walk, and are held still where the visitor asks for less motion. */
  const gait = useMemo(() => new WeakMap<Person, { stride: number; phase: number; walked: number }>(), [])

  useFrame((_, dt) => {
    crowd.advance(performance.now())
    const m = mesh.current!, a = m.instanceMatrix.array as Float32Array, b = anim.array as Float32Array, calm = reducedMotion(), ease = 1 - Math.exp(-dt * 9)
    let i = 0
    for (const p of crowd.people.values()) {
      if (i >= CAP) break
      let g = gait.get(p)
      if (!g) gait.set(p, g = { stride: 0, phase: p.walked * 4.1, walked: p.walked })
      const step = p.walked - g.walked
      g.walked = p.walked
      if (!calm) g.phase += Math.min(.7, step * Math.PI * 2 / (riding ? PEDAL_M : STRIDE_M)) // above walking pace on screen, legs would only flicker
      g.stride += ((p.moving && !calm ? 1 : 0) - g.stride) * ease
      const h = street.heightAt(p.x, p.z)
      p.y = Number.isNaN(p.y) ? h : p.y + (h - p.y) * Math.min(1, .05 + step * 3)
      const f = Math.max(.01, p.fade), tall = f * (riding ? 1 : .9 + (p.look * 137 % 1) * .17), c = Math.cos(p.yaw), s = -Math.sin(p.yaw), o = i * 16
      a[o] = c * f; a[o + 1] = 0; a[o + 2] = s * f; a[o + 3] = 0
      a[o + 4] = 0; a[o + 5] = tall; a[o + 6] = 0; a[o + 7] = 0
      a[o + 8] = -s * f; a[o + 9] = 0; a[o + 10] = c * f; a[o + 11] = 0
      a[o + 12] = p.x; a[o + 13] = p.y + .02; a[o + 14] = p.z; a[o + 15] = 1
      b[i * 3] = g.phase % (Math.PI * 2); b[i * 3 + 1] = g.stride; b[i * 3 + 2] = p.look
      i++
    }
    m.count = i; m.visible = i > 0
    for (const t of [m.instanceMatrix, anim]) { t.clearUpdateRanges(); t.addUpdateRange(0, i * t.itemSize); t.needsUpdate = true }
  }, -1)

  return <instancedMesh ref={mesh} args={[geometry, material, CAP]} frustumCulled={false} castShadow receiveShadow />
}
