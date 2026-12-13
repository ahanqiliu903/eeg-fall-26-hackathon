import { ReplayManifest, type LayoutId, type ModeProgress, type PairedResult, type SimulationSnapshot } from '@interstate/contracts'

// What the recorded pair may be said to show. The wording follows docs/fifth/RESULTS.md: a difference that reversed
// or vanished in other runs has no direction, whatever this run printed.
export const CAVEAT = 'The model assumes nobody changes route, time or mode.'

export function verdictOf({ mode, existing, proposal }: PairedResult): string {
  const before = existing.value, after = proposal.value
  if (before === null || after === null) return 'Comparison unavailable'
  if (mode === 'car' || mode === 'taxi') return after > before * 1.5 ? 'Much slower' : 'No clear change'
  return mode === 'walk' && Math.abs(after - before) <= Math.max(2, before * .05) ? 'Little or no change' : 'No clear change'
}
const WHY: Partial<Record<PairedResult['mode'], string>> = {
  bike: 'Which street is quicker reverses between runs.',
  bus: 'The difference vanishes in some runs.',
}
export function noteOf(result: PairedResult, manifest: ReplayManifest): string | null {
  if (result.mode !== 'car') return verdictOf(result) === 'No clear change' ? WHY[result.mode] ?? null : null
  const ledger = manifest.layouts.proposal.ledger.find(t => t.mode === 'car')
  if (!ledger) return CAVEAT
  const n = (value: number) => value.toLocaleString('en-US')
  return `${ledger.waitingToEnter ? `${n(ledger.waitingToEnter)} of ${n(ledger.requested)} cars never got into the proposal before the run ended, so the average leaves them out.`
    : `All ${n(ledger.requested)} cars got into the proposal.`} ${CAVEAT}`
}

export interface Finding {
  id: string; label: string; unit: string; average: boolean
  values: Record<LayoutId, number | null>; matched: number; verdict: string; note: string | null
}
const SHOWN: [id: string, label: string][] = [
  ['walk.crossing_wait', 'Wait to cross at 50th'], ['walk.trip_time', 'Walking trip'], ['bike.trip_time', 'Bike trip'],
  ['bus.trip_time', 'Bus trip'], ['car.trip_time', 'Car trip'],
]
export const findingsOf = (manifest: ReplayManifest): Finding[] => SHOWN.flatMap(([id, label]) => {
  const result = manifest.results.find(r => r.id === id)
  return result ? [{
    id, label, unit: result.unit, average: result.statistic === 'mean', matched: result.matched ?? 0,
    values: { existing: result.existing.value, proposal: result.proposal.value },
    verdict: verdictOf(result), note: noteOf(result, manifest),
  }] : []
})
export const designOf = (manifest: ReplayManifest) => manifest.results.filter(r => r.kind === 'design_fact')

let pilot: Promise<ReplayManifest> | null = null
/** The published pair's own numbers, read when they are shown. */
export function loadPilot(): Promise<ReplayManifest> {
  return pilot ??= fetch(`${import.meta.env.BASE_URL}fifth/pilot/manifest.json`, { headers: { Accept: 'application/json' } })
    .then(async res => {
      if (!res.ok) throw new Error('HTTP ' + res.status)
      return ReplayManifest.parse(await res.json())
    }).catch(error => { pilot = null; throw error })
}

// ---- The run on screen

export type LiveMode = 'walk' | 'bike' | 'bus' | 'car'
export const LIVE_MODES: LiveMode[] = ['walk', 'bike', 'bus', 'car']
export const progressOf = (snapshot: SimulationSnapshot | null | undefined, mode: LiveMode): ModeProgress | null =>
  snapshot?.modes?.find(m => m.mode === mode) ?? null
