import { create } from 'zustand'
import { z } from 'zod'
import { BuildDiagnostic, CompiledBundleReference, type DesignRevision, type SessionRequest, type TrafficAlert } from '@interstate/contracts'
import { useBuildStore } from '../../build'
import { useViewStore } from '../../render/view'
import { useSimulationStore } from '../../simulation'
import { retestSession, setSpeed, stopCompare, useControl, waitFor } from '../control'
import { base } from '../net'
import { OBJECTIVES, objectiveProblem } from './objectives'
import { matchingTest, useReports } from './reports'
import { spotOf } from './text'

// Draft to compiled roads to a running test. The run on screen stays until its replacement exists.
export type Stage = 'idle' | 'building' | 'starting' | 'running' | 'seeking'
export type Against = 'original' | 'previous'
interface Tested { revisionId: string; bundleId: string }
interface RetestState {
  stage: Stage
  /** Revision that was sent, to tell a changed draft from the one being tested. */
  sent: string | null
  error: string | null
  note: string | null
  /** Design the map shows. Null means the original roads. */
  tested: Tested | null
  /** The design tested before it, or null for the original roads. */
  earlier: Tested | null
  /** The problem the current design is meant to solve, from the run before it. */
  goal: TrafficAlert | null
  /** The problem the player last looked at, which becomes the goal of the next test. */
  chosen: TrafficAlert | null
  /** Simulated second the run in progress will stop at. */
  until: number | null
}
const FRESH: RetestState = { stage: 'idle', sent: null, error: null, note: null, tested: null, earlier: null, goal: null, chosen: null, until: null }
export const useRetest = create<RetestState>(() => FRESH)
const set = useRetest.setState, get = useRetest.getState
const sim = useSimulationStore.getState, build = useBuildStore.getState

/** The draft for this map once it holds an edit. An empty one is the original roads. */
export function draftOf(draft: DesignRevision | null, mapId: string | null): DesignRevision | null {
  return draft && draft.baseSceneId === mapId && draft.edits.length ? draft : null
}
export const isNewer = (draft: DesignRevision | null, tested: Tested | null) =>
  (draft?.revisionId ?? null) !== (tested?.revisionId ?? null)

const testOf = (request: SessionRequest) => {
  const { tests } = useReports.getState()
  return tests.find(t => t.id === request.testId) ?? matchingTest(tests, request)
}
/**
 * Where a test of the draft stops. Once a problem is known, at the moment the player was watching it, so both runs can
 * be compared there. Until then at the end of the test.
 */
export function stopFor(request: SessionRequest, simSec: number, problem: TrafficAlert | null | undefined): number | null {
  return problem ? Math.max(simSec, problem.onsetSec) : testOf(request)?.cutoffSec ?? null
}

class BuildRefused extends Error {}
// The compiler names lanes by id in this one, which the player cannot look up.
const PLAIN: Record<string, string> = {
  CROSSING_CLEARANCE: 'The new road runs too close to another road. Remove it, then try the Straight shape or other points.',
}
async function compile(draft: DesignRevision): Promise<CompiledBundleReference> {
  const res = await fetch(base + '/api/designs/compile', {
    method: 'POST', credentials: 'omit', signal: AbortSignal.timeout(30_000),
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft),
  })
  if (res.ok) return CompiledBundleReference.parse(await res.json())
  if (res.status === 422) {
    const refusal = z.object({ diagnostics: z.array(BuildDiagnostic) }).safeParse(await res.json().catch(() => null))
    if (!refusal.success) throw new BuildRefused('The road builder cannot read this design. Undo the last change and try again.')
    const { diagnostics } = refusal.data, first = diagnostics.find(d => d.severity === 'error')
    build().applyDiagnostics(draft.revisionId, diagnostics)
    throw new BuildRefused(first ? PLAIN[first.code] ?? first.message : 'Check the marked road.')
  }
  throw new BuildRefused(res.status === 413 ? 'This design has too many edits to send.'
    : res.status === 429 ? 'Too many builds in a short time. Wait a minute.' : 'The road builder did not answer. Try again.')
}

let ticket = 0
const CHANGED = 'You changed the design while it was being prepared. Test it again to see the new one.'

async function run(against: Against | null, pickStop: (request: SessionRequest, simSec: number, problem: TrafficAlert | null) => number | null): Promise<void> {
  const { request } = useControl.getState(), { mapId, snapshot } = sim(), { tested, earlier, chosen, goal } = get()
  if (!request || !mapId) return
  const mine = ++ticket, draft = draftOf(build().draft, mapId)
  const current = () => mine === ticket
  // An older draft's answer must not reach the screen, whether or not it was sent again.
  const same = () => current() && (draftOf(build().draft, mapId)?.revisionId ?? null) === (draft?.revisionId ?? null)
  const stop = (patch: Partial<RetestState>) => { if (current()) set({ stage: 'idle', ...patch }) }

  const problem = chosen ?? objectiveProblem(snapshot?.alerts ?? useReports.getState().main?.alerts ?? [], request.testId) ?? goal
  const until = pickStop(request, snapshot?.simSec ?? 0, problem)
  set({ stage: draft ? 'building' : 'starting', sent: draft?.revisionId ?? null, error: null, note: null, until })
  useSimulationStore.setState({ replaceError: null })
  try {
    const bundle = draft && await compile(draft)
    if (!current()) return
    if (!same()) return stop({ note: CHANGED })
    set({ stage: 'starting' })
    const { bundleId: _old, referenceBundleId: _side, compare: _compare, ...common } = request
    // Free play that starts like the official test is measured by it from here on.
    const testId = testOf(common)?.id, newer = isNewer(draft, tested), before = newer ? tested : earlier
    const next: SessionRequest = {
      ...common, ...(testId ? { testId } : {}), speedTarget: until ? 0 : useControl.getState().resumeSpeed, ...(bundle ? { bundleId: bundle.bundleId } : {}),
      ...(against ? { compare: true, ...(against === 'previous' && before ? { referenceBundleId: before.bundleId } : {}) } : {}),
    }
    // The editor learns of the new roads in the same moment the map shows them, or its picks would miss.
    const outcome = await retestSession(next, () => same() && (!bundle || build().acceptBundle(bundle)))
    if (!current()) return
    if (outcome === 'failed') return stop({ error: sim().replaceError ?? 'The test did not start. Try again.' })
    if (outcome === 'superseded') return stop({ note: CHANGED })
    build().leave()
    set({ tested: bundle && { revisionId: bundle.revisionId, bundleId: bundle.bundleId }, earlier: before, chosen: null, goal: problem })
    if (until) await advance(until, current)
    stop({})
  } catch (error) {
    stop({ error: error instanceof BuildRefused ? error.message : 'The road builder did not answer. Try again.' })
  }
}

/** Test the draft against the same drivers from the common start time. */
export const retest = () => run(null, stopFor)
/** Run the design beside the original or the design before it, to the end of the test. */
export const compareDesign = (against: Against) => run(against, (request, simSec) => testOf(request)?.cutoffSec ?? (simSec || null))

/** Skip ahead on the run on screen, paused on arrival. */
async function skip(simSec: number, current: () => boolean): Promise<void> {
  const { session } = sim()
  const gone = () => !current() || sim().session !== session || sim().status === 'offline'
  await waitFor(() => sim().status === 'connected', gone)
  if (sim().snapshot?.speedTarget) await setSpeed(0)
  if ((sim().snapshot?.simSec ?? 0) >= simSec) return
  await sim().sendCommand({ type: 'ADVANCE_TO', payload: { simSec } })
  await waitFor(() => (sim().snapshot?.simSec ?? 0) >= simSec, gone, 180_000)
}
async function advance(until: number, current: () => boolean): Promise<void> {
  set({ stage: 'running' })
  try { await skip(until, current) } catch {
    if (current()) set({ error: 'The test could not skip ahead. Press play to run it from here.' })
  }
}

const HOP_SEC = 60
/** Skip the quiet minutes at the start. The engine finds problems as it goes, so this looks in short hops. */
export async function jumpToJam(): Promise<void> {
  const { request } = useControl.getState(), mine = ++ticket, current = () => mine === ticket
  const test = request && testOf(request)
  if (!test) return
  const { id, cutoffSec: end } = test
  set({ stage: 'seeking', error: null, note: null })
  try {
    let found = objectiveProblem(sim().snapshot?.alerts ?? [], id)
    while (current() && !found && (sim().snapshot?.simSec ?? 0) < end) {
      await skip(Math.min(end, (sim().snapshot?.simSec ?? 0) + HOP_SEC), current)
      found = objectiveProblem(sim().snapshot?.alerts ?? [], id)
    }
    if (!current()) return
    const quiet = OBJECTIVES[id]?.atProblem ? 'No lasting jam formed on the roads for this objective.' : 'No lasting jam formed in this test.'
    set({ stage: 'idle', note: found ? null : quiet })
    if (found) showProblem(found)
  } catch {
    if (current()) set({ stage: 'idle', error: 'The run could not skip ahead. Press play to continue.' })
  }
}
/** Look at a problem on the road. It also becomes the one the next test is judged on. */
export function showProblem(alert: TrafficAlert, side: 'main' | 'reference' = 'main'): void {
  if (side === 'main' && alert.kind !== 'unreachable') set({ chosen: alert })
  useViewStore.getState().go({ kind: 'place', at: spotOf(alert) })
}

export const canBuild = (mapId: string | null) => mapId === 'turnpike14'
/** Open the editor on the design on screen. The camera and the draft stay as they are. */
export function editDesign(): void {
  if (useControl.getState().compare !== 'off') stopCompare()
  const { mapId, scene, snapshot } = sim()
  if (!mapId || !scene) return
  const fresh = build().draft?.baseSceneId !== mapId
  if (!build().begin(mapId, scene)) return
  // Curved ramps require more clearance than most first attempts can provide.
  if (fresh) build().setShape('straight')
  useViewStore.getState().setTracking(false)
  set({ error: null, note: null })
  if (snapshot?.speedTarget) void setSpeed(0)
}

/** Stop waiting. Whatever is on screen stays, and a late answer is dropped. */
export function cancelRetest(): void {
  const { stage } = get()
  ticket++
  sim().cancelReplace()
  if (stage === 'running' || stage === 'seeking') void setSpeed(0)
  set({ stage: 'idle' })
}

// Leaving the map ends everything that was under way for it.
useControl.subscribe((now, before) => {
  if (now.phase === before.phase) return
  ticket++
  set(FRESH)
})
