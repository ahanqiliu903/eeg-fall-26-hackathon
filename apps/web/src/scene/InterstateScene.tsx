import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import { PerformanceMonitor } from '@react-three/drei'
import { ACESFilmicToneMapping, PCFShadowMap } from 'three'
import type { SceneProps } from '../simulation'
import { freeWorld, worldOf } from '../render/build'
import { newDaylight } from '../render/daylight'
import { newEnv } from '../render/material'
import { Motion } from '../render/motion'
import { Crowd } from '../render/people'
import { CameraRig } from './CameraRig'
import { StageContext, type Stage } from './context'
import { Environment } from './Environment'
import { Incidents } from './Incidents'
import { Labels } from './Labels'
import { Marks } from './Marks'
import { LaneOverlay } from './Overlay'
import { People } from './People'
import { Picker } from './Picker'
import { Places } from './Places'
import { Signals } from './Signals'
import { Street } from './Street'
import { Vehicles } from './Vehicles'

/** `twin` marks the read-only baseline viewport in Parallel Universes; cameras stay linked. */
export type InterstateSceneProps = SceneProps & { twin?: boolean }
const NO_EVENTS: never[] = []

export default function InterstateScene({
  scene, snapshot, selectedLaneId, selectedVehicleId, xray, mapId, onLaneClick, onVehicleClick, twin = false,
}: InterstateSceneProps) {
  const [dpr, setDpr] = useState(() => Math.min(devicePixelRatio, twin ? 1.25 : 1.75))
  const stage = useMemo<Stage>(() => {
    const world = worldOf(scene)
    return {
      world, motion: new Motion(world.index), walkers: new Crowd('walkers'), cyclists: new Crowd('cyclists'), env: newEnv(), light: newDaylight(), twin,
      live: { snapshot: null, selectedLaneId: null, selectedVehicleId: null, hoverLaneId: null, xray: false, labels: [] },
    }
  }, [scene, twin])
  useEffect(() => () => freeWorld(stage.world), [stage])
  useLayoutEffect(() => {
    Object.assign(stage.live, { snapshot, selectedLaneId, selectedVehicleId, xray })
    if (!snapshot) return
    for (const moving of [stage.motion, stage.walkers, stage.cyclists]) moving.ingest(snapshot, performance.now())
  }, [stage, snapshot, selectedLaneId, selectedVehicleId, xray])

  return <div tabIndex={0} role="application" style={{ position: 'absolute', inset: 0, touchAction: 'none' }}
    aria-label={`${twin ? 'Baseline' : 'Traffic'} map. Arrow keys turn and tilt. W, A, S and D move.`}>
    <Canvas shadows={{ type: PCFShadowMap }} dpr={dpr} camera={{ fov: 34, near: 20, far: 12000, position: [300, 800, 900] }}
      gl={{ antialias: true, powerPreference: 'high-performance', toneMapping: ACESFilmicToneMapping, toneMappingExposure: 1.12 }}>
      <PerformanceMonitor onDecline={() => setDpr(d => Math.max(1, d - .25))} />
      <StageContext.Provider value={stage}>
        <Sight stage={stage} />
        <CameraRig map={mapId ?? scene.version} />
        <Environment />
        <LaneOverlay />
        <Vehicles />
        {stage.world.street && <><Street street={stage.world.street} /><Signals heads={stage.world.street.heads} /><People street={stage.world.street} /></>}
        <Incidents events={snapshot?.events ?? NO_EVENTS} scene={scene} />
        <Labels key={scene.version} scene={scene} />
        <Places />
        <Marks />
        <Picker onLaneClick={onLaneClick} onVehicleClick={onVehicleClick} />
      </StageContext.Provider>
    </Canvas>
  </div>
}

/** Development probe for the render benchmark: window.__interstate. */
function Sight({ stage }: { stage: Stage }) {
  useFrame(({ gl, camera, size }) => {
    if (!import.meta.env.DEV || stage.twin) return
    const w = window as unknown as { __interstate?: { frames: number } }
    w.__interstate = Object.assign(w.__interstate ?? { frames: 0 }, {
      frames: (w.__interstate?.frames ?? 0) + 1, calls: gl.info.render.calls, triangles: gl.info.render.triangles, vehicles: stage.motion.tracks.size, walkers: stage.walkers.people.size, cyclists: stage.cyclists.people.size, stage, camera, size,
    })
  })
  return null
}
