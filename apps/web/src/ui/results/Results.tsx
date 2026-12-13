import { ArrowDown, ArrowUp, CircleCheck, CircleX, Equal, Scale, X } from 'lucide-react'
import type { MovementTotals, RunReport } from '@interstate/contracts'
import { NO_VALUE, count } from '../format'
import { objectiveProblem } from './objectives'
import { arrivals, biggestChanges, comparable, fateOf, goalOf, verdictOf, type Places, type Verdict } from './text'

const MEASURES: [label: string, key: keyof MovementTotals][] = [
  ['Planned trips', 'requested'], ['Due to leave so far', 'due'], ['Got onto the road', 'admitted'], ['Arrived', 'completed'],
  ['Still driving', 'traveling'], ['Waiting to enter', 'waiting'], ['No route left', 'unreachable'], ['Taken off the road', 'removed'],
]
const VERDICT: Record<Verdict, { title: string; detail: string | null; icon: typeof X }> = {
  improved: { title: 'Improved', detail: null, icon: ArrowUp },
  worsened: { title: 'Worsened', detail: null, icon: ArrowDown },
  mixed: { title: 'Mixed result', detail: 'Some drivers gained and others lost.', icon: Scale },
  unclear: { title: 'Inconclusive', detail: 'The difference is too small to call.', icon: Equal },
}
const signed = (n: number) => n === 0 ? 'no change' : `${count(Math.abs(n))} ${n > 0 ? 'more' : 'fewer'}`

/** The measured outcome of one run: what changed, for whom and where. Everything else waits behind Details. */
export function Results({ report, other, otherName, outdated, time, places, onClose }: {
  report: RunReport; other: RunReport | null; otherName: string
  /** The report belongs to an earlier design than the draft or the map. */
  outdated: boolean
  time: string; places: Places; onClose?(): void
}) {
  const before = comparable(report, other) ? other : null, t = report.totals, final = report.status === 'complete'
  const groups = arrivals(report, before, places), { better, worse } = biggestChanges(groups)
  // Halfway through, a few early arrivals prove nothing. The verdict waits for the end.
  const verdict = final && before ? VERDICT[verdictOf(report, before, places)] : null
  const goal = goalOf(report, places), Icon = goal ? goal.met ? CircleCheck : CircleX : verdict?.icon
  const jam = before && objectiveProblem(before.alerts, report.test.id)
  const now = objectiveProblem(report.alerts.filter(a => a.state === 'active'), report.test.id)
  const onTheWay = t.traveling + t.removed
  return <section className="sign results" aria-label="Results">
    <div className="panel-head">{Icon && <Icon aria-hidden="true" className="verdict" />}<h2>{goal ? goal.met ? 'Goal met' : 'Goal missed' : verdict ? verdict.title : final ? 'Test finished' : 'Results so far'}</h2>
      {outdated && <span className="tag">Previous design</span>}
      {onClose && <button type="button" className="icon" aria-label="Close results" onClick={onClose}><X aria-hidden="true" /></button>}</div>
    {goal && <p><strong>{goal.detail}</strong>{verdict && ` ${verdict.title} overall.`}</p>}
    <p className="panel-sub">{verdict?.detail && `${verdict.detail} `}{before ? `Compared with ${otherName}, same drivers, at ${time}.${final ? '' : ' The verdict comes at the end of the test.'}`
      : other ? `${time}. The comparison with ${otherName} comes when both reach the same time.`
      : `${time}. Nothing to compare with yet.`}</p>
    <dl className="outcome">
      <div><dt>Arrived</dt><dd><strong>{count(t.completed)}</strong> of {count(t.requested)} planned</dd>
        {before && <dd className="delta">{signed(t.completed - before.totals.completed)}</dd>}</div>
      <div><dt>Waiting to enter</dt><dd><strong>{count(t.waiting)}</strong></dd>
        {before && <dd className="delta">{signed(t.waiting - before.totals.waiting)}</dd>}</div>
    </dl>
    {(jam || now) && <p>{jam ? fateOf(jam, report.alerts, places, before.alerts, final) : 'There is a traffic jam now. See Traffic problems.'}</p>}
    <p className="panel-sub">Not arrived: {count(onTheWay)} still driving, {count(t.waiting)} waiting to enter{t.unreachable ? `, ${count(t.unreachable)} with no route left` : ''}
      {t.requested > t.due ? `, ${count(t.requested - t.due)} not due yet` : ''}.</p>
    <details>
      <summary>Details</summary>
      {(better || worse) && <ul className="results-changes" aria-label={`Compared with ${otherName}`}>
        {better && <li data-kind="better"><ArrowUp aria-label="More" /><span>{better}</span></li>}
        {worse && <li data-kind="worse"><ArrowDown aria-label="Fewer" /><span>{worse}</span></li>}
      </ul>}
      <table className="metrics-table">
        <thead className={before ? undefined : 'sr'}><tr><th scope="col"><span className="sr">Measure</span></th>{before && <th scope="col">Before</th>}<th scope="col">Now</th></tr></thead>
        <tbody>
          {MEASURES.filter(([, key]) => key !== 'removed' || t.removed || before?.totals.removed).map(([label, key]) => <tr key={key}>
            <th scope="row">{label}</th>{before && <td>{count(before.totals[key])}</td>}<td>{count(t[key])}</td></tr>)}
        </tbody>
        <tbody><tr className="results-split"><th scope="colgroup" colSpan={before ? 3 : 2}>Arrived, by group</th></tr>
          {groups.map(g => <tr key={g.name}><th scope="row">{g.name.replace(/^drivers (\w)/, (_, c: string) => c.toUpperCase())}</th>
            {before && <td>{g.before === null ? NO_VALUE : count(g.before)}</td>}<td>{count(g.arrived)}</td></tr>)}
        </tbody>
      </table>
      <p className="panel-sub">Modeled traffic, not a forecast. Changes under 2% are treated as too small to call.</p>
    </details>
  </section>
}
