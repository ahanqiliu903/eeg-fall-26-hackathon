import { Check, ChevronDown, ChevronUp, Circle, Flag, X } from 'lucide-react'
import { duration } from '../format'
import type { Condition } from './text'

export type GoalMode = 'pinned' | 'small' | 'dismissed'

const STATE = { pending: 'In progress', met: 'Met', missed: 'Missed' } as const

/** The optional goal of a test. Pinning or dismissing it changes only this panel. */
export function ObjectiveTracker({ aim, conditions, leftSec, mode, onMode }: {
  /** What the goal is about, in one line. */
  aim: string | null
  conditions: Condition[]; leftSec: number; mode: GoalMode; onMode(mode: GoalMode): void
}) {
  if (!conditions.length) return null
  if (mode === 'dismissed') return <button type="button" className="goal-resume" onClick={() => onMode('pinned')}><Flag aria-hidden="true" />Show goal</button>
  const met = conditions.filter(c => c.state === 'met').length, missed = conditions.some(c => c.state === 'missed')
  const verdict = missed ? 'Missed' : 'Met'
  const left = `${duration(leftSec < 60 ? leftSec : Math.ceil(leftSec / 60) * 60)} left`
  const pinned = mode === 'pinned'
  return <section className="sign goal" aria-label="Goal">
    <div className="panel-head"><Flag aria-hidden="true" />
      <h2>Goal</h2><span className="panel-sub">{leftSec <= 0 ? verdict : pinned ? left : `${met} of ${conditions.length} met`}</span>
      <button type="button" className="icon" aria-label={pinned ? 'Show less of the goal' : 'Pin the goal open'} title={pinned ? 'Show less' : 'Pin open'}
        aria-expanded={pinned} onClick={() => onMode(pinned ? 'small' : 'pinned')}>{pinned ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}</button>
      <button type="button" className="icon" aria-label="Dismiss the goal" title="Dismiss. You can keep playing without it" onClick={() => onMode('dismissed')}><X aria-hidden="true" /></button>
    </div>
    {pinned && aim && <p>{aim}</p>}
    {pinned && <ul>{conditions.map(p => {
      const Icon = p.state === 'met' ? Check : p.state === 'missed' ? X : Circle
      return <li key={p.id} data-state={p.state}>
        <Icon aria-label={STATE[p.state]} />
        <span>{p.text}</span><b>{p.observed}{p.operator === 'gte' && <small> of {p.required}</small>}</b>
        {p.operator === 'gte' && p.required > 0 && <progress max={p.required} value={Math.min(p.observed, p.required)} aria-hidden="true" />}
      </li>
    })}</ul>}
  </section>
}
