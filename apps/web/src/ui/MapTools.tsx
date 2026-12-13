import { LocateFixed, Minus, Navigation2, Plus, SquareDashedMousePointer } from 'lucide-react'
import { BuildTools } from '../build/BuildTools'
import { useSimulationStore } from '../simulation'
import { useViewStore } from '../render/view'
import { keyHint, useControls } from '../render/controls'
import { SettingsButton } from './settings/ControlsSettings'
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
  const driving = useViewStore(s => s.povVehicleId !== null)
  useControls(s => s.bindings) // the tooltips name the current keys
  return <div className="map-tools">
    {xray && <XrayLegend />}
    <BuildTools />
    <div className="sign camera" role="group" aria-label="Camera">
      <button type="button" className="icon compass" disabled={driving} title={`Face north ${keyHint('north')}`}
        aria-label={`Face north. Now facing ${Math.round(heading)} degrees`} onClick={() => go({ kind: 'north' })}>
        <span className="dial" aria-hidden="true" style={{ transform: `rotate(${-heading}deg)` }}>
          {['N', 'E', 'S', 'W'].map((letter, i) => <b key={letter}><i style={{ transform: `rotate(${heading - i * 90}deg)` }}>{letter}</i></b>)}
        </span><Navigation2 aria-hidden="true" /></button>
      <button type="button" className="icon" disabled={driving} aria-label="Zoom in" title="Zoom in (scroll up)" onClick={() => go({ kind: 'zoom', factor: 1 / 1.4 })}><Plus aria-hidden="true" /></button>
      <button type="button" className="icon" disabled={driving} aria-label="Zoom out" title="Zoom out (scroll down)" onClick={() => go({ kind: 'zoom', factor: 1.4 })}><Minus aria-hidden="true" /></button>
      <button type="button" className="icon" disabled={driving} aria-label="View from above" title="View from above" onClick={() => go({ kind: 'top' })}><SquareDashedMousePointer aria-hidden="true" /></button>
      <button type="button" className="icon" aria-label="Reset view" title={`Reset view ${keyHint('home')}`} onClick={() => go({ kind: 'home' })}><LocateFixed aria-hidden="true" /></button>
      <SettingsButton />
    </div>
  </div>
}
