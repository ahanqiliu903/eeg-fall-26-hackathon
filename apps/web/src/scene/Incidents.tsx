import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import { InstancedMesh, Matrix4, type Group, type Sprite } from 'three'
import type { RoadScene, SimulationEvent } from '@interstate/contracts'
import { samplePath, type LanePath } from '../render/lanes'
import { aircraftGeometry, treeGeometry } from '../render/scenery'
import { eventSign } from '../render/textures'
import { isCarRollover } from '../render/traits'
import { MODELS } from '../render/vehicles'
import { reducedMotion, useStage } from './context'

// The wire names the affected lane, not a point on it. The engine blocks at mid-lane, so props stand there.
const CONES = 400
const BLOCKING = new Set(['LANE_CLOSURE', 'TRUCK_ROLLOVER', 'FALLEN_TREE', 'AIRCRAFT_OBSTRUCTION'])

export function Incidents({ events, scene }: { events: SimulationEvent[]; scene: RoadScene }) {
  const shown = events.filter(e => e.type !== 'CLEAR')
  return <>
    <Cones events={shown} />
    {shown.map(e => <Incident key={e.id} event={e} car={isCarRollover(e.type, scene)} />)}
  </>
}

function Cones({ events }: { events: SimulationEvent[] }) {
  const { world } = useStage()
  const ref = useRef<InstancedMesh>(null)
  const key = events.map(e => e.id).join()
  useEffect(() => {
    const mesh = ref.current!, m = new Matrix4()
    let n = 0
    const ids = new Set(events.filter(e => BLOCKING.has(e.type)).flatMap(e => e.affectedLaneIds))
    for (const id of ids) {
      const p = world.index.byId.get(id)
      if (!p) continue
      for (const side of [p.left && 1, p.right && -1]) if (side) for (let s = Math.max(4, p.length / 2 - 130); s < p.length / 2 + 9 && n < CONES; s += world.street ? 5 : 11) {
        const o = samplePath(p, s), w = p.lane.widthM / 2 * side
        mesh.setMatrixAt(n++, m.makeTranslation(o.x + o.dz * w, o.y + .6, o.z - o.dx * w))
      }
    }
    mesh.count = n; mesh.instanceMatrix.needsUpdate = true
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, world])
  return <instancedMesh ref={ref} args={[undefined, undefined, CONES]} frustumCulled={false} castShadow>
    <coneGeometry args={[.42, 1.2, 8]} /><meshLambertMaterial color="#ff5a14" emissive="#b8390a" emissiveIntensity={.5} />
  </instancedMesh>
}

function Incident({ event, car: carOnly }: { event: SimulationEvent; car: boolean }) {
  const { world, motion } = useStage()
  const group = useRef<Group>(null), prop = useRef<Group>(null), sign = useRef<Sprite>(null)
  const map = useMemo(() => eventSign(event.type, carOnly), [event.type, carOnly])
  useEffect(() => () => map.dispose(), [map])
  const [born] = useState(() => performance.now())
  const at = useMemo(() => {
    const p: LanePath | undefined = world.index.byId.get(event.affectedLaneIds[event.affectedLaneIds.length >> 1]!)
    return p && samplePath(p, p.length / 2)
  }, [world, event.affectedLaneIds])

  useFrame(() => {
    const g = group.current
    if (!g || !at) return
    // A braking car carries its marker along.
    const car = event.vehicleId ? motion.tracks.get(event.vehicleId) : undefined
    const p = car?.pos ?? at
    g.position.set(p.x, p.y + .1, p.z); g.rotation.y = Math.atan2(-p.dz, p.dx)
    const u = reducedMotion() ? 1 : Math.min(1, (performance.now() - born) / 700), k = 1 - (1 - u) ** 3
    if (prop.current) {
      // Trees tip over and the truck rolls onto its side; nothing explodes.
      if (event.type === 'FALLEN_TREE') prop.current.rotation.x = (1 - k) * -1.5
      if (event.type === 'TRUCK_ROLLOVER') prop.current.rotation.x = k * (carOnly ? Math.PI * .97 : Math.PI / 2)
      if (event.type === 'AIRCRAFT_OBSTRUCTION') prop.current.position.x = (1 - k) * -90
    }
  })
  if (!at) return null
  return <group ref={group}>
    {event.type === 'TRUCK_ROLLOVER' && <group rotation-y={carOnly ? .9 : .5} position={carOnly ? [1.6, 1.5, 0] : [6, 1.3, 1]}><group ref={prop}>
      <mesh geometry={MODELS[carOnly ? 'sedan' : 'truck'].geometry} castShadow><meshLambertMaterial vertexColors color={carOnly ? '#b8322c' : '#ffffff'} /></mesh></group></group>}
    {event.type === 'FALLEN_TREE' && <FallenTree inner={prop} />}
    {event.type === 'AIRCRAFT_OBSTRUCTION' && <Plane inner={prop} />}
    <sprite ref={sign} position={[0, event.type === 'HARD_BRAKE' ? 7 : world.street ? 8 : 15, 0]} scale={.062} renderOrder={20}>
      <spriteMaterial map={map} sizeAttenuation={false} depthTest={false} transparent toneMapped={false} fog={false} />
    </sprite>
  </group>
}
type Inner = { inner: React.RefObject<Group | null> }
function FallenTree({ inner }: Inner) {
  const geometry = useMemo(treeGeometry, [])
  useEffect(() => () => geometry.dispose(), [geometry])
  return <group ref={inner} position={[0, .5, 5]}>
    <mesh geometry={geometry} rotation={[-Math.PI / 2, 0, .2]} scale={1.5} castShadow><meshLambertMaterial vertexColors color="#5f8046" /></mesh></group>
}
function Plane({ inner }: Inner) {
  const geometry = useMemo(aircraftGeometry, [])
  useEffect(() => () => geometry.dispose(), [geometry])
  return <group rotation-y={.35}><group ref={inner}>
    <mesh geometry={geometry} scale={.55} position-y={-.3} castShadow><meshLambertMaterial vertexColors side={2} /></mesh></group></group>
}
