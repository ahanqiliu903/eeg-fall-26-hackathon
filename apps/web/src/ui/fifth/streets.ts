import type { LayoutId, SceneSummary } from '@interstate/contracts'
import { useSimulationStore } from '../../simulation'

// A road that exists as two streets: today's and the city's proposal. The engine's catalog says which roads do.
// It has one prepared evening and opens after a warm-up, so the street is already busy.
export interface Evening { startTimeISO: string; openSec: number; durationSec: number }
export const eveningOf = (summary: SceneSummary | null | undefined): Evening | null =>
  summary?.layouts && summary.window ? summary.window : null

export const STREETS: Record<LayoutId, { name: string; detail: string; spoken: string }> = {
  existing: { name: 'Today', detail: 'The street as it is', spoken: 'today’s street' },
  proposal: { name: 'City proposal', detail: 'Modeled design', spoken: 'the city proposal' },
}
export const clockOf = (evening: Evening, simSec: number) =>
  new Date(Date.parse(evening.startTimeISO) + simSec * 1000).toISOString()

type Store = ReturnType<typeof useSimulationStore.getState>
const running = (s: Store) => eveningOf(s.scenes.find(x => x.id === s.session?.sceneId))
/** The evening of the road on screen, or null on every road that is a single street. */
export const useEvening = () => useSimulationStore(running)
export const currentEvening = () => running(useSimulationStore.getState())
export const eveningFor = (sceneId: string) => eveningOf(useSimulationStore.getState().scenes.find(x => x.id === sceneId))
