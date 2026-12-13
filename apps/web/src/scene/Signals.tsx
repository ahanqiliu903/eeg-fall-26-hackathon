import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { AdditiveBlending, BoxGeometry, BufferAttribute, Color, InstancedBufferAttribute, Matrix4, MeshBasicMaterial, PlaneGeometry, type InstancedMesh, type Points, type PointsMaterial, Vector3 } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { SignalState } from '@interstate/contracts'
import type { Head } from '../render/street'
import { glow, signalFaces } from '../render/textures'
import { useStage } from './context'

type Lamp = 'G' | 'y' | 'r'
const DISC = 0, BIKE = 1, HAND = 2, MAN = 3
const COLORS: Record<Lamp, Color> = { G: new Color('#25e07a'), y: new Color('#ffb61e'), r: new Color('#ff3b30') }
const WALK = new Color('#f4fbff'), WAIT = new Color('#ff7a1c'), DARK = new Color('#17191b')
// Lenses, top to bottom, as metres from the middle of the head.
// Vehicle and bike heads also show their lamps on the back. Fifth runs one way, so half of all views see only that side.
const LENSES = [[.34, 'r'], [0, 'y'], [-.34, 'G']] as const
const bodies = {
  vehicle: () => housing('#e0a520', .4, 1.12, .3, [.34, 0, -.34]), bike: () => housing('#2b3034', .34, 1.06, .24, [.34, 0, -.34]),
  walk: () => housing('#2b3034', .52, .52, .22, [0]),
}
/** Box with a visor over each lens, facing +x. */
function housing(color: string, w: number, h: number, d: number, lenses: number[]) {
  const parts = [new BoxGeometry(d, h, w), ...lenses.map(y => new BoxGeometry(.2, .03, w * .9).translate(d / 2 + .1, y + .16 + (lenses.length < 2 ? .09 : 0), 0))]
  const g = mergeGeometries(parts)!, c = new Color(color), a = new Float32Array(g.attributes.position!.count * 3)
  for (let i = 0; i < a.length; i += 3) c.toArray(a, i)
  g.setAttribute('color', new BufferAttribute(a, 3))
  return g
}
const letter = (s: SignalState['state'] | undefined): Lamp | null => s === undefined ? null : s === 'g' ? 'G' : s

/** Live signal heads. Lamps are rewritten only when a state changes, and grow with distance so they read from above. */
export function Signals({ heads }: { heads: Head[] }) {
  const { live, env } = useStage()
  const kinds = useMemo(() => (Object.keys(bodies) as Head['kind'][]).map(kind => ({ kind, list: heads.filter(h => h.kind === kind), geometry: bodies[kind]() })).filter(k => k.list.length), [heads])
  const lamps = useMemo(() => heads.flatMap((h): { h: Head; y: number; on: Lamp | null; side: number }[] => h.kind === 'walk' ? [{ h, y: 0, on: null, side: 1 }] : LENSES.flatMap(([y, on]) => [1, -1].map(side => ({ h, y, on, side })))), [heads])
  const own = useMemo(() => {
    const quad = new PlaneGeometry(1, 1).rotateY(Math.PI / 2), face = new InstancedBufferAttribute(new Float32Array(lamps.length * 2), 2)
    quad.setAttribute('aFace', face)
    const map = signalFaces(), material = new MeshBasicMaterial({ map, transparent: true, toneMapped: false, side: 2, depthWrite: false })
    material.onBeforeCompile = s => {
      s.uniforms.uTime = env.time
      // aFace: picture, then 1 for a lamp that flashes.
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aFace; uniform float uTime; varying float vOn;')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv = vec2((uv.x + aFace.x) / 4., uv.y); vOn = 1. - aFace.y * step(.5, fract(uTime)) * .85;')
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vOn;').replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= vOn;')
    }
    return { quad, face, map, material, halo: glow() }
  }, [lamps, env])
  useEffect(() => () => { own.quad.dispose(); own.map.dispose(); own.material.dispose(); own.halo.dispose() }, [own])
  useEffect(() => () => kinds.forEach(k => k.geometry.dispose()), [kinds])
  const shells = useRef<(InstancedMesh | null)[]>([]), lenses = useRef<InstancedMesh>(null), halos = useRef<Points>(null)
  const seen = useRef<{ list: unknown; key: string; grow: number }>({ list: null, key: '-', grow: 0 })
  const halo = useMemo(() => ({ position: new Float32Array(heads.length * 3), color: new Float32Array(heads.length * 3) }), [heads])
  useLayoutEffect(() => { seen.current = { list: null, key: '-', grow: 0 }; lenses.current!.setColorAt(0, DARK) }, [own])

  useFrame(({ camera, controls }) => {
    const target = (controls as { target?: { distanceTo(v: unknown): number } } | null)?.target, was = seen.current
    const grow = Math.min(3, Math.max(1, (target ? target.distanceTo(camera.position) : 60) / 48)), m = new Matrix4(), c = new Color(), v = new Vector3()
    const states = live.snapshot?.signals, resized = Math.abs(grow - was.grow) > .04 * grow
    let key = was.key
    if (states !== was.list) { key = states?.map(s => s.id + s.state).join() ?? ''; was.list = states }
    if (resized) {
      was.grow = grow
      kinds.forEach((k, n) => {
        k.list.forEach((h, i) => shells.current[n]!.setMatrixAt(i, m.makeRotationY(h.yaw).scale(v.setScalar(grow)).setPosition(...h.at)))
        shells.current[n]!.instanceMatrix.needsUpdate = true
      })
      lamps.forEach(({ h, y, side }, i) => {
        const size = (h.kind === 'walk' ? .44 : .29) * grow, out = (h.kind === 'vehicle' ? .16 : .13) * grow * side
        lenses.current!.setMatrixAt(i, m.makeRotationY(h.yaw).scale(v.set(1, size, size)).setPosition(h.at[0] + Math.cos(h.yaw) * out, h.at[1] + y * grow, h.at[2] - Math.sin(h.yaw) * out))
      })
      lenses.current!.instanceMatrix.needsUpdate = true
    }
    if (key !== was.key || resized) {
      was.key = key
      const now = new Map(states?.map(s => [s.id, letter(s.state)])), index = new Map(heads.map((h, i) => [h.id, i]))
      halo.color.fill(0)
      lamps.forEach(({ h, y, on, side }, i) => {
        const state = now.get(h.id) ?? null, lit = on ? state === on : state !== null
        const color = on ? COLORS[on] : state === 'G' ? WALK : WAIT
        own.face.setXY(i, on ? h.kind === 'bike' ? BIKE : DISC : state === 'G' ? MAN : HAND, !on && state === 'y' ? 1 : 0)
        lenses.current!.setColorAt(i, lit ? color : c.copy(color).lerp(DARK, .86))
        if (!lit || side < 0) return
        const k = index.get(h.id)! * 3, out = .3 * grow
        halo.position.set([h.at[0] + Math.cos(h.yaw) * out, h.at[1] + y * grow, h.at[2] - Math.sin(h.yaw) * out], k); color.toArray(halo.color, k)
      })
      own.face.needsUpdate = lenses.current!.instanceColor!.needsUpdate = true
      const { position, color } = halos.current!.geometry.attributes
      position!.needsUpdate = color!.needsUpdate = true
    }
    const light = halos.current!.material as PointsMaterial
    light.size = 1.7 * grow; light.opacity = .3 + env.night.value * .4
  })

  return <>
    {kinds.map((k, i) => <instancedMesh key={k.kind} ref={r => { shells.current[i] = r }} args={[k.geometry, undefined, k.list.length]} frustumCulled={false} castShadow>
      <meshLambertMaterial vertexColors /></instancedMesh>)}
    <instancedMesh ref={lenses} args={[own.quad, own.material, Math.max(1, lamps.length)]} frustumCulled={false} renderOrder={7} />
    <points ref={halos} frustumCulled={false} renderOrder={7}><bufferGeometry>
      <bufferAttribute attach="attributes-position" args={[halo.position, 3]} /><bufferAttribute attach="attributes-color" args={[halo.color, 3]} /></bufferGeometry>
      <pointsMaterial map={own.halo} vertexColors transparent depthWrite={false} blending={AdditiveBlending} toneMapped={false} /></points>
  </>
}
