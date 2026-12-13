import { useEffect } from 'react'
import type { RunReport, TrafficAlert } from '@interstate/contracts'
import { RunReport as Report } from '@interstate/contracts'
import fixture from '../../../../../packages/contracts/fixtures/run-report.json'
import { useSimulationStore } from '../../simulation'
import { useControl } from '../control'
import { useReports } from './reports'

/** The contract's example report, placed on whatever lanes this map has. Only for `?phase2=demo`. */
function sample(id: string, portals: { entry: string[]; exit: string[] }, lanes: { id: string; centerline: [number, number, number][] }[], bonus: number): RunReport {
  const [first, second] = portals.exit as [string, string], origin = portals.entry[0]!
  const row = (destination: string, completed: number, waiting: number) => ({ origin, destination, requested: 260, due: 240, unreachable: 0,
    waiting, traveling: 240 - completed - waiting, completed, removed: 0, admitted: 240 - waiting })
  const movements = [row(first, 150 + bonus, 40 - bonus), row(second, 181 - Math.round(bonus / 3), 12)]
  const total = (key: 'requested' | 'due' | 'unreachable' | 'waiting' | 'traveling' | 'completed' | 'removed' | 'admitted') => movements.reduce((n, m) => n + m[key], 0)
  const alert = (n: number, a: Partial<TrafficAlert> & Pick<TrafficAlert, 'kind'>): TrafficAlert => {
    const lane = lanes[Math.floor(lanes.length * n / 5)]!
    return { id: `demo-${n}`, laneIds: [lane.id], location: lane.centerline[lane.centerline.length >> 1]!, bundleId: 'a'.repeat(64),
      onsetSec: 600, clearedSec: null, durationSec: 300, peak: 18, state: 'active', ...a }
  }
  const groups = [{ id: 'exit', movements: [{ origin, destination: first }] }, { id: 'through', movements: [{ origin, destination: second }] }]
  const objectives = [{ id: 'arrivals', movementGroupId: 'exit', metric: 'completed' as const, operator: 'gte' as const, required: 200 },
    { id: 'through', movementGroupId: 'through', metric: 'completed' as const, operator: 'gte' as const, required: 170 },
    { id: 'routes', movementGroupId: 'exit', metric: 'unreachable' as const, operator: 'lte' as const, required: 0 }]
  return Report.parse({
    ...fixture, test: { ...fixture.test, id, movementGroups: groups, objectives, cutoffSec: 2700 }, status: 'partial', simSec: 900,
    totals: { requested: total('requested'), due: total('due'), unreachable: 0, waiting: total('waiting'), traveling: total('traveling'),
      completed: total('completed'), removed: 0, admitted: total('admitted') },
    movements, objectiveResults: objectives.map((o, i) => ({ ...o, observed: [150 + bonus, 181 - Math.round(bonus / 3), 0][i], state: i ? 'met' : 'pending' })),
    alerts: [alert(1, { kind: 'queue', movement: { origin, destination: first } }), alert(2, { kind: 'spillback', onsetSec: 720, durationSec: 180, peak: 9 }),
      alert(3, { kind: 'entrance_backlog', portalId: origin, onsetSec: 420, clearedSec: 660, durationSec: 240, peak: 31, state: 'cleared' })],
  })
}

export default function Demo() {
  const scene = useSimulationStore(s => s.scene)
  const started = useSimulationStore(s => s.snapshot?.scenarioId)
  useEffect(() => {
    if (!scene || !started) return
    const ids = (kind: string) => scene.portals.filter(p => p.kind === kind).map(p => p.id)
    const portals = { entry: ids('entry'), exit: ids('exit') }, lanes = scene.lanes.filter(l => !l.id.startsWith(':'))
    useReports.setState({ main: sample('demo', portals, lanes, 24), previous: sample('demo', portals, lanes, 0) })
    useControl.setState({ resultsOpen: true, metricsOpen: false })
  }, [scene, started])
  return null
}
