import { useState } from 'react'
import { ChevronDown, ChevronUp, Undo2, X } from 'lucide-react'

export interface ProblemRow {
  key: string
  what: string
  where: string
  size: string
  when: string
  active: boolean
  onFocus(): void
}
export interface ProblemGroup { label: string | null; rows: ProblemRow[] }

function Row({ row, action }: { row: ProblemRow; action: { label: string; icon: typeof X; run(): void } }) {
  const Icon = action.icon
  return <li>
    <button type="button" className="problem-go" title="Show on map" onClick={row.onFocus}>
      <span className="problem-top"><b>{row.what}</b><span className={row.active ? 'tag tag-now' : 'tag'}>{row.active ? 'Now' : 'Cleared'}</span></span>
      {row.where && <span>{row.where}</span>}
      <small>{row.when}. {row.size}.</small>
    </button>
    <button type="button" className="icon" aria-label={`${action.label}: ${row.what}${row.where && `, ${row.where}`}`} title={action.label} onClick={action.run}><Icon aria-hidden="true" /></button>
  </li>
}

const activeIn = ({ rows }: ProblemGroup) => { const n = rows.filter(r => r.active).length; return n ? `${n} now` : 'all cleared' }

/** Every lasting problem of the run. Dismissing one only moves it to the history. */
export function ProblemList({ groups, folded = false }: { groups: ProblemGroup[]; folded?: boolean }) {
  const [open, setOpen] = useState(!folded)
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())
  const toggle = (key: string) => { const next = new Set(hidden); if (!next.delete(key)) next.add(key); setHidden(next) }
  const all = groups.flatMap(g => g.rows), history = all.filter(r => hidden.has(r.key))
  if (!all.length) return null
  return <section className="sign problems" aria-label="Traffic problems">
    <div className="panel-head"><h2>Traffic problems</h2>{groups.length === 1 && <span className="panel-sub">{activeIn(groups[0]!)}</span>}
      <button type="button" className="icon" aria-expanded={open} aria-label={open ? 'Fold traffic problems' : 'Show traffic problems'} title={open ? 'Show less' : 'Show all'} onClick={() => setOpen(!open)}>
        {open ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}</button></div>
    {open && groups.map(group => {
      const rows = group.rows.filter(r => !hidden.has(r.key))
      return rows.length > 0 && <div key={group.label ?? ''}>
        {group.label && <h3>{group.label}: {activeIn(group)}</h3>}
        <ul>{rows.map(row => <Row key={row.key} row={row} action={{ label: 'Dismiss', icon: X, run: () => toggle(row.key) }} />)}</ul>
      </div>
    })}
    {open && history.length > 0 && <details>
      <summary>Dismissed ({history.length})</summary>
      <ul>{history.map(row => <Row key={row.key} row={row} action={{ label: 'Bring back', icon: Undo2, run: () => toggle(row.key) }} />)}</ul>
    </details>}
  </section>
}
