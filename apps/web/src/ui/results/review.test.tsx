import { renderToStaticMarkup as html } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { RoadScene, RunReport, type TrafficAlert } from '@interstate/contracts'
import sceneJson from '../../../../../packages/contracts/fixtures/scene.json'
import reportJson from '../../../../../packages/contracts/fixtures/run-report.json'
import { ActionBar, type ActionBarProps } from './ActionBar'
import { ObjectiveTracker } from './ObjectiveTracker'
import { ProblemList } from './ProblemList'
import { matchingTest } from './reports'
import { Results } from './Results'
import { alertText, arrivals, biggestChanges, comparable, conditionsOf, fateOf, mainProblem, verdictOf } from './text'

const scene = RoadScene.parse(sceneJson), report = RunReport.parse(reportJson)
// Without the engine's own words, so the fallback text is what gets tested.
const { title: _title, detail: _detail, count: _count, trend: _trend, ...alert } = report.alerts[0]!
const active = (a: Partial<TrafficAlert> = {}): TrafficAlert => ({ ...alert, state: 'active', clearedSec: null, ...a })
const places = [scene]
const nothing = () => {}

describe('words for alerts', () => {
  it('names the road, the entrance and the trip without engineering terms', () => {
    const all = [alertText(active({ laneIds: ['demo_0'] }), places), alertText(active({ kind: 'spillback', laneIds: ['demo_1'] }), places),
      alertText(active({ kind: 'entrance_backlog', portalId: 'in' }), places),
      alertText(active({ kind: 'unreachable', vehicleClass: 'truck', movement: { origin: 'in', destination: 'out' } }), places)]
    expect(all.map(t => t.what)).toEqual(['Long line of slow traffic', 'Backed up into another road', 'Waiting to enter', 'No way through for trucks'])
    expect(all[2]!.where).toBe('Synthetic eastbound')
    expect(JSON.stringify(all)).not.toMatch(/backlog|spillback|unreachable|\bOD\b/i)
  })
  it('goes back to an active problem before a finished one, and never to a missing route', () => {
    expect(mainProblem([alert, active({ id: 'now', durationSec: 5 }), active({ id: 'cut', kind: 'unreachable' })])?.id).toBe('now')
    expect(mainProblem([])).toBeUndefined()
  })
  it('prefers a line on the road over the wait outside the map', () => {
    expect(mainProblem([active({ id: 'wait', kind: 'entrance_backlog', durationSec: 900 }), active({ id: 'line', durationSec: 60 })])?.id).toBe('line')
  })
  it('uses the words of the engine when it has some', () => {
    const own = alertText(active({ title: 'Queue past the merge', detail: '40 vehicles back to the bridge.' }), places)
    expect(own).toMatchObject({ what: 'Queue past the merge', size: '40 vehicles back to the bridge' })
    expect(alertText(active({ count: 12, trend: 'growing' }), places).size).toMatch(/^12 vehicles now and growing\. Up to/)
  })
  it('matches an earlier problem by place, not by lane id, and names new trouble', () => {
    const far = active({ location: [5000, 0, 0] })
    expect(fateOf(alert, [], places)).toMatch(/^The jam on .* is gone\.$/)
    expect(fateOf(alert, [far], places)).toMatch(/is gone\. There is a new problem on /)
    expect(fateOf(alert, [], places, [], false)).toMatch(/has not formed so far/)
    expect(fateOf(alert, [far], places, [far])).not.toContain('new problem') // it was there before, too
    expect(fateOf(alert, [active({ laneIds: ['other'], peak: alert.peak + 9 })], places)).toMatch(/still there, at its worst 9 vehicles longer/)
  })
})

describe('results', () => {
  const through = { ...report.movements[0]!, destination: 'i95', completed: 12, traveling: 16 }
  const run = (exit: number, other: number) => ({ ...report, movements: [{ ...report.movements[0]!, completed: exit }, { ...through, completed: other }] })
  it('finds the biggest gain and the biggest loss', () => {
    expect(biggestChanges(arrivals(run(39, 7), run(21, 12), places))).toEqual({
      better: '18 more drivers to hce eb out arrived', worse: '5 fewer drivers to i95 arrived' })
    expect(biggestChanges(arrivals(run(21, 12), run(21, 12), places))).toEqual({ better: null, worse: null })
  })
  it('compares only the same drivers at the same moment', () => {
    expect(comparable(report, { ...report, simSec: 300 })).toBe(false)
    expect(comparable(report, { ...report, scheduleHash: 'd'.repeat(64) })).toBe(false)
    expect(comparable(report, report)).toBe(true)
  })
  const show = (r: RunReport, other: RunReport | null, outdated = false) =>
    html(<Results report={r} other={other} otherName="the test before" outdated={outdated} time="7:40 AM" places={places} />)
  const more = (completed: number, more: Partial<RunReport['totals']> = {}): RunReport => ({ ...report, totals: { ...report.totals, completed, ...more },
    movements: [{ ...report.movements[0]!, completed }] })
  it('judges by arrivals, and calls small changes what they are', () => {
    expect(verdictOf(more(300), more(250), places)).toBe('improved')
    expect(verdictOf(more(250), more(300), places)).toBe('worsened')
    expect(verdictOf(more(304), more(300), places)).toBe('unclear')
    // More arrivals do not excuse cutting someone off.
    expect(verdictOf(more(300, { unreachable: 4 }), more(250, { unreachable: 0 }), places)).toBe('worsened')
  })
  it('leads with the goal once the test is over', () => {
    const end = (observed: number): RunReport => ({ ...report, status: 'complete', objectiveResults: report.objectiveResults.map(o =>
      o.metric === 'completed' ? { ...o, observed, state: observed >= o.required ? 'met' : 'missed' } : { ...o, observed: 0, state: 'met' }) })
    expect(show(end(9999), null)).toContain('Goal met')
    expect(show(end(0), null)).toMatch(/Goal missed.*0 arrived, \d+ needed/)
  })
  it('gives a verdict only next to a fair comparison, and always counts who did not arrive', () => {
    const alone = show(report, null), both = show(more(300), more(250))
    expect(alone).toMatch(/Arrived<\/dt><dd><strong>21<\/strong> of 30 planned/)
    expect(alone).not.toMatch(/Improved|Worsened|Inconclusive/)
    expect(show({ ...more(300), status: 'partial' }, more(250))).toMatch(/Results so far.*The verdict comes at the end/)
    expect(both).toMatch(/Improved.*Compared with the test before, same drivers.*50 more/)
    expect(show(report, { ...report, simSec: 1 })).toContain('comes when both reach the same time')
    expect(alone).toMatch(/Not arrived: \d+ still driving, \d+ waiting to enter/)
  })
  it('marks results of an earlier design', () => {
    expect(show(report, null, true)).toContain('Previous design')
    expect(show(report, null)).not.toContain('Previous design')
  })
})

describe('goal', () => {
  const conditions = conditionsOf(report.test, report.objectiveResults, places)
  const show = (mode: 'pinned' | 'small' | 'dismissed', leftSec = 700) => html(<ObjectiveTracker aim={null} conditions={conditions} leftSec={leftSec} mode={mode} onMode={nothing} />)
  it('shows each condition with its count and the time left', () => {
    expect(show('pinned')).toMatch(/12 min left.*Drivers to hce eb out.*21<small> of 20/)
    expect(show('pinned')).toContain('No drivers to hce eb out are cut off')
  })
  it('tells groups with one exit apart by where they come from, and joins the route conditions', () => {
    const group = (id: string, origin: string) => ({ id, movements: [{ origin, destination: 'out' }] })
    const test = { ...report.test, movementGroups: [group('a', 'in'), group('b', 'north')] }
    const p = { operator: 'gte' as const, metric: 'completed' as const, state: 'pending' as const, required: 10 }
    const none = { operator: 'lte' as const, metric: 'unreachable' as const, state: 'pending' as const, required: 0 }
    const rows = conditionsOf(test, [{ ...p, id: '1', movementGroupId: 'a', observed: 4 }, { ...p, id: '2', movementGroupId: 'b', observed: 12 },
      { ...none, id: '3', movementGroupId: 'a', observed: 0 }, { ...none, id: '4', movementGroupId: 'b', observed: 3 }], places)
    expect(rows.map(r => [r.text, r.observed, r.state])).toEqual([['From Synthetic eastbound', 4, 'pending'],
      ['From north', 12, 'met'], ['Nobody in these groups is cut off', 3, 'missed']])
  })
  it('shrinks, goes away and can be called back', () => {
    expect(show('small')).toContain('2 of 2 met')
    expect(show('small')).not.toContain('<ul>')
    expect(show('dismissed')).toBe(html(<ObjectiveTracker aim={null} conditions={conditions} leftSec={0} mode="dismissed" onMode={nothing} />))
    expect(show('dismissed')).toContain('Show goal')
  })
})

it('lists problems with time, size and state', () => {
  const row = { key: 'a', what: 'Waiting to enter', where: 'Newark Bay', size: 'Up to 31 vehicles held outside the map', when: 'Since 8:12 AM', active: true, onFocus: nothing }
  const text = html(<ProblemList groups={[{ label: null, rows: [row, { ...row, key: 'b', active: false }] }]} />)
  expect(text).toContain('1 now')
  expect(text).toContain('Since 8:12 AM. Up to 31 vehicles held outside the map.')
  expect(text).toContain('aria-label="Dismiss: Waiting to enter, Newark Bay"')
  expect(text).toContain('Cleared')
  expect(html(<ProblemList groups={[{ label: null, rows: [] }]} />)).toBe('')
})

describe('next step', () => {
  const bar = (p: Partial<ActionBarProps>) => html(<ActionBar mode="observe" stage="idle" design="Original roads" playing connected again={false} building={false}
    stop={null} share={0} hint="Watch." error={null} jam={null} canComparePrevious={false} eventsOpen={false}
    onBuild={nothing} onTest={nothing} onCompare={nothing} onJam={nothing} onEvents={nothing} onCancel={nothing} {...p} />)
  const cta = (p: Partial<ActionBarProps>) => [...bar(p).matchAll(/class="cta".*?<\/svg>([^<]*)</g)].map(m => m[1])
  it('offers exactly one main action, and it follows the loop', () => {
    expect([cta({}), cta({ mode: 'draft' }), cta({ mode: 'tested', again: true }), cta({ mode: 'compare', again: true }), cta({ mode: 'draft', again: true }), cta({ mode: 'watch' })])
      .toEqual([['Build roads'], ['Test design'], ['Compare with original'], ['Edit this design'], ['Retest design'], []])
  })
  it('names the step under way, with a way out', () => {
    const running = bar({ mode: 'draft', stage: 'running', stop: '8:12 AM', share: .4 })
    expect(running).toMatch(/data-step="done".*Checking and compiling roads.*data-step="now".*Running to 8:12 AM.*Cancel/)
    expect(running).not.toContain('class="cta"')
  })
  it('says what went wrong and keeps the action', () =>
    expect(bar({ mode: 'draft', error: 'The ramp is too steep.' })).toMatch(/The ramp is too steep\..*Test design/))
})

it('picks the official test only for its own start time and seed', () => {
  const same = { sceneId: 'turnpike14', seed: 42, startTimeISO: '2026-12-14T12:30:00Z' }
  expect(matchingTest([report.test], same)).toBe(report.test)
  expect(matchingTest([report.test], { ...same, seed: 1 })).toBeUndefined()
})
