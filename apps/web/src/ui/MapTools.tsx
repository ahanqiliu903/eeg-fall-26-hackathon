import { LocateFixed, Minus, Navigation2, Plus, SquareDashedMousePointer } from 'lucide-react'
import { BuildTools } from '../build/BuildTools'
import { useSimulationStore } from '../simulation'
import { useViewStore } from '../render/view'
import { XRAY_CLOSED, XRAY_EMPTY, XRAY_METRIC, XRAY_STOPS } from '../render/xray'

export function XrayLegend() {
  const gradient = `linear-gradient(90deg, ${XRAY_STOPS.map(s => `${s.color} ${s.at * 100}%`).join(', ')})`
  return <section className="sign legend" aria-label="X-Ray legend">
    <h2>Lane speed</h2>
    <div className="ramp" style={{ background: gradient }} />
    <div className="ramp-labels">{XRAY_STOPS.map(s => <span key={s.at}>{s.label}</span>)}</div>
    <p><i style={{ background: XRAY_EMPTY }} />No vehicles <i style={{ background: XRAY_CLOSED }} />Closed</p>
    <small>{XRAY_METRIC}.</small>
  </section>
}

export function MapTools() {
  const xray = useSimulationStore(s => s.xray)
  const go = useViewStore(s => s.go)
  const heading = useViewStore(s => s.headingDeg)
  return <div className="map-tools">
    {xray && <XrayLegend />}
    <BuildTools />
    <div className="sign camera" role="group" aria-label="Camera">
      <button type="button" className="icon compass" title="Face north (N). Turn and tilt with the arrow keys, move with WASD"
        aria-label={`Face north. Now facing ${Math.round(heading)} degrees`} onClick={() => go({ kind: 'north' })}>
        <Navigation2 aria-hidden="true" style={{ transform: `rotate(${-heading}deg)` }} /><b aria-hidden="true">N</b></button>
      <button type="button" className="icon" aria-label="Zoom in" title="Zoom in (scroll up)" onClick={() => go({ kind: 'zoom', factor: 1 / 1.4 })}><Plus aria-hidden="true" /></button>
      <button type="button" className="icon" aria-label="Zoom out" title="Zoom out (scroll down)" onClick={() => go({ kind: 'zoom', factor: 1.4 })}><Minus aria-hidden="true" /></button>
      <button type="button" className="icon" aria-label="View from above" title="View from above" onClick={() => go({ kind: 'top' })}><SquareDashedMousePointer aria-hidden="true" /></button>
      <button type="button" className="icon" aria-label="Reset view" title="Reset view (H)" onClick={() => go({ kind: 'home' })}><LocateFixed aria-hidden="true" /></button>
    </div>
  </div>
}
