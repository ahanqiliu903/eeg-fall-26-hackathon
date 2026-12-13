import '../../styles/controls.css'
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { RotateCcw, Settings2, X } from 'lucide-react'
import {
  ACTION_LABELS, keyLabel, useControls, type ControlAction, type Sensitivity,
} from '../../render/controls'

const sensitivities: {key:Sensitivity; label:string}[] = [
  {key:'panSensitivity',label:'Pan sensitivity'},
  {key:'orbitSensitivity',label:'Orbit sensitivity'},
  {key:'zoomSensitivity',label:'Zoom sensitivity'},
]
const actions = Object.keys(ACTION_LABELS) as ControlAction[]
const focusable = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex="0"]'

/** The dialog keeps key capture inside its own controls, away from the map. */
export function ControlsPanel({ onClose }: {onClose():void}) {
  const settings = useControls()
  const [listening, setListening] = useState<ControlAction | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const dialog = useRef<HTMLElement>(null)
  const titleId = useId(), helpId = useId()
  useEffect(() => { dialog.current?.querySelector<HTMLButtonElement>('button')?.focus() }, [])

  function keyDown(event: KeyboardEvent<HTMLElement>) {
    event.stopPropagation()
    if (event.key === 'Escape') {
      event.preventDefault()
      if (listening) { setListening(null); setError(null); setNote('Key change cancelled.') }
      else onClose()
      return
    }
    if (event.key === 'Tab') {
      setListening(null)
      setError(null)
      const all = [...dialog.current!.querySelectorAll<HTMLElement>(focusable)]
      const first = all[0], last = all.at(-1)
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
      return
    }
    if (!listening) return
    event.preventDefault()
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return
    if (event.ctrlKey || event.metaKey || event.altKey) {
      setError('Choose one key without Command, Control or Alt.')
      return
    }
    const message = settings.bind(listening, event.code)
    setError(message)
    if (!message) {
      setNote(`${ACTION_LABELS[listening]} now uses ${keyLabel(event.code)}.`)
      setListening(null)
    }
  }

  return <div className="controls-backdrop" onPointerDown={event => {
    if (event.target === event.currentTarget) onClose()
  }}>
    <section className="sign controls-panel" role="dialog" aria-modal="true" aria-labelledby={titleId}
      aria-describedby={helpId} ref={dialog} onKeyDownCapture={keyDown}>
      <div className="controls-heading">
        <h2 id={titleId}>Controls settings</h2>
        <button className="icon" type="button" aria-label="Close controls settings" onClick={onClose}><X aria-hidden="true" /></button>
      </div>
      <p id={helpId} className="controls-help">Changes apply immediately and are saved in this browser.</p>
      <fieldset>
        <legend>Camera</legend>
        {sensitivities.map(({key,label}) => <label key={key} className="controls-sensitivity">
          <span>{label}</span>
          <input type="range" min="0.2" max="3" step="0.1" aria-label={label}
            value={settings[key]} onChange={event => settings.setSensitivity(key,Number(event.target.value))} />
          <output>{settings[key].toFixed(1)}×</output>
        </label>)}
        <label className="controls-scroll"><input type="checkbox" checked={settings.invertScroll}
          onChange={event => settings.setInvertScroll(event.target.checked)} />Invert scroll direction</label>
        <p className="controls-help">Drag with the left mouse button to move. Drag with the right button to orbit. Scroll to zoom.</p>
      </fieldset>
      <fieldset>
        <legend>Keyboard</legend>
        <p className="controls-help">Select a binding, then press a key. Each action uses a different key. Escape cancels a change.</p>
        <div className="controls-bindings">
          {actions.map(action => <div className="controls-binding" key={action}>
            <span>{ACTION_LABELS[action]}</span>
            <button type="button" aria-label={`Change ${ACTION_LABELS[action]} key`}
              aria-pressed={listening === action} onClick={() => {
                setListening(listening === action ? null : action); setError(null); setNote('')
              }}><kbd>{listening === action ? 'Press a key…' : keyLabel(settings.bindings[action])}</kbd></button>
          </div>)}
        </div>
        <p className="controls-help">Escape exits vehicle POV. Escape and Tab remain reserved.</p>
      </fieldset>
      <div className="controls-feedback" aria-live="polite">
        {error ? <p role="alert">{error}</p> : <p role="status">{listening ? `Press a key for ${ACTION_LABELS[listening].toLowerCase()}.` : note}</p>}
      </div>
      <div className="controls-footer">
        <button type="button" onClick={() => {
          settings.reset(); setListening(null); setError(null); setNote('Default controls restored.')
        }}><RotateCcw aria-hidden="true" />Reset controls</button>
        <button type="button" className="primary" onClick={onClose}>Done</button>
      </div>
    </section>
  </div>
}

export function SettingsButton() {
  const open = useControls(s => s.panelOpen)
  const setOpen = useControls(s => s.setPanelOpen)
  const trigger = useRef<HTMLButtonElement>(null)
  const close = () => { setOpen(false); trigger.current?.focus() }
  useEffect(() => () => useControls.getState().setPanelOpen(false), [])
  return <>
    <button className="icon" type="button" aria-label="Controls settings" title="Controls settings"
      aria-haspopup="dialog" aria-expanded={open} ref={trigger} onClick={() => setOpen(!open)}><Settings2 aria-hidden="true" /></button>
    {open && createPortal(<ControlsPanel onClose={close} />, document.querySelector('.interstate') ?? document.body)}
  </>
}
