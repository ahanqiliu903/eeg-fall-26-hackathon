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
    xray={s.xray} mapId={s.mapId} onLaneClick={s.selectLane} onVehicleClick={s.selectVehicle} />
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
  return <>
    {UI ? <UI><MapView /></UI> : <CoreStatus />}
    <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer"
      style={{position:'fixed',left:8,bottom:2,zIndex:5,font:'11px/1.4 system-ui',
        color:'#173b2b',background:'#fffffff0',padding:'1px 5px',borderRadius:3}}>
      © OpenStreetMap contributors
    </a>
  </>
}

createRoot(document.getElementById('root')!).render(<App />)
