import { memo, useEffect, useMemo, type ReactNode } from 'react'
import { Canvas, useThree } from '@react-three/fiber'
import { DoubleSide, Shape, ShapeGeometry } from 'three'

export type MapPoint = [east: number, north: number]
export type MapCamera = { position: [number, number, number]; target: [number, number, number]; fov: number }
export type MapSurface = { id: string; kind: string; points: MapPoint[]; elevation: number }
export type MapSignal = { id: string; at: MapPoint; heightM: number; color: 'green' | 'amber' | 'red' }
export type MapActor = {
  id: string
  mode: 'pedestrian' | 'bike' | 'bus' | 'car'
  at: MapPoint
  angle: number
  lengthM: number
  widthM: number
}
export type MapGeometry = { surfaces: MapSurface[] }
export const MAP_COLORS = {
  pedestrian: '#cc3863',
  bike: '#107889',
  bus: '#ecad32',
  car: '#5968b4',
} as const
const SURFACE_COLORS: Record<string, string> = {
  ground: '#b7c0a8', road: '#45484d', lane: '#45484d', bike: '#387366',
  bus: '#865851', sidewalk: '#cbc3b4', clear: '#e7ddc9', crossing: '#ece7db',
  building: '#a89f92', plaza: '#d0bfae', median: '#a3aa84',
}
const SIGNAL_COLORS = { green: '#72f284', amber: '#ffd754', red: '#fa544d' }

function FixedCamera({ target, position }: MapCamera) {
  const camera = useThree(s => s.camera)
  const invalidate = useThree(s => s.invalidate)
  useEffect(() => {
    camera.position.set(...position)
    camera.lookAt(...target)
    camera.updateMatrixWorld()
    invalidate()
  }, [camera, position, target, invalidate])
  return null
}

function Surface({ points, kind, elevation }: MapSurface) {
  const geometry = useMemo(() => {
    const shape = new Shape()
    points.forEach(([x, y], i) => i ? shape.lineTo(x, y) : shape.moveTo(x, y))
    shape.closePath()
    const geometry = new ShapeGeometry(shape)
    geometry.rotateX(-Math.PI / 2)
    return geometry
  }, [points])
  useEffect(() => () => geometry.dispose(), [geometry])
  return <mesh geometry={geometry} position-y={elevation}>
    <meshStandardMaterial color={SURFACE_COLORS[kind] ?? SURFACE_COLORS.plaza} side={DoubleSide} />
  </mesh>
}

const BODY_HEIGHT = { bike: .45, bus: 3.25, car: 1.45 } as const
function Traveler({ actor: { mode, at, angle, lengthM: length, widthM: width } }: { actor: MapActor }) {
  const [x, n] = at
  const color = MAP_COLORS[mode]
  let model: ReactNode
  if (mode === 'pedestrian') {
    model = <>
      <mesh position-y={.78}><capsuleGeometry args={[.25, .85, 3, 6]} /><meshStandardMaterial color={color} /></mesh>
      <mesh position-y={1.62}><sphereGeometry args={[.2, 8, 6]} /><meshStandardMaterial color="#f6dfcc" /></mesh>
    </>
  } else {
    const height = BODY_HEIGHT[mode]
    model = <>
      <mesh position-y={height / 2 + .09}><boxGeometry args={[width, height, length]} /><meshStandardMaterial color={color} /></mesh>
      <mesh position={[0, height + .1, length * .34]}>
        <boxGeometry args={[width * .82, .045, length * .18]} /><meshStandardMaterial color="#263845" />
      </mesh>
      {mode === 'bike' && <mesh position-y={1.02}><capsuleGeometry args={[.24, .55, 3, 6]} /><meshStandardMaterial color={color} /></mesh>}
    </>
  }
  return <group position={[x - Math.sin(angle) * length / 2, .04, -n - Math.cos(angle) * length / 2]}
    rotation-y={angle}>{model}</group>
}

function Signal({ signal: { at: [x, n], color, heightM } }: { signal: MapSignal }) {
  return <group position={[x, 0, -n]}>
    <mesh position-y={heightM / 2}><cylinderGeometry args={[.12, .12, heightM, 6]} /><meshStandardMaterial color="#384039" /></mesh>
    <mesh position-y={heightM}><sphereGeometry args={[.47, 10, 8]} />
      <meshStandardMaterial color={SIGNAL_COLORS[color]} emissive={SIGNAL_COLORS[color]} emissiveIntensity={.55} />
    </mesh>
  </group>
}

export const FifthMap = memo(function FifthMap({ geometry, camera, actors, signals }: {
  geometry: MapGeometry; camera: MapCamera; actors: MapActor[]; signals: MapSignal[]
}) {
  return <Canvas
    camera={{ position: camera.position, fov: camera.fov, near: 1, far: 1500 }}
    frameloop="demand" dpr={[1, 1.5]} gl={{ antialias: true }}
    fallback={<p className="fifth-map-fallback" role="alert">The street view requires WebGL.</p>}>
    <color attach="background" args={['#aebda8']} />
    <FixedCamera {...camera} />
    <hemisphereLight args={['#fff6e7', '#8d9b86', 2]} />
    <directionalLight position={[-35, 65, 15]} intensity={1.8} color="#fff6e3" />
    <mesh rotation-x={-Math.PI / 2} position-y={-1}>
      <planeGeometry args={[1000, 1000]} /><meshStandardMaterial color="#aebda8" />
    </mesh>
    {geometry.surfaces.map(surface => <Surface key={surface.id} {...surface} />)}
    {actors.map(actor => <Traveler key={actor.id} actor={actor} />)}
    {signals.map(signal => <Signal key={signal.id} signal={signal} />)}
  </Canvas>
})
