import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, RotateCw, TriangleAlert } from 'lucide-react'
import type { SceneSummary, SessionRequest, TestDefinition } from '@interstate/contracts'
import { useBuildStore } from '../build'
import { useViewStore } from '../render/view'
import { useSimulationStore } from '../simulation'
import { startSession, useControl } from './control'
import { formatDate, formatTime, toInstant } from './format'
import { clockOf, eveningOf } from './fifth/streets'
import { FIRST_OBJECTIVE, OBJECTIVES } from './results/objectives'
import { loadTests, useReports } from './results/reports'
import { canBuild } from './results/retest'
import { MiniMap, Overview, useOverviewScene } from './Overview'
import { DEFAULT_ROAD, pickRoad, roadChoices, scenarioOf, type RoadChoice } from './scenarios'
import './fifth/fifth.css'

const FifthComparison = lazy(() => import('./fifth/FifthComparison'))

export const DEFAULT_START = { date: '2026-12-14', time: '07:30', seed: '42' }

const QUALITY: Record<SceneSummary['quality'], string> = {
  observed: 'Modeled traffic, calibrated using published counts',
  estimated: 'Modeled traffic, calibrated using published counts',
  synthetic: 'Synthetic traffic for demonstration, not calibrated',
}
export const trafficQualifier = (quality: SceneSummary['quality'] | undefined) =>
  quality ? QUALITY[quality] : 'Modeled traffic'
const observations = (quality: SceneSummary['quality']) => quality === 'synthetic'
  ? 'None. No counts stand behind this traffic.'
  : 'Published historical counts set the scale of demand. There is no live feed.'

export function RoadCard({ choice: { scenario, summary }, selected, catalogReady }: { choice: RoadChoice; selected: boolean; catalogReady: boolean }) {
  const scene = useOverviewScene(summary)
  const available = !!summary || scenario.recording
  return <label className="road-card" data-selected={selected || undefined} data-disabled={!available || undefined}>
    <input type="radio" name="road" value={scenario.id} checked={selected} disabled={!available}
      onChange={() => useControl.setState({ roadId: scenario.id })} />
    <span className="road-map">{scene ? <MiniMap scene={scene} /> : scenario.recording && scenario.marker(34)}</span>
    <span className="road-name"><b>{scenario.name}</b>
      <small>{!available && catalogReady ? 'Not in the engine yet' : !summary && scenario.recording ? 'Recording only' : scenario.region}</small></span>
  </label>
}

const DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'long' })
const span = (t: TestDefinition) => `${formatTime(t.startTimeISO)} to ${formatTime(new Date(Date.parse(t.startTimeISO) + t.cutoffSec * 1000).toISOString())}`
const objectiveTitle = (id: string) => OBJECTIVES[id]?.title ?? id.replace(/[-_]/g, ' ')

export function Home() {
  const scenes = useSimulationStore(s => s.scenes)
  const status = useSimulationStore(s => s.status)
  const error = useSimulationStore(s => s.error)
  const loadScenes = useSimulationStore(s => s.loadScenes)
  const roadId = useControl(s => s.roadId)
  const [form, setForm] = useState(DEFAULT_START)
  const [problem, setProblem] = useState<string | null>(null)
  const [recordedOpen, setRecordedOpen] = useState(false)
  const [objectiveId, setObjectiveId] = useState(FIRST_OBJECTIVE)

  useEffect(() => useViewStore.setState({ opening: true }), [])
  useEffect(() => { if (scenes.length) void loadTests() }, [scenes])
  // A road the engine cannot run right now, but of which there is a recording.
  const recorded = !!roadId && !!scenarioOf(roadId).recording && !scenes.some(s => s.id === roadId)
  const place = recorded ? undefined : pickRoad(scenes, roadId)
  const overview = useOverviewScene(place)
  const catalog = useReports(s => s.tests)
  const objectives = catalog.filter(t => t.sceneId === place?.id)
  const test = objectives.find(t => t.id === objectiveId) ?? objectives[0]
  const evening = eveningOf(place)
  const road = scenarioOf((recorded ? roadId : place?.id) ?? DEFAULT_ROAD, place?.name)

  function submit(e: FormEvent) {
    e.preventDefault()
    begin(evening ? { compare: true, layout: 'proposal' } : {})
  }
  function begin(streets: Pick<SessionRequest, 'compare' | 'layout'>) {
    const startTimeISO = evening ? evening.startTimeISO : toInstant(form.date, form.time)
    const seed = Number(form.seed)
    if (!startTimeISO) return setProblem('Enter a valid date and time.')
    if (!/^\d+$/.test(form.seed) || seed > 2147483647) return setProblem('Seed must be a whole number up to 2147483647.')
    if (!place) return
    setProblem(null)
    useControl.setState({ roadId: place.id })
    void startSession({ sceneId: place.id, seed, startTimeISO, speedTarget: 1, ...streets })
  }
  async function take(t: TestDefinition) {
    setProblem(null)
    useControl.setState({ roadId: t.sceneId })
    const request = { sceneId: t.sceneId, seed: t.seed, startTimeISO: t.startTimeISO, speedTarget: 60, testId: t.id }
    await startSession(request)
    if (useControl.getState().request === request && useSimulationStore.getState().session) {
      useBuildStore.setState(useBuildStore.getInitialState())
    }
  }
  const edit = (key: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm({ ...form, [key]: e.target.value })

  if (recordedOpen && road.recording) {
    return <Suspense fallback={<main className="home"><p role="status">Opening the recording…</p></main>}>
      <FifthComparison onBack={() => setRecordedOpen(false)} />
    </Suspense>
  }
  return <main className="home">
    {overview && <Overview scene={overview} />}
    <div className="home-column">
      <h1 className="wordmark">Interstate</h1>
      <p className="pitch">Redesign a real interchange. See if you made traffic better.</p>

      <form className="exit-sign" onSubmit={submit} noValidate>
        <fieldset className="roads">
          <legend className="sr">Road</legend>
          {roadChoices(scenes).map(choice => <RoadCard key={choice.scenario.id} choice={choice}
            selected={choice.scenario.id === (recorded ? roadId : place?.id)} catalogReady={scenes.length > 0} />)}
        </fieldset>

        {road.tab && <div className="exit-tab" aria-hidden="true">{road.tab[0]} <b>{road.tab[1]}</b></div>}
        <div className="sign">
          <div className="sign-routes">{road.marker(54)}</div>
          <h2>{road.spoken && <span className="sr">{road.spoken}</span>}
            {road.sign.map(text => <span key={text} className="sign-line">{text}</span>)}</h2>

          {test && objectives.length > 1 && <div className="objective-choice">
            <label htmlFor="objective">Objective</label>
            <select id="objective" value={test.id} onChange={e => setObjectiveId(e.currentTarget.value)}>
              {objectives.map(t => <option key={t.id} value={t.id}>{objectiveTitle(t.id)}</option>)}
            </select>
          </div>}

          {recorded
            ? <button className="start" type="button" onClick={() => setRecordedOpen(true)}>Open the recording <ArrowRight aria-hidden="true" /></button>
            : place && test
            ? <button className="start" type="button" onClick={() => void take(test)}>Start building <ArrowRight aria-hidden="true" /></button>
            : place ? <button className="start" type="submit">{evening ? 'See before and after' : 'Start simulation'} <ArrowRight aria-hidden="true" /></button>
            : status === 'offline'
              ? <button className="start" type="button" onClick={() => void loadScenes()}><RotateCw aria-hidden="true" /> Retry connection</button>
              : <button className="start" type="button" disabled>{status === 'loading' ? 'Loading roads' : 'No roads available'}</button>}
          {evening && <button className="free-play" type="button" onClick={() => begin({ layout: 'existing' })}>Look at one street</button>}
          {recorded && <p className="sign-note">{status === 'loading' ? 'Looking for the simulation engine.' : 'The live street is not available right now.'} This is a recording of five simulated minutes, with the street today and the city’s proposal.</p>}
          {place && <p className="sign-note">{evening ? `${DAY.format(new Date(evening.startTimeISO))}, ${formatDate(evening.startTimeISO).replace(/^\w+, /, '')}, from ${formatTime(clockOf(evening, evening.openSec))}. Today’s street on the left and the city’s proposal on the right, with the same travelers.`
            : test ? `${DAY.format(new Date(test.startTimeISO))}, ${span(test)}. ${OBJECTIVES[test.id]?.brief ?? 'Find the jam, edit the roads, and test with the same drivers.'}`
            : canBuild(place.id) ? 'Watch the traffic, then build a road to relieve it.' : 'Watch the traffic and try events here. To build roads, choose the NJ Turnpike.'}</p>}

          {!recorded && <details>
            <summary>{evening ? 'Seed' : test ? 'Free play' : 'Date, time and seed'}</summary>
            <div className="fields">
              {!evening && <><label>Date<input type="date" value={form.date} onChange={edit('date')} /></label>
              <label>Local time (ET)<input type="time" value={form.time} onChange={edit('time')} /></label></>}
              <label>Seed<input inputMode="numeric" value={form.seed} onChange={edit('seed')} /></label>
            </div>
            <p className="sign-note">{evening ? 'Who travels and when is fixed. The seed changes small things, like how fast each person walks.' : 'Time of day sets demand. The same seed repeats the same vehicles.'}</p>
            {place && test && <button className="free-play" type="submit">Start simulation</button>}
          </details>}
          {place && <details>
            <summary>What is real here</summary>
            <dl className="real">
              <div><dt>Roads</dt><dd>{road.facts.roads}</dd></div>
              <div><dt>Traffic counts</dt><dd>{road.facts.traffic ?? observations(place.quality)}</dd></div>
              <div><dt>{road.facts.travelers ? 'Travelers' : 'Vehicles'}</dt><dd>{road.facts.travelers ?? `${trafficQualifier(place.quality)}. Not a forecast.`}</dd></div>
              <div><dt>Incidents</dt><dd>{road.facts.incidents ?? 'Fictional. They happen only when you place them.'}</dd></div>
              <div><dt>Scenery</dt><dd>{road.facts.scenery}</dd></div>
            </dl>
            <p className="sign-note">Scene {place.version}</p>
          </details>}
        </div>
      </form>

      {!recorded && (problem || (status === 'offline' && error)) && <p className="home-alert" role="alert">
        <TriangleAlert aria-hidden="true" />
        {problem ?? (place ? 'The simulation did not start. The engine may be down; try again.'
          : 'Cannot reach the simulation engine. A recording of Fifth Avenue still works: choose it above.')}
        {place && road.recording && <button type="button" onClick={() => setRecordedOpen(true)}>Open the recording</button>}
      </p>}
    </div>
  </main>
}
