import '../styles/ui.css'
import { Component, useEffect, type MouseEvent, type PropsWithChildren, type ReactNode } from 'react'
import { useSimulationStore } from '../simulation'
import { Baseline, ChangedPlaque, CompareConfirm } from './Compare'
import { onShortcut, useControl, watchArmed } from './control'
import { Dock } from './Dock'
import { EventList } from './EventList'
import { Home } from './Home'
import { Inspector } from './Inspector'
import { MapTools } from './MapTools'
import { MessageSign } from './MessageSign'
import { MetricsPanel } from './Metrics'
import { Notice } from './Notice'
import { TopBar } from './TopBar'

/** A lost WebGL context or renderer bug should not take the controls down with it. */
class MapBoundary extends Component<PropsWithChildren, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render(): ReactNode {
    return this.state.failed
      ? <p className="map-failed" role="alert">The 3D view stopped. Reload the page to restore it. WebGL must be enabled.</p>
      : this.props.children
  }
}

/** Mouse clicks must not leave focus on a button, or Space would press it again instead of pausing. */
function keepFocusOff(e: MouseEvent) {
  if (e.target instanceof Element && e.target.closest('button')) e.preventDefault()
}

export default function InterstateUI({ children }: PropsWithChildren) {
  const phase = useControl(s => s.phase)
  const comparing = useControl(s => s.compare === 'on')
  const hasScene = useSimulationStore(s => s.scene !== null)

  useEffect(() => {
    const stop = watchArmed()
    addEventListener('keydown', onShortcut)
    return () => { stop(); removeEventListener('keydown', onShortcut) }
  }, [])

  if (phase === 'home') return <div className="interstate"><Home /></div>
  return <main className="interstate sim" data-compare={comparing || undefined} onMouseDown={keepFocusOff}>
    <h1 className="sr">Interstate traffic simulation</h1>
    <div className="stage">
      {comparing && <MapBoundary key="baseline"><Baseline /></MapBoundary>}
      <div className="viewport" key="main"><MapBoundary>{children}</MapBoundary>{comparing && <ChangedPlaque />}</div>
    </div>
    <TopBar />
    <CompareConfirm />
    <div className="announce"><Notice /><MessageSign /></div>
    <div className="left-rail"><EventList />{hasScene && <Inspector />}</div>
    <MetricsPanel />
    <Dock />
    <MapTools />
  </main>
}
