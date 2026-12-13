import { useEffect, useLayoutEffect, useMemo, useRef, type PropsWithChildren } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { AdditiveBlending, Color, DataTexture, FloatType, Fog, RedFormat, InstancedMesh, MathUtils, Matrix4, Object3D, type DirectionalLight, type Group, type HemisphereLight, type MeshBasicMaterial, type PointsMaterial, Vector3 } from 'three'
import { daylightAt, localHour, seasonHour } from '../render/daylight'
import { buildingMaterial, facadeMaterial, groundMaterial, waterMaterial } from '../render/material'
import { tankGeometry } from '../render/city'
import { aircraftGeometry, cityTreeGeometry, treeGeometry, type Placed, type SceneryGeometry } from '../render/scenery'
import { glow } from '../render/textures'
import { blocking } from '../render/cutaway'
import { reducedMotion, useStage } from './context'

const XRAY_SKY = new Color('#18242a')

export function Environment() {
  const { world, env, light, live } = useStage(), { street } = world
  const sun = useRef<DirectionalLight>(null), hemi = useRef<HemisphereLight>(null), pools = useRef<MeshBasicMaterial>(null)
  const scene = useThree(s => s.scene), gl = useThree(s => s.gl)
  const cut = useCutaway()
  const mats = useMemo(() => ({ ground: groundMaterial(env), water: waterMaterial(env), blocks: cut ? facadeMaterial(env, cut) : buildingMaterial(env) }), [env, cut])
  useEffect(() => () => Object.values(mats).forEach(m => m.dispose()), [mats])
  const sky = useMemo(() => new Color(), []), from = useMemo(() => new Vector3(), [])
  const hour = useRef<number | null>(null)
  useLayoutEffect(() => {
    scene.background = sky; scene.fog = new Fog(sky, 2600, 7000)
    scene.add(sun.current!.target)
    return () => { scene.background = null; scene.fog = null }
  }, [scene, sky])

  useFrame(({ camera, controls }, dt) => {
    const want = live.snapshot ? street ? seasonHour(live.snapshot.simTimeISO, ...world.origin) : localHour(live.snapshot.simTimeISO) : hour.current ?? 12
    // Ease through the minutes between snapshots, and jump across midnight or a restart.
    hour.current = hour.current === null || Math.abs(want - hour.current) > 1 ? want : hour.current + (want - hour.current) * (1 - Math.exp(-dt * 5))
    daylightAt(hour.current, light)
    if (street) light.dir.lerp(from.set(...street.sun), 1 - MathUtils.smoothstep(light.night, .5, 1)).normalize()
    env.time.value += dt
    const x = env.xray.value = MathUtils.damp(env.xray.value, live.xray ? 1 : 0, 9, dt)
    env.night.value = light.night
    const s = sun.current!, h = hemi.current!
    s.color.copy(light.sun); s.intensity = light.sunI * (1 - x * .7)
    h.color.copy(light.hemi); h.groundColor.copy(light.ground); h.intensity = light.hemiI * (1 - x * .5)
    sky.copy(light.sky).lerp(XRAY_SKY, x); scene.fog!.color.copy(sky)
    pools.current!.opacity = light.night * .62 * (1 - x)
    // The shadow box tracks the view, so its resolution is spent where the user is looking.
    const target = (controls as { target?: { x: number; y: number; z: number } } | null)?.target ?? { x: 0, y: 0, z: 0 }
    const d = Math.min(1500, Math.max(street ? 34 : 70, camera.position.distanceTo(s.target.position) * .85)), c = s.shadow.camera
    const snap = d / 64 // steps of whole shadow texels stop edges from crawling during a pan
    s.target.position.set(Math.round(target.x / snap) * snap, 0, Math.round(target.z / snap) * snap)
    s.position.copy(s.target.position).addScaledVector(light.dir, 2200)
    if (Math.abs(c.right - d) > d * .08) { c.left = c.bottom = -d; c.right = c.top = d; c.near = 400; c.far = 4200; s.shadow.normalBias = d * .0011; c.updateProjectionMatrix() }
  })
  useEffect(() => { gl.shadowMap.needsUpdate = true }, [gl])

  const { flats, water, blocks, aircraft, trees, tanks, boats, bridges } = world.scenery
  return <>
    <hemisphereLight ref={hemi} />
    <directionalLight ref={sun} castShadow shadow-mapSize={[2048, 2048]} shadow-bias={-.0004} />
    <mesh rotation-x={-Math.PI / 2} position-y={-.45} material={street ? undefined : mats.ground} receiveShadow><planeGeometry args={[26000, 26000]} />
      {street && <meshLambertMaterial color="#a9a69b" />}</mesh>
    <mesh geometry={flats} receiveShadow><meshLambertMaterial vertexColors side={2} /></mesh>
    {water && <mesh geometry={water} material={mats.water} receiveShadow />}
    {blocks.map((g, i) => <mesh key={i} geometry={g} material={mats.blocks} castShadow receiveShadow />)}
    {boats && <mesh geometry={boats} castShadow receiveShadow><meshLambertMaterial vertexColors side={2} /></mesh>}
    {bridges && <Bridges {...bridges} />}
    <CloseUp within={1100}><Placements items={tanks} make={tankGeometry} color="#7a573f" plain /></CloseUp>
    <Placements items={aircraft} make={aircraftGeometry} color="#ffffff" />
    <Placements items={trees} make={treeGeometry} color="#59733d" vary />
    {street && <Placements items={street.trees} make={cityTreeGeometry} color="#8a8d3a" vary />}
    {!street && <>
      <mesh geometry={world.roads.structure} castShadow receiveShadow><meshLambertMaterial vertexColors side={2} /></mesh>
      <mesh geometry={world.roads.asphalt} castShadow receiveShadow><meshLambertMaterial vertexColors side={2} /></mesh>
      <mesh geometry={world.roads.paint} receiveShadow><meshLambertMaterial vertexColors side={2} /></mesh>
    </>}
    <Lamps pools={pools} />
  </>
}

/** One value per building: 1 sinks it out of the view, 0 leaves it standing. Null on maps without a street. */
function useCutaway() {
  const { world: { street } } = useStage()
  const tex = useMemo(() => {
    if (!street) return
    const t = new DataTexture(new Float32Array(Math.max(1, street.cut.blocks.length)), Math.max(1, street.cut.blocks.length), 1, RedFormat, FloatType)
    t.needsUpdate = true
    return t
  }, [street])
  useEffect(() => () => tex?.dispose(), [tex])
  const want = useRef<boolean[]>([]), tick = useRef(0)
  useFrame(({ camera, controls }, dt) => {
    const target = (controls as { target?: Vector3 } | null)?.target
    if (!street || !tex || !target) return
    const now = tex.image.data as Float32Array
    if (tick.current++ % 4 === 0) want.current = blocking(street.cut, camera.position, target, want.current.map(Number))
    const step = reducedMotion() ? 1 : Math.min(1, dt * 2.6)
    let moved = false
    for (let i = 0; i < now.length; i++) {
      const goal = want.current[i] ? 1 : 0, next = now[i]! + Math.max(-step, Math.min(step, goal - now[i]!))
      if (next !== now[i]) { now[i] = next; moved = true }
    }
    if (moved) tex.needsUpdate = true
  })
  return tex
}

/** Small detail that only costs anything while the camera is near it. */
function CloseUp({ within, children }: PropsWithChildren<{ within: number }>) {
  const ref = useRef<Group>(null)
  useFrame(({ camera, controls }) => {
    const target = (controls as { target?: Vector3 } | null)?.target
    if (target) ref.current!.visible = camera.position.distanceTo(target) < within
  })
  return <group ref={ref} visible={false}>{children}</group>
}

function Bridges({ solid, detail, lights }: NonNullable<SceneryGeometry['bridges']>) {
  const { light, env } = useStage()
  const lamps = useRef<PointsMaterial>(null)
  const map = useMemo(glow, [])
  useEffect(() => () => map.dispose(), [map])
  useFrame(() => { lamps.current!.opacity = light.night * (1 - env.xray.value) })
  return <>
    <mesh geometry={solid} castShadow receiveShadow><meshLambertMaterial vertexColors side={2} /></mesh>
    <CloseUp within={2600}><mesh geometry={detail} receiveShadow><meshLambertMaterial vertexColors side={2} /></mesh></CloseUp>
    <points frustumCulled={false}><bufferGeometry><bufferAttribute attach="attributes-position" args={[lights, 3]} /></bufferGeometry>
      <pointsMaterial ref={lamps} map={map} color="#ffe3ad" size={9} transparent depthWrite={false} blending={AdditiveBlending} /></points>
  </>
}

function Placements({ items, make, color, vary = false, plain = false }: { plain?: boolean; items: Placed[]; make: () => ReturnType<typeof treeGeometry>; color: string; vary?: boolean }) {
  const ref = useRef<InstancedMesh>(null)
  const geometry = useMemo(make, [make])
  useEffect(() => () => geometry.dispose(), [geometry])
  useLayoutEffect(() => {
    if (!ref.current) return // an empty list mounts no mesh
    const o = new Object3D(), c = new Color()
    items.forEach(([x, y, z, yaw, s], i) => {
      o.position.set(x, y, z); o.rotation.y = yaw; o.scale.setScalar(s); o.updateMatrix()
      ref.current!.setMatrixAt(i, o.matrix)
      if (vary) ref.current!.setColorAt(i, c.setHSL(.2 + (i * 7 % 11) / 130, .18 + (i % 5) * .035, .62 + (i * 3 % 7) * .035))
    })
    ref.current!.instanceMatrix.needsUpdate = true
  }, [items, vary])
  if (!items.length) return null
  return <instancedMesh ref={ref} args={[geometry, undefined, items.length]} castShadow receiveShadow frustumCulled={false}>
    <meshLambertMaterial vertexColors={!plain} color={color} side={2} /></instancedMesh>
}

function Lamps({ pools }: { pools: React.RefObject<MeshBasicMaterial | null> }) {
  const { street, roads } = useStage().world
  // City posts come with the street's own ironwork, so only their light is drawn here.
  const lamps = street ? street.lamps : roads.lamps, reach = street ? 2.1 : 7, wide = street ? 19 : 34
  const poles = useRef<InstancedMesh>(null), discs = useRef<InstancedMesh>(null)
  const map = useMemo(glow, [])
  useEffect(() => () => map.dispose(), [map])
  useLayoutEffect(() => {
    const m = new Matrix4()
    lamps.forEach(([x, y, z, dx, dz], i) => {
      poles.current!.setMatrixAt(i, m.makeTranslation(x!, y! + 5.5, z!))
      m.makeRotationX(-Math.PI / 2).setPosition(x! + dx! * reach, y! + (street ? .05 : .3), z! + dz! * reach)
      discs.current!.setMatrixAt(i, m)
    })
  }, [lamps, street, reach])
  const n = Math.max(1, lamps.length)
  return <>
    <instancedMesh ref={poles} visible={!street} args={[undefined, undefined, n]} frustumCulled={false}><boxGeometry args={[.22, 11, .22]} /><meshLambertMaterial color="#8a8f92" /></instancedMesh>
    <instancedMesh ref={discs} args={[undefined, undefined, n]} frustumCulled={false} renderOrder={1}>
      <planeGeometry args={[wide, wide]} /><meshBasicMaterial ref={pools} map={map} color="#ffc27a" transparent depthWrite={false} blending={AdditiveBlending} />
    </instancedMesh>
  </>
}
