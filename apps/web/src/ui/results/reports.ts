import { useEffect } from 'react'
import { z } from 'zod'
import { create } from 'zustand'
import { RunReport, TestDefinition, type SessionRequest } from '@interstate/contracts'
import { useSimulationStore } from '../../simulation'
import { useControl } from '../control'
import { pathId, request } from '../net'
import { comparable } from './text'

// Measured results of the runs on screen, plus those of the design tested before.
interface ReportState {
  tests: TestDefinition[]
  main: RunReport | null
  reference: RunReport | null
  previous: RunReport | null
}
export const useReports = create<ReportState>(() => ({ tests: [], main: null, reference: null, previous: null }))
const get = useReports.getState, set = useReports.setState

/** Official tests are optional: without one the map still runs, just without a goal or a report. */
export async function loadTests(): Promise<void> {
  try { set({ tests: await request('/api/tests', z.array(TestDefinition).max(64)) }) } catch { /* Free play. */ }
}
/** Free play can inherit a test only when its time and seed identify a single one. */
export function matchingTest(tests: TestDefinition[], r: Pick<SessionRequest, 'sceneId' | 'seed' | 'startTimeISO'>) {
  const matches = tests.filter(t => t.sceneId === r.sceneId && t.seed === r.seed && Date.parse(t.startTimeISO) === Date.parse(r.startTimeISO))
  return matches.length === 1 ? matches[0] : undefined
}

const EVERY_MS = 2000

async function refresh(): Promise<void> {
  const { session, status, snapshot } = useSimulationStore.getState(), { main } = get()
  if (!session || !snapshot || status !== 'connected' || main?.status === 'complete' || main?.simSec === snapshot.simSec) return
  const load = (id: string) => request(`/api/sessions/${pathId(id)}/report`, RunReport)
  const [now, reference] = await Promise.all([load(session.scenarioId), session.baselineId ? load(session.baselineId).catch(() => null) : null])
  if (useSimulationStore.getState().session !== session) return
  set({ main: now, reference })
  // Time to look at results: the end of a test, or the moment of the run before that the player was watching.
  if (now.status === 'complete' || comparable(now, get().previous)) useControl.setState({ resultsOpen: true, metricsOpen: false })
}

export function useReportPolling(): void {
  const key = useSimulationStore(s => s.session?.scenarioId)
  const testing = useControl(s => !!s.request?.testId)
  useEffect(() => {
    const { main, previous } = get()
    set({ main: null, reference: null, previous: main ?? previous })
    if (!key || !testing) return
    let busy = false
    const timer = setInterval(() => {
      if (busy) return
      busy = true
      refresh().catch(() => { /* The next round tries again. */ }).finally(() => { busy = false })
    }, EVERY_MS)
    return () => clearInterval(timer)
  }, [key, testing])
  useEffect(() => () => set({ main: null, reference: null, previous: null }), [])
}
