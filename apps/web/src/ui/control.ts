import { create } from 'zustand'
import type { CommandInput, RoadScene, SessionRequest, SimulationSnapshot } from '@interstate/contracts'
import { loadScene, useSimulationStore, type ReplaceOutcome } from '../simulation'
import { useViewStore } from '../render/view'
import { actionForCode, useControls } from '../render/controls'
import { useTwinStore } from './compare/twin'
import { activeEvents, eventLabel, timeAt } from './format'

// Presentation state and the only place the UI talks to the engine. No simulation facts live here.
export type Speed = SimulationSnapshot['speedTarget']
export type LaneIncident = 'LANE_CLOSURE' | 'TRUCK_ROLLOVER' | 'FALLEN_TREE' | 'AIRCRAFT_OBSTRUCTION'
export type Incident = LaneIncident | 'HARD_BRAKE'

interface CommandNote { state: 'pending' | 'done' | 'error'; text: string }
interface ControlState {
  phase: 'home' | 'sim'
  request: SessionRequest | null
  /** Road chosen on the home screen, kept after leaving a run. */
  roadId: string | null
  compare: 'off' | 'confirm' | 'starting' | 'on'
  compareError: string | null
  metricsOpen: boolean
  /** Incidents are extras, folded away until asked for. */
  eventsOpen: boolean
  /** Shares the metrics panel's place, so only one of the two is open. */
  resultsOpen: boolean
  /** An incident waiting for the user to click its target. */
  armed: Incident | null
  closureSec: number
  brakeSec: number
  pendingSpeed: Speed | null
  resumeSpeed: Speed
  note: CommandNote | null
}

export const useControl = create<ControlState>(() => ({
  phase: 'home', request: null, roadId: null, compare: 'off', compareError: null, metricsOpen: false, resultsOpen: false, eventsOpen: false,
  armed: null, closureSec: 1800, brakeSec: 5, pendingSpeed: null, resumeSpeed: 60, note: null,
}))
const set = useControl.setState
const get = useControl.getState
const sim = useSimulationStore.getState
const twin = useTwinStore.getState

const CLEAN = { armed: null, note: null, pendingSpeed: null } as const

export function explain(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  if (message === 'Session unavailable') return 'Not connected to the engine. Try again when the connection returns.'
  if (/^HTTP 4(04|10)$/.test(message)) return 'This session has ended on the server. Start a new one.'
  if (message === 'HTTP 409') return 'The test has ended. Retest to run it again.'
  if (message === 'HTTP 429') return 'Too many actions at once. Wait a moment and try again.'
  if (/^HTTP 4/.test(message)) return 'The engine rejected this action here. Try a different target.'
  if (/^HTTP 5/.test(message)) return 'The engine hit an error. Try again.'
  return 'No confirmation from the engine. Check the map before trying again.'
}

// ---- Sessions

export async function startSession(request: SessionRequest): Promise<void> {
  twin().stop()
  set({ ...CLEAN, phase: 'sim', request, compare: 'off', compareError: null, eventsOpen: false, metricsOpen: false, resultsOpen: false, resumeSpeed: request.speedTarget || 60 })
  await sim().start(request)
  if (get().request === request && !sim().session) set({ phase: 'home' })
}

/** The comparison side's roads. Reusing a scene object already on screen reuses its geometry too. */
async function referenceScene(held: (RoadScene | null)[]): Promise<RoadScene> {
  const { scene, session } = sim()
  if (!scene || !session) throw new Error('Session unavailable')
  const version = session.referenceSceneVersion ?? scene.version
  return [scene, ...held].find(s => s?.version === version) ?? loadScene(session.sceneId, session.referenceBundleId)
}

/**
 * Run the same base map again, keeping the current run on screen until the new one exists.
 * `accept` can still refuse the new run just before the swap.
 */
export async function retestSession(request: SessionRequest, accept?: () => boolean): Promise<ReplaceOutcome> {
  const held = [sim().scene, twin().referenceScene]
  const outcome = await sim().replace(request, { onRelease: () => twin().freeze(), accept })
  if (outcome !== 'replaced') return outcome
  const { session } = sim()
  set({ ...CLEAN, request, compareError: null, ...(request.speedTarget ? { resumeSpeed: request.speedTarget } : {}) })
  if (session?.baselineId) try {
    twin().freeze() // a comparison already on screen stays there until the next one is attached
    const reference = await referenceScene(held)
    if (sim().session !== session) return outcome
    twin().attach(session.baselineId, reference)
    set({ compare: 'on', ...(get().compare === 'on' ? {} : narrowPanels()) })
    return outcome
  } catch { set({ compareError: 'The other side did not load. The new design is running on its own.' }) }
  twin().stop()
  set({ compare: 'off' })
  return outcome
}

export function exitSession(): void {
  useViewStore.getState().exitPov()
  useControls.getState().setPanelOpen(false)
  twin().stop()
  sim().disconnect()
  set({ ...CLEAN, phase: 'home', request: null, compare: 'off', compareError: null })
}

// ---- Speed

const STEPS: Speed[] = [0, 1, 60, 120]
export const stepSpeed = (from: Speed, by: 1 | -1): Speed =>
  (by > 0 ? STEPS.find(s => s > from) : [...STEPS].reverse().find(s => s < from)) ?? from

let speedRequest = 0
export async function setSpeed(speedTarget: Speed): Promise<void> {
  const ticket = ++speedRequest
  const command = { type: 'SET_SPEED', payload: { speedTarget } } as const
  set({ pendingSpeed: speedTarget, ...(speedTarget ? { resumeSpeed: speedTarget } : {}) })
  try {
    await sim().sendCommand(command) // in comparison the server applies it to both runs
    if (ticket === speedRequest) set({ pendingSpeed: null })
  } catch (error) {
    if (ticket === speedRequest) set({ pendingSpeed: null, resumeSpeed: sim().snapshot?.speedTarget || get().resumeSpeed, note: { state: 'error', text: explain(error) } })
  }
}

/** What the speed control should treat as current: the request in flight, else the confirmed value. */
const currentSpeed = (): Speed | null => get().pendingSpeed ?? sim().snapshot?.speedTarget ?? null
export function togglePause(): void {
  const speed = currentSpeed()
  if (speed !== null) void setSpeed(speed === 0 ? get().resumeSpeed : 0)
}
export function nudgeSpeed(by: 1 | -1): void {
  const speed = currentSpeed()
  if (speed !== null && stepSpeed(speed, by) !== speed) void setSpeed(stepSpeed(speed, by))
}

// ---- Incidents

async function run(text: string, input: CommandInput): Promise<void> {
  const pending: CommandNote = { state: 'pending', text: `${text}: waiting for the engine` }
  set({ armed: null, note: pending })
  try {
    const ack = await sim().sendCommand(input)
    if (get().note !== pending) return
    const { snapshot } = sim()
    set({ note: { state: 'done', text: snapshot ? `${text}: applied at ${timeAt(snapshot, ack.appliedAtSimSec)}` : `${text}: applied` } })
  } catch (error) {
    if (get().note === pending) set({ note: { state: 'error', text: `${text}: ${explain(error)}` } })
  }
}

/** Fire at the current selection, or arm and wait for a click on the right kind of target. */
export function incident(type: Incident): void {
  const { selectedLaneId, selectedVehicleId } = sim()
  if (get().armed === type) return set({ armed: null })
  if (type === 'HARD_BRAKE') {
    if (!selectedVehicleId) return set({ armed: type, note: null })
    return void run(eventLabel(type, sim().scene), { type, payload: { vehicleId: selectedVehicleId, durationSec: get().brakeSec } })
  }
  // On a busy road a click often lands on a car. Its current lane is what the user pointed at.
  const laneId = selectedLaneId ?? sim().snapshot?.vehicles.find(v => v.id === selectedVehicleId)?.laneId
  if (!laneId) return set({ armed: type, note: null })
  void run(eventLabel(type, sim().scene), { type, payload: { laneId, durationSec: get().closureSec } })
}

export const clearEvent = (eventId: string, label: string) =>
  run(`Clear ${label.toLowerCase()}`, { type: 'CLEAR', payload: { eventId } })
export const clearAll = () => run('Clear all', { type: 'CLEAR', payload: {} })

/** When an armed incident gets its target, fire it once. */
export const watchArmed = () => useSimulationStore.subscribe((now, before) => {
  const { armed } = get()
  if (!armed) return
  const vehicle = now.selectedVehicleId && now.selectedVehicleId !== before.selectedVehicleId
  const lane = now.selectedLaneId && now.selectedLaneId !== before.selectedLaneId
  if (vehicle || (lane && armed !== 'HARD_BRAKE')) {
    set({ armed: null })
    incident(armed)
  }
})

// ---- Parallel Universes

export async function waitFor(ready: () => boolean, dead: () => boolean, limitMs = 20_000): Promise<void> {
  const until = Date.now() + limitMs
  while (!ready()) {
    if (dead() || Date.now() > until) throw new Error('no first frame')
    await new Promise(r => setTimeout(r, 50))
  }
}

/** Two half-width maps on a small screen have no room for the panels until they are asked for. */
const narrowPanels = () => globalThis.innerWidth < 1180 ? { metricsOpen: false, resultsOpen: false } : {}

export async function startCompare(): Promise<void> {
  const { request: base, compare } = get()
  if (!base || sim().status !== 'connected' || compare === 'starting' || compare === 'on') return
  const request: SessionRequest = { ...base, speedTarget: 0, compare: true }
  const xray = sim().xray, held = [sim().scene, twin().referenceScene]
  set({ ...CLEAN, compare: 'starting', compareError: null })
  const current = () => get().compare === 'starting'
  try {
    await sim().start(request)
    if (!current()) return
    const { scene, session } = sim()
    if (!scene || !session) return set({ phase: 'home', compare: 'off' })
    if (!session.baselineId) throw new Error('no baseline')
    twin().attach(session.baselineId, await referenceScene(held))
    if (!current()) return twin().stop()
    sim().setXray(xray)
    await waitFor(
      () => !current() || (sim().snapshot?.speedTarget === 0 && twin().frames.at(-1)?.speedTarget === 0),
      () => sim().status === 'offline' || twin().status === 'offline')
    if (current()) set({ compare: 'on', ...narrowPanels() })
  } catch {
    if (!current()) return
    twin().stop()
    set({ compare: 'off', compareError: 'The second universe did not start. Your run was reset and is paused.' })
  }
}

export function stopCompare(): void {
  twin().stop()
  set({ compare: 'off', compareError: null })
}

/** Open the restart notice, or leave comparison. */
export function toggleCompare(): void {
  const { compare } = get()
  if (compare === 'on') stopCompare()
  else if (compare === 'confirm') set({ compare: 'off' })
  else if (compare === 'off' && sim().status === 'connected') set({ compare: 'confirm', compareError: null })
}

// ---- Keyboard

/** After a mouse pick, hand the keyboard back to the map. Keyboard users keep their place. */
export const dropMouseFocus = (el: HTMLElement) => { if (!el.matches(':focus-visible')) el.blur() }

const TYPING = 'input, select, textarea, [contenteditable="true"]'
export function onShortcut(e: KeyboardEvent): void {
  const target = e.target instanceof Element ? e.target : null
  if (e.metaKey || e.ctrlKey || e.altKey || get().phase !== 'sim') return
  if (useControls.getState().panelOpen) return
  if (e.key === 'Escape') {
    if (useViewStore.getState().povVehicleId) { e.preventDefault(); useViewStore.getState().exitPov(); return }
    if (get().armed) set({ armed: null })
    else if (get().compare === 'confirm') set({ compare: 'off' })
    else { sim().selectLane(null); twin().selectLane(null) }
    return
  }
  if (target?.closest(TYPING)) return
  // A focused button keeps its native Space behaviour for keyboard users.
  if (e.key === ' ' && target?.closest('button, summary, a')) return
  const binding = actionForCode(e.code)
  const actions: Partial<Record<NonNullable<typeof binding>, () => void>> = {
    pause: togglePause, speedUp: () => nudgeSpeed(1), speedDown: () => nudgeSpeed(-1),
    xray: () => sim().setXray(!sim().xray), compare: toggleCompare,
    home: () => useViewStore.getState().go({ kind: 'home' }),
    north: () => { if (!useViewStore.getState().povVehicleId) useViewStore.getState().go({ kind: 'north' }) },
  }
  const action = binding && actions[binding]
  if (!action || (e.repeat && binding !== 'speedUp' && binding !== 'speedDown')) return
  e.preventDefault()
  action()
}
