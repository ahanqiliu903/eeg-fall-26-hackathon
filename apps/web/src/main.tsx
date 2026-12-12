import { type ComponentType, type PropsWithChildren, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { useSimulationStore, type SceneProps } from './simulation'

// Optional entry points keep each role independently buildable during development.
const scenes = import.meta.glob<ComponentType<SceneProps>>('./scene/InterstateScene.tsx',
  { eager: true, import: 'default' })
const interfaces = import.meta.glob<ComponentType<PropsWithChildren>>('./ui/InterstateUI.tsx',
  { eager: true, import: 'default' })
const Scene = scenes['./scene/InterstateScene.tsx']
const UI = interfaces['./ui/InterstateUI.tsx']

function MapView() {
  const s = useSimulationStore()
  if (!Scene || !s.scene) return null
  return <Scene scene={s.scene} previous={s.previous} snapshot={s.snapshot}
    selectedLaneId={s.selectedLaneId} selectedVehicleId={s.selectedVehicleId}
    xray={s.xray} onLaneClick={s.selectLane} onVehicleClick={s.selectVehicle} />
}

function CoreStatus() {
  const { status, error, scenes, loadScenes } = useSimulationStore()
  return <main style={{font:'16px/1.6 system-ui',margin:'8vh auto',width:'min(90%, 640px)'}}>
    <h1>Interstate</h1>
    <p>Development workspace · Wire v1</p>
    <p>{error || (status === 'idle' ? scenes.length + (scenes.length === 1 ? ' scene available' : ' scenes available') : status)}</p>
    <p>Renderer {Scene ? 'connected' : 'pending'} · Product UI pending</p>
    <button disabled={status === 'loading'} onClick={loadScenes}>Reload scene catalog</button>
  </main>
}

function App() {
  useEffect(() => {
    void useSimulationStore.getState().loadScenes()
    return () => useSimulationStore.getState().disconnect()
  }, [])
  return UI ? <UI><MapView /></UI> : <CoreStatus />
}

createRoot(document.getElementById('root')!).render(<App />)
