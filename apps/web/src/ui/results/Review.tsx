import '../../styles/review.css'
import { useEffect, useState } from 'react'
import type { RoadScene, SimulationSnapshot, TrafficAlert } from '@interstate/contracts'
import { useShallow } from 'zustand/react/shallow'
import { useBuildDraft, useBuildStore } from '../../build'
import { useViewStore, type Mark } from '../../render/view'
import { useSimulationStore } from '../../simulation'
import { useTwinStore } from '../compare/twin'
import { useControl } from '../control'
import { StreetBar } from '../fifth/StreetBar'
import { STREETS, useEvening } from '../fifth/streets'
import { formatTime } from '../format'
import { scenarioOf } from '../scenarios'
import { ActionBar, type Mode } from './ActionBar'
import { ObjectiveTracker, type GoalMode } from './ObjectiveTracker'
import { OBJECTIVES, objectiveProblem } from './objectives'
import { ProblemList, type ProblemRow } from './ProblemList'
import { useReportPolling, useReports } from './reports'
import { Results } from './Results'
import { canBuild, cancelRetest, compareDesign, draftOf, editDesign, isNewer, jumpToJam, retest, showProblem, useRetest } from './retest'
import { alertText, conditionsOf, instantAt, portalName, samePlace, sharedExit, spotOf, type Places } from './text'

// Connects the review panels to the live stores. Each renders nothing until the engine sends its data.

const clockAt = (snapshot: SimulationSnapshot, simSec: number) => formatTime(instantAt(snapshot, simSec))

export function rowsOf(alerts: TrafficAlert[], scenes: Places, snapshot: SimulationSnapshot, side: 'main' | 'reference'): ProblemRow[] {
  const exits = new Map<string, TrafficAlert[]>(), single: TrafficAlert[] = []
  for (const a of alerts) {
    const exit = a.kind === 'unreachable' && a.state === 'active' && a.movement?.destination
    if (exit) exits.set(exit, [...exits.get(exit) ?? [], a]); else single.push(a)
  }
  // An exit nobody can reach is one problem, however many entrances it cuts off.
  const closed = [...exits].flatMap(([exit, cut]): ProblemRow[] => {
    if (cut.length < 3) { single.push(...cut); return [] }
    const trips = cut.reduce((n, a) => n + Math.round(a.count ?? a.peak), 0)
    return [{ key: `${side} ${cut[0]!.bundleId} no way to ${exit}`, what: `No way to ${portalName(exit, scenes)}`, where: '', active: true,
      when: `Since ${clockAt(snapshot, Math.min(...cut.map(a => a.onsetSec)))}`, size: `${trips} trips cut off so far, from ${cut.length} entrances`, onFocus: () => showProblem(cut[0]!, side) }]
  })
  return [...closed, ...single.sort((a, b) => Number(b.state === 'active') - Number(a.state === 'active') || a.onsetSec - b.onsetSec).map(a => ({
    key: `${side} ${a.bundleId} ${a.id}`, ...alertText(a, scenes), ...(a.title ? { where: '' } : {}), active: a.state === 'active',
    when: a.clearedSec === null ? `Since ${clockAt(snapshot, a.onsetSec)}` : `${clockAt(snapshot, a.onsetSec)} to ${clockAt(snapshot, a.clearedSec)}`,
    onFocus: () => showProblem(a, side),
  }))]
}

const SIGN: Partial<Record<TrafficAlert['kind'], string>> = { queue: 'Traffic jam', spillback: 'Backed up', entrance_backlog: 'Waiting to enter' }
const marksOf = (alerts: TrafficAlert[]): Mark[] => alerts.flatMap(a => {
  const text = SIGN[a.kind]
  return text && a.state === 'active' ? [{ key: a.id, at: spotOf(a), text, past: false }] : []
})
/** Put signs on the road at the trouble, and where the trouble used to be once a design got rid of it. */
function useMarks(main: TrafficAlert[], other: TrafficAlert[], simSec: number): void {
  const { goal, stage } = useRetest()
  const gone = goal && stage === 'idle' && simSec >= goal.onsetSec && !main.some(a => a.state === 'active' && samePlace(a, goal))
  const marks = [...marksOf(main), ...gone ? [{ key: 'before', at: spotOf(goal), text: 'The jam was here', past: true }] : []], twinMarks = marksOf(other)
  const key = JSON.stringify([marks, twinMarks])
  useEffect(() => {
    useViewStore.setState({ marks, twinMarks })
    return () => useViewStore.setState({ marks: [], twinMarks: [] })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
}

function Problems({ snapshot, scene, base }: { snapshot: SimulationSnapshot; scene: RoadScene; base: RoadScene | null }) {
  const comparing = useControl(s => s.compare === 'on'), building = useBuildStore(s => s.active)
  const report = useReports(s => s.main)
  const other = useTwinStore(s => comparing ? s.frames.at(-1) : undefined)
  const otherScene = useTwinStore(s => s.referenceScene) ?? scene
  const alerts = snapshot.alerts ?? report?.alerts ?? [], otherAlerts = other?.alerts?.filter(a => a.onsetSec <= snapshot.simSec) ?? []
  useMarks(alerts, otherAlerts, snapshot.simSec)
  const rows = rowsOf(alerts, [scene, base], snapshot, 'main'), evening = useEvening()
  const [right, left] = evening ? [STREETS.proposal.name, STREETS.existing.name] : ['Right side', 'Left side']
  return <ProblemList key={String(comparing || building)} folded={comparing || building}
    groups={comparing ? [{ label: right!, rows }, { label: left!, rows: rowsOf(otherAlerts, [otherScene, base], snapshot, 'reference') }] : [{ label: null, rows }]} />
}

function Goal({ snapshot, scene, base }: { snapshot: SimulationSnapshot; scene: RoadScene; base: RoadScene | null }) {
  const testId = useControl(s => s.request?.testId)
  const [mode, setMode] = useState<GoalMode>(() => testId && OBJECTIVES[testId]?.atProblem ? 'pinned' : 'small')
  // The map comes first. Drawing and comparing need the room even when the player had it pinned.
  const tight = useBuildStore(s => s.active), comparing = useControl(s => s.compare === 'on')
  useEffect(() => { if (tight || comparing) setMode(m => m === 'pinned' ? 'small' : m) }, [tight, comparing])
  const report = useReports(s => s.main)
  const test = useReports(s => s.main?.test ?? s.tests.find(t => t.id === testId))
  const progress = snapshot.objectiveProgress ?? report?.objectiveResults
  if (!test || !progress?.length) return null
  const exit = sharedExit(test, [scene, base]), end = clockAt(snapshot, test.cutoffSec)
  return <ObjectiveTracker mode={mode} onMode={setMode} leftSec={test.cutoffSec - snapshot.simSec}
    aim={exit ? `Get drivers to ${exit} by ${end}` : `By ${end}`} conditions={conditionsOf(test, progress, [scene, base])} />
}

/** The bottom centre of the screen: what state the roads are in, and the one thing to do next. */
export function NextStep() {
  const evening = useEvening()
  return evening ? <StreetBar evening={evening} /> : <RoadStep />
}

function RoadStep() {
  const { stage, error: failure, sent, note, tested, earlier, until } = useRetest()
  const { mapId, scene, snapshot, status, scenes } = useSimulationStore()
  const { compare, eventsOpen, request } = useControl()
  const { active: building, scene: base } = useBuildStore(useShallow(s => ({ active: s.active, scene: s.scene })))
  const draft = draftOf(useBuildDraft().draft, mapId), newer = isNewer(draft, tested)
  // A complaint about a draft that has since been undone or changed no longer applies.
  const error = sent === (draft?.revisionId ?? null) ? failure : null
  const test = useReports(s => s.tests.find(t => t.id === request?.testId))
  const jam = objectiveProblem(snapshot?.alerts?.filter(a => a.state === 'active') ?? [], test?.id)
  const mode: Mode = !canBuild(mapId) ? 'watch' : compare === 'on' ? 'compare' : newer ? 'draft' : tested ? 'tested' : building ? 'build' : 'observe'
  const buildable = scenes.find(s => canBuild(s.id))
  const hint = note ?? {
    observe: jam ? `Traffic is backing up on ${alertText(jam, [scene, base]).where}. Build a road to relieve it.` : 'Watch where traffic backs up, then build a road to relieve it.',
    build: 'Click a lane to start a ramp, then click the lane it should join.',
    draft: 'Same drivers and start time, on your new roads.',
    tested: building ? 'Nothing changed since the last test. Draw or select a road to keep going.' : 'See your roads beside the original, up to the end of the test.',
    compare: 'Same drivers and same time on both sides.',
    watch: compare === 'on' ? 'Same drivers on both sides. Events change only the right one.'
      : `Watch the traffic, or try an event.${buildable ? ` To build roads, choose the ${scenarioOf(buildable.id).sign[0]} map.` : ''}`,
  }[mode]
  return <ActionBar mode={mode} stage={stage} playing={!!snapshot?.speedTarget} connected={status === 'connected'} again={!!tested} building={building}
    design={mode === 'compare' && tested ? 'Original and tested design' : newer ? 'Draft, not tested' : tested ? 'Tested design' : 'Original roads'}
    stop={until && snapshot ? clockAt(snapshot, until) : null} share={until ? Math.min(1, (snapshot?.simSec ?? 0) / until) : 0}
    hint={hint} error={error} jam={jam ? 'show' : mode === 'observe' && test && snapshot && snapshot.simSec < test.cutoffSec ? 'find' : null}
    canComparePrevious={!!earlier} eventsOpen={eventsOpen} onBuild={editDesign} onTest={() => void retest()} onCompare={against => void compareDesign(against)}
    onJam={() => jam ? showProblem(jam) : void jumpToJam()} onEvents={() => useControl.setState({ eventsOpen: !eventsOpen, armed: null })} onCancel={cancelRetest} />
}

/** The goal of the test, and what is going wrong where. */
export function Review() {
  const scene = useSimulationStore(s => s.scene)
  const snapshot = useSimulationStore(s => s.snapshot)
  const base = useBuildStore(s => s.scene)
  const building = useBuildStore(s => s.active)
  useReportPolling()
  // The build panel needs the right edge. What was open there returns afterwards.
  useEffect(() => {
    if (!building) return
    const { metricsOpen, resultsOpen } = useControl.getState()
    useControl.setState({ metricsOpen: false, resultsOpen: false, eventsOpen: false, armed: null })
    return () => { const now = useControl.getState(); if (!now.metricsOpen && !now.resultsOpen) useControl.setState({ metricsOpen, resultsOpen }) }
  }, [building])
  if (!scene) return null
  return <div className="review">
    {snapshot && <Goal snapshot={snapshot} scene={scene} base={base} />}
    {snapshot && <Problems snapshot={snapshot} scene={scene} base={base} />}
  </div>
}

export function ResultsPanel() {
  const { main, reference, previous } = useReports()
  const { scene, mapId, session } = useSimulationStore()
  const base = useBuildStore(s => s.scene)
  const { tested, stage } = useRetest()
  const draft = draftOf(useBuildDraft().draft, mapId)
  const { resultsOpen, compare } = useControl()
  const report = main ?? previous, other = main && (reference ?? previous)
  if (!resultsOpen || !report || stage !== 'idle') return null
  const version = reference ? session?.referenceSceneVersion : previous?.bundle.sceneVersion, ofOriginal = !base || version === base.version
  return <div className="results-slot" data-compare={compare === 'on' || undefined}>
    <Results report={report} other={other} otherName={ofOriginal ? 'the original roads' : other?.bundle.bundleId === report.bundle.bundleId ? 'the last run of these roads' : 'your previous design'}
      outdated={!main || isNewer(draft, tested)} places={[scene, base]} onClose={() => useControl.setState({ resultsOpen: false })}
      time={formatTime(new Date(Date.parse(report.test.startTimeISO) + report.simSec * 1000).toISOString())} />
  </div>
}
