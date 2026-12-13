import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

export const ACTION_LABELS = {
  panForward: 'Move forward', panBackward: 'Move backward', panLeft: 'Move left', panRight: 'Move right',
  rotateLeft: 'Turn left', rotateRight: 'Turn right', tiltUp: 'Tilt up', tiltDown: 'Tilt down',
  pause: 'Pause or resume', xray: 'Toggle X-Ray', compare: 'Toggle comparison',
  home: 'Reset view', north: 'Face north', speedUp: 'Increase speed', speedDown: 'Decrease speed',
} as const
export type ControlAction = keyof typeof ACTION_LABELS
export const DEFAULT_BINDINGS: Record<ControlAction, string> = {
  panForward:'KeyW', panBackward:'KeyS', panLeft:'KeyA', panRight:'KeyD',
  rotateLeft:'ArrowLeft', rotateRight:'ArrowRight', tiltUp:'ArrowUp', tiltDown:'ArrowDown',
  pause:'Space', xray:'KeyX', compare:'KeyC', home:'KeyH', north:'KeyN', speedUp:'Equal', speedDown:'Minus',
}
export const DEFAULT_CONTROLS = { panSensitivity:1, orbitSensitivity:1, zoomSensitivity:1, invertScroll:false }
export type Sensitivity = 'panSensitivity' | 'orbitSensitivity' | 'zoomSensitivity'
const codePattern = /^(Key[A-Z]|Digit[0-9]|Arrow(Up|Down|Left|Right)|Space|Equal|Minus|BracketLeft|BracketRight|Comma|Period|Slash|Backquote|Backslash|Quote|Semicolon|PageUp|PageDown|Home|End)$/
export function keyLabel(code: string) {
  if (code.startsWith('Key')) return code.slice(3)
  if (code.startsWith('Digit')) return code.slice(5)
  return ({ArrowUp:'Up arrow',ArrowDown:'Down arrow',ArrowLeft:'Left arrow',ArrowRight:'Right arrow',
    Equal:'+',Minus:'−',Space:'Space'} as Record<string,string>)[code] ?? code.replace(/([a-z])([A-Z])/g, '$1 $2')
}
export function validBindings(value: unknown): value is Record<ControlAction,string> {
  if (!value || typeof value !== 'object') return false
  const keys = Object.keys(ACTION_LABELS) as ControlAction[]
  const codes = keys.map(key => (value as Record<string,unknown>)[key])
  return codes.every(c => typeof c === 'string' && codePattern.test(c)) && new Set(codes).size === keys.length
}
/** The key of an action in brackets, for a tooltip. It follows the player's own choice. */
export const keyHint = (action: ControlAction) => `(${keyLabel(useControls.getState().bindings[action])})`
interface Settings {
  panSensitivity:number; orbitSensitivity:number; zoomSensitivity:number; invertScroll:boolean
  bindings:Record<ControlAction,string>
  panelOpen:boolean
  setPanelOpen(open:boolean):void
  setSensitivity(name:Sensitivity, value:number):void
  setInvertScroll(value:boolean):void
  bind(action:ControlAction, code:string):string | null
  reset():void
}
export const useControls = create<Settings>()(persist((set,get) => ({
  ...DEFAULT_CONTROLS, bindings:{...DEFAULT_BINDINGS}, panelOpen:false,
  setPanelOpen: panelOpen => set({panelOpen}),
  setSensitivity: (name,value) => { if (Number.isFinite(value)) set({[name]:Math.min(3,Math.max(.2,value))}) },
  setInvertScroll: invertScroll => set({invertScroll}),
  bind(action,code) {
    if (!codePattern.test(code)) return 'Choose a letter, number, arrow or supported navigation key. Escape and Tab stay reserved.'
    const owner = (Object.keys(get().bindings) as ControlAction[]).find(a => a !== action && get().bindings[a] === code)
    if (owner) return `${keyLabel(code)} is already assigned to ${ACTION_LABELS[owner].toLowerCase()}.`
    set({bindings:{...get().bindings,[action]:code}})
    return null
  },
  reset: () => set({...DEFAULT_CONTROLS, bindings:{...DEFAULT_BINDINGS}}),
}), {
  name:'interstate-controls-v1',
  storage:createJSONStorage(() => localStorage),
  partialize: ({bindings,panSensitivity,orbitSensitivity,zoomSensitivity,invertScroll}) =>
    ({bindings,panSensitivity,orbitSensitivity,zoomSensitivity,invertScroll}),
  merge(saved,current) {
    const raw = saved && typeof saved === 'object' ? saved as Partial<Settings> : {}
    const parsed:Partial<Settings> = {bindings:validBindings(raw.bindings)? raw.bindings : {...DEFAULT_BINDINGS}}
    for (const key of ['panSensitivity','orbitSensitivity','zoomSensitivity'] as Sensitivity[]) {
      const n = raw[key]
      if (typeof n === 'number' && Number.isFinite(n)) parsed[key] = Math.min(3,Math.max(.2,n))
    }
    if (typeof raw.invertScroll === 'boolean') parsed.invertScroll=raw.invertScroll
    return {...current,...parsed,panelOpen:false}
  },
}))
export const actionForCode = (code:string) =>
  (Object.keys(useControls.getState().bindings) as ControlAction[]).find(a => useControls.getState().bindings[a] === code)
