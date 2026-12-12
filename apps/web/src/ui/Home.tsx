import { useState, type FormEvent } from 'react'
import { ArrowRight, RotateCw, TriangleAlert } from 'lucide-react'
import type { SceneSummary } from '@interstate/contracts'
import { useSimulationStore } from '../simulation'
import { startSession } from './control'
import { toInstant } from './format'
import { Overview, useOverviewScene } from './Overview'
import { InterstateShield } from './Shield'

export const DEFAULT_START = { date: '2026-12-14', time: '07:30', seed: '42' }
const LATER = ['Exit 18W, George Washington Bridge', 'Exit 11, Garden State Parkway', 'I-80 at I-287, Parsippany']

const QUALITY: Record<SceneSummary['quality'], string> = {
  observed: 'Modeled traffic, calibrated using published counts',
  estimated: 'Modeled traffic, calibrated using published counts',
  synthetic: 'Synthetic traffic for demonstration, not calibrated',
}
export const trafficQualifier = (quality: SceneSummary['quality'] | undefined) =>
  quality ? QUALITY[quality] : 'Modeled traffic'

export function Home() {
  const scenes = useSimulationStore(s => s.scenes)
  const status = useSimulationStore(s => s.status)
  const error = useSimulationStore(s => s.error)
  const loadScenes = useSimulationStore(s => s.loadScenes)
  const [picked, setPicked] = useState<string | null>(null)
  const [form, setForm] = useState(DEFAULT_START)
  const [problem, setProblem] = useState<string | null>(null)

  const place = scenes.find(s => s.id === picked) ?? scenes.find(s => s.id === 'turnpike14') ?? scenes[0]
  const overview = useOverviewScene(place?.id)
  const isExit14 = !place || place.id === 'turnpike14'

  function submit(e: FormEvent) {
    e.preventDefault()
    const startTimeISO = toInstant(form.date, form.time)
    const seed = Number(form.seed)
    if (!startTimeISO) return setProblem('Enter a valid date and time.')
    if (!/^\d+$/.test(form.seed) || seed > 2147483647) return setProblem('Seed must be a whole number up to 2147483647.')
    if (!place) return
    setProblem(null)
    void startSession({ sceneId: place.id, seed, startTimeISO, speedTarget: 60 })
  }
  const edit = (key: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm({ ...form, [key]: e.target.value })

  return <main className="home">
    {overview && <Overview scene={overview} />}
    <div className="home-column">
      <h1 className="wordmark">Interstate</h1>
      <p className="pitch">Close a lane, flip a truck, then watch the backup grow.</p>

      <form className="exit-sign" onSubmit={submit} noValidate>
        {isExit14 && <div className="exit-tab" aria-hidden="true">EXIT <b>14</b></div>}
        <div className="sign">
          {isExit14
            ? <>
              <div className="sign-routes"><InterstateShield route="95" size={54} /><InterstateShield route="78" size={54} /></div>
              <h2><span className="sr">Exit 14, </span>NJ Turnpike<br />Newark Airport <span className="nowrap">(EWR)</span></h2>
            </>
            : <h2>{place.name}</h2>}

          {place
            ? <button className="start" type="submit">Start simulation <ArrowRight aria-hidden="true" /></button>
            : status === 'offline'
              ? <button className="start" type="button" onClick={() => void loadScenes()}><RotateCw aria-hidden="true" /> Retry connection</button>
              : <button className="start" type="button" disabled>{status === 'loading' ? 'Loading roads' : 'No roads available'}</button>}

          {place && <p className="sign-note">{trafficQualifier(place.quality)}. Scene {place.version}.</p>}

          <details>
            <summary>Date, time and seed</summary>
            <div className="fields">
              <label>Date<input type="date" value={form.date} onChange={edit('date')} /></label>
              <label>New Jersey time<input type="time" value={form.time} onChange={edit('time')} /></label>
              <label>Seed<input inputMode="numeric" value={form.seed} onChange={edit('seed')} /></label>
            </div>
            <p className="sign-note">Time of day sets demand. The same seed repeats the same vehicles.</p>
          </details>
        </div>
      </form>

      {(problem || (status === 'offline' && error)) && <p className="home-alert" role="alert">
        <TriangleAlert aria-hidden="true" />
        {problem ?? (place ? 'The simulation did not start. The engine may be down; try again.'
          : 'Cannot reach the simulation engine, so no roads are listed.')}
      </p>}

      {scenes.length > 1 && <div className="other-scenes" role="group" aria-label="Available roads">
        {scenes.map(s => <button key={s.id} type="button" aria-pressed={s.id === place?.id} onClick={() => setPicked(s.id)}>{s.name}</button>)}
      </div>}

      <section className="later">
        <h3>Coming later</h3>
        <ul>{LATER.map(name => <li key={name}>{name}</li>)}</ul>
      </section>
    </div>
  </main>
}
