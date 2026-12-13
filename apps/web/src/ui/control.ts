import { create } from 'zustand'
import type { CommandInput, LayoutId, RoadScene, SessionRequest, SimulationSnapshot } from '@interstate/contracts'
import { loadScene, useSimulationStore, type ReplaceOutcome } from '../simulation'
import { useViewStore } from '../render/view'
import { actionForCode, useControls } from '../render/controls'
import { useTwinStore } from './compare/twin'
import { currentEvening, eveningFor } from './fifth/streets'
import { activeEvents, eventLabel, timeAt } from './format'

// Presentation state and the only place the UI talks to the engine. No simulation facts live here.
export type Speed = SimulationSnapshot['speedTarget']
export type LaneIncident = 'LANE_CLOSURE' | 'TRUCK_ROLLOVER' | 'FALLEN_TREE' | 'AIRCRAFT_OBSTRUCTION'
export type Incident = LaneIncident | 'HARD_BRAKE'

/** The street fills up out of sight of the clock: `toSec` is when the visitor joins. `next` is a street still on its way. */
export interface Warming { toSec: number; next: LayoutId | null }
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
  warming: Warming | null
  /** What went wrong while preparing a street. */
  streetError: string | null
}

export const useControl = create<ControlState>(() => ({
  phase: 'home', request: null, roadId: null, compare: 'off', compareError: null, metricsOpen: false, resultsOpen: false, eventsOpen: false,
  armed: null, closureSec: 1800, brakeSec: 5, pendingSpeed: null, resumeSpeed: 60, note: null,
  warming: null, streetError: null,
}))
const set = useControl.setState
const get = useControl.getState
const sim = useSimulationStore.getState
const twin = useTwinStore.getState

const CLEAN = { armed: null, note: null, pendingSpeed: null, warming: null, streetError: null } as const

export function explain(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  if (message === 'Session unavailable') return 'Not connected to the engine. Try again when the connection returns.'
  if (/^HTTP 4(04|10)$/.test(message)) return 'This session has ended on the server. Start a new one.'
  if (message === 'HTTP 409') return currentEvening() ? 'This run is over. Start it again to keep going.' : 'The test has ended. Retest to run it again.'
  if (message === 'HTTP 429') return 'Too many actions at once. Wait a moment and try again.'
  if (/^HTTP 4/.test(message)) return 'The engine rejected this action here. Try a different target.'
  if (/^HTTP 5/.test(message)) return 'The engine hit an error. Try again.'
  return 'No confirmation from the engine. Check the map before trying again.'
}

// ---- Sessions

export async function startSession(request: SessionRequest): Promise<void> {
  twin().stop()
  set({ ...CLEAN, phase: 'sim', request, compare: 'off', compareError: null, eventsOpen: false, metricsOpen: false, resultsOpen: false, resumeSpeed: request.speedTarget || 60 })
  const evening = eveningFor(request.sceneId)
  if (evening && request.compare) return startPair(request, request.speedTarget)
  await sim().start(evening ? { ...request, speedTarget: 0 } : request)
  if (get().request !== request) return
  if (!sim().session) return set({ phase: 'home' })
  if (evening) await warmUp(evening.openSec, request.speedTarget)
}

/** Skip the minutes in which the street fills, then run. Playing starts only once both sides have arrived. */
async function warmUp(toSec: number, speed: Speed): Promise<void> {
  const { session } = sim(), evening = currentEvening()
  const current = () => sim().session === session, gone = () => !current() || sim().status === 'offline'
  if (!session) return
  set({ warming: { toSec, next: null } })
  try {
    await waitFor(() => sim().status === 'connected' && !!sim().snapshot, gone)
    if (sim().snapshot!.simSec < toSec) {
      await sim().sendCommand({ type: 'ADVANCE_TO', payload: { simSec: toSec } })
      await waitFor(() => (sim().snapshot?.simSec ?? 0) >= toSec, gone, 300_000)
    }
    await waitFor(() => sim().status === 'connected', gone)
    if (speed && toSec < (evening?.durationSec ?? Infinity)) await setSpeed(speed)
  } catch {
    if (current()) set({ streetError: 'The street could not skip ahead. Press play to run it from here.' })
  }
  if (current()) set({ warming: null })
}

const shownLayout = (): LayoutId => sim().session?.layout ?? get().request?.layout ?? 'existing'
/** One street at a time: swap to the other at the same moment. The camera stays, because the map is the same. */
export async function showStreet(layout: LayoutId): Promise<void> {
  const { request, compare, warming } = get(), { snapshot, status } = sim(), evening = currentEvening()
  if (!evening || !request || !snapshot || warming || status !== 'connected' || compare !== 'off' || shownLayout() === layout) return
  const toSec = Math.max(evening.openSec, snapshot.simSec), speed = snapshot.speedTarget, xray = sim().xray
  const { compare: _pair, ...single } = request, next: SessionRequest = { ...single, layout }
  set({ ...CLEAN, warming: { toSec, next: layout } })
  const outcome = await sim().replace({ ...next, speedTarget: 0 })
  if (outcome === 'superseded') return
  if (outcome === 'failed') return set({ warming: null, streetError: 'The other street did not start. Try again in a minute.' })
  sim().setXray(xray)
  set({ request: next })
  await warmUp(toSec, speed)
}

/** The comparison side's roads. Reusing a scene object already on screen reuses its geometry too. */
async function referenceScene(held: (RoadScene | null)[]): Promise<RoadScene> {
  const { scene, session } = sim()
  if (!scene || !session) throw new Error('Session unavailable')
  const version = session.referenceSceneVersion ?? scene.version
  const known = [scene, ...held].find(s => s?.version === version)
  if (known) return known
  const loaded = await loadScene(session.sceneId, session.referenceBundleId, currentEvening() ? 'existing' : undefined)
  if (loaded.version !== version) throw new Error('wrong reference roads')
  return loaded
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
    if (ticket === speedRequest) set({ pendingSpeed: null, streetError: null })
  } catch (error) {
    if (ticket === speedRequest) set({ pendingSpeed: null, resumeSpeed: sim().snapshot?.speedTarget || get().resumeSpeed, note: { state: 'error', text: explain(error) } })
  }
}

/** What the speed control should treat as current: the request in flight, else the confirmed value. */
const currentSpeed = (): Speed | null => get().pendingSpeed ?? sim().snapshot?.speedTarget ?? null
export function togglePause(): void {
  const speed = currentSpeed()
  if (speed !== null && !get().warming) void setSpeed(speed === 0 ? get().resumeSpeed : 0)
}
export function nudgeSpeed(by: 1 | -1): void {
  const speed = currentSpeed()
  if (speed !== null && !get().warming && stepSpeed(speed, by) !== speed) void setSpeed(stepSpeed(speed, by))
}

// ---- Incidents

async function run(text: string, input: CommandInput): Promise<void> {
  const pending: CommandNote = { state: 'pending', text: `${text}: waiting for the engine` }
  set({ armed: null, note: pending })
  try {
    const ack = await sim().sendCommand(input)
    if (get().note !== pending) return
    const { snapshot } = sim()
    // A blockage needs a gap in traffic first, which takes a while where there is one lane.
    const wait = currentEvening() && (input.type === 'TRUCK_ROLLOVER' || input.type === 'FALLEN_TREE') ? '. It appears at the next gap in traffic' : ''
    const where = get().compare === 'on' && currentEvening() && input.type !== 'HARD_BRAKE' ? ' on both streets' : ''
    set({ note: { state: 'done', text: snapshot ? `${text}: applied${where} at ${timeAt(snapshot, ack.appliedAtSimSec)}${wait}` : `${text}: applied${where}${wait}` } })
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
  // With two streets an incident lands on both, so a lane picked on the left counts too, if the right has it.
  const left = get().compare === 'on' && currentEvening() ? twin().selectedLaneId : null
  const laneId = selectedLaneId ?? sim().snapshot?.vehicles.find(v => v.id === selectedVehicleId)?.laneId ?? left
  if (laneId?.startsWith(':')) {
    return set({ armed: null, note: { state: 'error', text: 'That spot is inside a junction. Pick a lane before or after it.' } })
  }
  if (laneId && laneId === left && !sim().scene?.lanes.some(l => l.id === left)) {
    return set({ armed: null, note: { state: 'error', text: 'That lane does not exist in the city proposal. Pick one that both streets have.' } })
  }
  if (!laneId) return set({ armed: type, note: null })
  void run(eventLabel(type, sim().scene), { type, payload: { laneId, durationSec: get().closureSec } })
}

export const clearEvent = (eventId: string, label: string) =>
  run(`Clear ${label.toLowerCase()}`, { type: 'CLEAR', payload: { eventId } })
export const clearAll = () => run('Clear all', { type: 'CLEAR', payload: {} })

/** When an armed incident gets its target, fire it once. */
export function watchArmed(): () => void {
  const fire = (vehicle: boolean, lane: boolean) => {
    const { armed } = get()
    if (!armed || !(vehicle || (lane && armed !== 'HARD_BRAKE'))) return
    set({ armed: null })
    incident(armed)
  }
  const main = useSimulationStore.subscribe((now, before) => fire(
    !!now.selectedVehicleId && now.selectedVehicleId !== before.selectedVehicleId,
    !!now.selectedLaneId && now.selectedLaneId !== before.selectedLaneId))
  const left = useTwinStore.subscribe((now, before) => {
    if (now.selectedLaneId && now.selectedLaneId !== before.selectedLaneId && currentEvening()) fire(false, true)
  })
  return () => { main(); left() }
}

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
  const evening = currentEvening()
  if (!evening) return startPair(base)
  const request: SessionRequest = { ...base, compare: true, layout: 'proposal' }
  set({ request })
  return startPair(request, base.speedTarget)
}

let pair = 0
/** Start both sides together. They wait for play, except on an evening, which warms up and then runs at `play`. */
async function startPair(base: SessionRequest, play: Speed = 0): Promise<void> {
  const request: SessionRequest = { ...base, speedTarget: 0, compare: true }
  const xray = sim().xray, held = [sim().scene, twin().referenceScene], mine = ++pair
  set({ ...CLEAN, compare: 'starting', compareError: null })
  const current = () => mine === pair && get().compare === 'starting'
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
    if (!current()) return
    set({ compare: 'on', ...narrowPanels() })
  } catch {
    if (!current()) return
    twin().stop()
    set({ compare: 'off', compareError: currentEvening() ? 'Today’s street did not start. The city proposal is running on its own.'
      : 'The second universe did not start. Your run was reset and is paused.' })
  }
  const evening = currentEvening()
  if (mine === pair && evening) await warmUp(evening.openSec, play)
}

export function stopCompare(): void {
  const { request } = get()
  twin().stop()
  set({ compare: 'off', compareError: null })
  if (request?.layout && request.compare) { // the proposal goes on alone
    const { compare: _pair, ...single } = request
    set({ request: single })
  }
}

/** Open the restart notice, or leave comparison. */
export function toggleCompare(): void {
  const { compare } = get()
  if (compare === 'on') stopCompare()
  else if (compare === 'confirm') set({ compare: 'off' })
  else if (compare === 'off' && sim().status === 'connected' && !get().warming) set({ compare: 'confirm', compareError: null })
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
