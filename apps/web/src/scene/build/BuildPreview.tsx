import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { BufferGeometry, DoubleSide, Float32BufferAttribute, Object3D, type InstancedMesh } from 'three'
import { useThree } from '@react-three/fiber'
import type { MapControls } from 'three-stdlib'
import { Line } from '@react-three/drei'
import type { Point } from '@interstate/contracts'
import { authoredRoads, LANE_WIDTH_M, rampShape, sampleShape, type RoadPick } from '../../build/geometry'
import { useBuildStore } from '../../build'
import { existingLinkKey, laneLinkView } from '../../build/laneLinks'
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

function LinkMarkers({ picks, color }: { picks: RoadPick[]; color: string }) {
  const mesh = useRef<InstancedMesh>(null)
  useLayoutEffect(() => {
    if (!mesh.current) return
    const marker = new Object3D()
    marker.rotation.x = -Math.PI / 2
    for (const [index, pick] of picks.entries()) {
      marker.position.set(...toWorld(pick.point, .65))
      marker.updateMatrix()
      mesh.current.setMatrixAt(index, marker.matrix)
    }
    mesh.current.instanceMatrix.needsUpdate = true
  }, [picks])
  if (!picks.length) return null
  return <instancedMesh ref={mesh} args={[undefined, undefined, picks.length]} frustumCulled={false} renderOrder={7}>
    <ringGeometry args={[.85, 1.4, 18]} />
    <meshBasicMaterial color={color} depthTest={false} depthWrite={false} toneMapped={false} />
  </instancedMesh>
}

function LinkArrow({ from, to, color, dashed, focused = false, points }: {
  from: RoadPick; to: RoadPick; color: string; dashed: boolean; focused?: boolean; points?: Point[]
}) {
  const [x, y, z] = to.point
  const [dx, dy] = to.tangent
  const tail: Point = [x - dx * 3, y - dy * 3, z]
  const head = [
    toWorld([tail[0] - dy * 1.25, tail[1] + dx * 1.25, z], .8),
    toWorld(to.point, .8),
    toWorld([tail[0] + dy * 1.25, tail[1] - dx * 1.25, z], .8),
  ]
  const path = (points ?? sampleShape({ type: 'reshapeRoad', roadId: from.roadId, shape: 'curved',
    controlPoints: rampShape(from, to, 'curved') })).map(point => toWorld(point, .8))
  const width = focused ? 5 : 2.5
  return <>
    <Line points={path} color={color} lineWidth={width} dashed={dashed} dashSize={2.5} gapSize={1.5}
      depthTest={false} depthWrite={false} renderOrder={8} />
    <Line points={head} color={color} lineWidth={width} depthTest={false} depthWrite={false} renderOrder={8} />
  </>
}

export function BuildPreview() {
  const { active, draft, scene, accepted, testedDraft, selected, start, hover, tool, shape, ownLane, diagnostics,
    connectionAction, focusedLink } = useBuildStore()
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
  const links = tool === 'connection' ? laneLinkView(scene, displayed, accepted, testedDraft, draft) : null
  const incoming = start ?? hover
  const outgoing = links?.outgoing(incoming?.laneId) ?? []
  const inspecting = links?.incomingChoice(start, hover)
  const invalid = hover && (links ? !inspecting && links.connectionError(start, hover, connectionAction)
    : start && tool === 'ramp' && rampError(start, hover, ownLane, shape))
  const previewColor = invalid ? RED : CYAN
  const deleted = new Set(draft.edits.flatMap(edit => edit.type === 'deleteRoad' ? [edit.roadId] : []))
  const showsAccepted = !!accepted && displayed?.version === accepted.sceneVersion
  const acceptedLanes = selected && showsAccepted ? accepted.roadLaneMap[selected.roadId] : undefined
  const selection = selected && !links && (showsAccepted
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
    {links && <>
      <LinkMarkers picks={links.markers(start, connectionAction)} color={CYAN} />
      {[start && { pick: start, color: ORANGE }, hover && { pick: hover, color: previewColor }].map((entry, i) => {
        const lane = entry && entry.pick.laneId && links.lanes.get(entry.pick.laneId)
        return entry && lane ? <RoadRibbon key={i} points={lane.centerline} width={lane.widthM} color={entry.color} alpha={.38} direction /> : null
      })}
      {start && hover && !inspecting && !invalid && <LinkArrow from={start} to={hover} color={CYAN} dashed />}
      {incoming && outgoing.map(to => {
        const key = existingLinkKey(incoming, to)
        return <LinkArrow key={key} from={incoming} to={to} color={focusedLink === key ? ORANGE : CYAN}
          points={links.connectionPath(key)} dashed={false} focused={focusedLink === key} />
      })}
      {links.rows.map(row => {
        const endpoints = links.endpoints(row.link, row.status !== 'draft')
        if (!endpoints || row.status === 'unavailable') return null
        if (row.status === 'active' && row.link.action === 'add' && focusedLink !== row.key &&
          endpoints.from.laneId === incoming?.laneId && outgoing.some(to => to.laneId === endpoints.to.laneId)) return null
        const color = row.link.action === 'remove' ? RED : row.status === 'active' ? CYAN : ORANGE
        return <LinkArrow key={row.key} {...endpoints} color={color} dashed={row.status === 'draft' || row.link.action === 'remove'}
          focused={focusedLink === row.key} />
      })}
    </>}
    {start && <Pin point={start.point} color={ORANGE} />}
    {hover && <Pin point={hover.point} color={previewColor} />}
    {diagnostics.map((diagnostic, i) => diagnostic.location && <Pin key={i}
      point={diagnostic.location} color={diagnostic.severity === 'error' ? RED : ORANGE} />)}
  </group>
}
