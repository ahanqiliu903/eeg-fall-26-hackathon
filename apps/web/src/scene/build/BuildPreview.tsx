import { memo, useEffect, useMemo } from 'react'
import { BufferGeometry, DoubleSide, Float32BufferAttribute } from 'three'
import { useThree } from '@react-three/fiber'
import type { MapControls } from 'three-stdlib'
import { Line } from '@react-three/drei'
import type { Point } from '@interstate/contracts'
import { authoredRoads, LANE_WIDTH_M, rampShape, sampleShape } from '../../build/geometry'
import { useBuildStore } from '../../build'
import { rampError } from '../../build/store'
import { useViewStore } from '../../render/view'
import { useSimulationStore } from '../../simulation'

const toWorld = ([east, north, up]: Point, lift = .45): Point => [east, up + lift, -north]
const CYAN = '#31dcff', ORANGE = '#ffc66b', RED = '#ff655b'

const RoadRibbon = memo(function RoadRibbon({ points, width, color, alpha = .65, direction = false }: {
  points: Point[]; width: number; color: string; alpha?: number; direction?: boolean
}) {
  const geometry = useMemo(() => {
    const positions: number[] = [], indices: number[] = []
    for (let i = 0; i < points.length; i++) {
      const [x, y, z] = toWorld(points[i])
      const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)]
      const dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy) || 1
      const rx = dy / length * width / 2, rz = dx / length * width / 2
      positions.push(x + rx, y, z + rz, x - rx, y, z - rz)
      if (i) indices.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i, 2 * i - 1, 2 * i + 1)
    }
    const mesh = new BufferGeometry()
    mesh.setAttribute('position', new Float32BufferAttribute(positions, 3))
    mesh.setIndex(indices)
    return mesh
  }, [points, width])
  useEffect(() => () => geometry.dispose(), [geometry])
  const mid = Math.round((points.length - 1) / 2)
  const a = points[mid - 1], b = points[mid]
  const [x, y, z] = toWorld(a && b ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2] : points[0], .6)
  const heading = a && b ? Math.atan2(b[0] - a[0], a[1] - b[1]) : 0
  return <>
    <mesh geometry={geometry} renderOrder={5}>
      <meshBasicMaterial color={color} transparent opacity={alpha} depthWrite={false} side={DoubleSide} toneMapped={false} />
    </mesh>
    {direction && <group position={[x, y, z]} rotation-y={heading}>
      <Line points={[[-2.5, 0, -3], [0, 0, 3], [2.5, 0, -3]]} color="white" lineWidth={3} />
    </group>}
  </>
})

function Pin({ point, color }: { point: Point; color: string }) {
  return <mesh position={toWorld(point, .65)} rotation-x={-Math.PI / 2} renderOrder={6}>
    <ringGeometry args={[2.1, 3.1, 24]} />
    <meshBasicMaterial color={color} toneMapped={false} side={DoubleSide} />
  </mesh>
}

export function BuildPreview() {
  const { active, draft, scene, accepted, selected, start, hover, tool, shape, ownLane, diagnostics } = useBuildStore()
  const displayed = useSimulationStore(s => s.scene)
  const cameraControls = useThree(s => s.controls) as MapControls | null
  useEffect(() => {
    if (active && cameraControls && cameraControls.getPolarAngle() > .08) {
      useViewStore.getState().go({ kind: 'top' })
    }
  }, [active, cameraControls])
  const roads = useMemo(() => authoredRoads(draft?.edits ?? []).map(road => ({ road, path: sampleShape(road) })), [draft])
  if (!active || !draft || !scene) return null

  const preview = tool === 'ramp' && start && hover && start.roadId !== hover.roadId
    ? sampleShape({ type: 'reshapeRoad', roadId: 'preview', shape, controlPoints: rampShape(start, hover, shape) })
    : null
  const previewColor = start && hover && rampError(start, hover, ownLane, shape) ? RED : CYAN
  const deleted = new Set(draft.edits.flatMap(edit => edit.type === 'deleteRoad' ? [edit.roadId] : []))
  const showsAccepted = !!accepted && displayed?.version === accepted.sceneVersion
  const acceptedLanes = selected && showsAccepted ? accepted.roadLaneMap[selected.roadId] : undefined
  const selection = selected && (showsAccepted
    ? displayed?.lanes.filter(lane => acceptedLanes?.includes(lane.id))
    : scene.lanes.filter(lane => lane.segmentId === selected.roadId))
  const acceptedDraft = showsAccepted && accepted.revisionId === draft.revisionId
  return <group>
    {!acceptedDraft && roads.map(({ road, path }) => <RoadRibbon key={road.roadId} points={path}
      width={road.laneCount * LANE_WIDTH_M} color={selected?.roadId === road.roadId ? ORANGE : CYAN} direction />)}
    {!acceptedDraft && scene.lanes.filter(lane => deleted.has(lane.segmentId)).map(lane =>
      <RoadRibbon key={lane.id} points={lane.centerline} width={lane.widthM} color={RED} alpha={.55} />)}
    {selection && selection.map(lane =>
      <RoadRibbon key={lane.id} points={lane.centerline} width={lane.widthM} color={ORANGE} alpha={.33} />)}
    {preview && <RoadRibbon points={preview} width={LANE_WIDTH_M} color={previewColor} direction />}
    {start && <Pin point={start.point} color={ORANGE} />}
    {hover && <Pin point={hover.point} color={previewColor} />}
    {diagnostics.map((diagnostic, i) => diagnostic.location && <Pin key={i}
      point={diagnostic.location} color={diagnostic.severity === 'error' ? RED : ORANGE} />)}
  </group>
}
