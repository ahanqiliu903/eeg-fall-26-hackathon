import type { MovementCounts, ObjectiveProgress, RoadScene, RunReport, SimulationSnapshot, TestDefinition, TrafficAlert } from '@interstate/contracts'
import { NEW_ROAD, placeOf } from '../format'

// Plain words for what the engine measured. Every number and place comes from the wire.

/** The scene an alert belongs to first, then the original roads, which still know a portal that was cut off. */
export type Places = (RoadScene | null | undefined)[]
const list = (words: string[]) => words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`
const plain = (name: string) => name.replace(/ · /g, ', ')

function laneRoad(laneIds: string[], scenes: Places): string | null {
  const names = scenes.flatMap(scene => scene ? laneIds.flatMap(id => placeOf(scene, id)?.road ?? []) : [])
  const name = names.find(n => !/junction/i.test(n)) ?? names[0]
  return name === NEW_ROAD ? 'your new road' : name ? plain(name) : null
}
export function portalName(portalId: string, scenes: Places): string {
  for (const scene of scenes) {
    const laneId = scene?.portals.find(p => p.id === portalId)?.laneIds[0]
    const name = scene && laneId ? placeOf(scene, laneId)?.road : null
    if (name) return plain(name)
  }
  return portalId.replace(/_/g, ' ')
}

const DRIVERS = { passenger: 'cars', truck: 'trucks', bus: 'buses' } as const
const vehicles = (n: number) => `${Math.round(n)} ${Math.round(n) === 1 ? 'vehicle' : 'vehicles'}`

export interface AlertText { what: string; where: string; size: string }
const QUEUE = { growing: ' and growing', steady: '', shrinking: ' and shrinking' } as const
export function alertText(alert: TrafficAlert, scenes: Places): AlertText {
  const text = compose(alert, scenes)
  return { ...text, what: alert.title ?? text.what, size: alert.detail?.replace(/\.$/, '') ?? text.size }
}
/** Used until the engine writes its own title and detail. */
function compose(alert: TrafficAlert, scenes: Places): AlertText {
  const road = laneRoad(alert.laneIds, scenes) ?? 'Unnamed road'
  const heading = alert.movement ? `to ${portalName(alert.movement.destination, scenes)}` : ''
  const now = alert.state === 'active' && alert.count !== undefined ? `${vehicles(alert.count)} now${QUEUE[alert.trend ?? 'steady']}. ` : ''
  switch (alert.kind) {
    case 'queue': return { what: 'Long line of slow traffic', where: road, size: `${now}Up to ${vehicles(alert.peak)} in line` }
    case 'spillback': return { what: 'Backed up into another road', where: road, size: `${now}Up to ${vehicles(alert.peak)} caught in it` }
    case 'entrance_backlog': return { what: 'Waiting to enter', where: alert.portalId ? portalName(alert.portalId, scenes) : road, size: `${now}Up to ${vehicles(alert.peak)} held outside the map` }
    case 'unreachable': return {
      what: `No way through${alert.vehicleClass ? ` for ${DRIVERS[alert.vehicleClass]}` : ''}`,
      where: alert.movement ? `${portalName(alert.movement.origin, scenes)} ${heading}` : road,
      size: `${vehicles(alert.peak)} cut off`,
    }
  }
}
/** Where the problem stands in Three.js space: the end of the line when the engine names it. */
export const spotOf = (alert: TrafficAlert): [number, number, number] => {
  const [east, north, up] = alert.tail ?? alert.location
  return [east, up, -north]
}

/** The problem most worth a new road: still there, on the map rather than waiting outside it, then the longest lasting. */
export const mainProblem = (alerts: TrafficAlert[]): TrafficAlert | undefined =>
  alerts.filter(a => a.kind !== 'unreachable')
    .sort((a, b) => Number(b.state === 'active') - Number(a.state === 'active')
      || Number(a.kind === 'entrance_backlog') - Number(b.kind === 'entrance_backlog') || b.durationSec - a.durationSec || a.onsetSec - b.onsetSec)[0]

const NEAR_M = 150
/** Lane ids are not proof of the same place: another design can reuse one elsewhere. */
export const samePlace = (a: TrafficAlert, b: TrafficAlert) => a.kind === b.kind &&
  (a.portalId ?? '') === (b.portalId ?? '') && Math.hypot(a.location[0] - b.location[0], a.location[1] - b.location[1]) < NEAR_M

const also = (alerts: TrafficAlert[], places: Places) => {
  const first = mainProblem(alerts)
  return first ? ` ${alerts.length > 1 ? 'There is new trouble' : 'There is a new problem'} on ${alertText(first, places).where}.` : ''
}
/** What became of the earlier problem, and whether trouble turned up where the run before had none (`known`).
 * A jam is confirmed only after it lasts, so halfway through its absence is not yet news. */
export function fateOf(before: TrafficAlert, now: TrafficAlert[], places: Places, known: TrafficAlert[] = [], final = true): string {
  const active = now.filter(a => a.state === 'active'), here = active.find(a => samePlace(a, before)), where = alertText(before, places).where
  const name = before.kind === 'entrance_backlog' ? `The wait to enter ${where}` : `The jam on ${where}`
  if (here) {
    const by = Math.round(here.peak) - Math.round(before.peak)
    return `${name} is still there, ${by ? `at its worst ${vehicles(Math.abs(by))} ${by < 0 ? 'shorter' : 'longer'}` : 'just as long'}.`
  }
  return (now.some(a => samePlace(a, before)) ? `${name} formed again, then cleared.` : final ? `${name} is gone.` : `${name} has not formed so far.`) +
    also(active.filter(a => a.kind !== 'unreachable' && ![before, ...known].some(b => samePlace(a, b))), places)
}

// ---- Groups of drivers

const ends = (test: TestDefinition, groupId: string, end: 'origin' | 'destination') =>
  [...new Set(test.movementGroups.find(g => g.id === groupId)?.movements.map(m => m[end]))]
/** Where every group of the test is headed, when they share one exit. */
export function sharedExit(test: TestDefinition, scenes: Places): string | null {
  const exits = new Set(test.movementGroups.flatMap(g => ends(test, g.id, 'destination')))
  return exits.size === 1 ? portalName([...exits][0]!, scenes) : null
}
/** Named by the trip, since a redesign can change the road but not where people are going. */
export function groupName(test: TestDefinition, groupId: string, scenes: Places): string {
  const names = (end: 'origin' | 'destination') => [...new Set(ends(test, groupId, end).map(id => portalName(id, scenes)))]
  if (test.movementGroups.length > 1 && sharedExit(test, scenes)) {
    const short = (name: string) => name.split(',')[0]!
    const other = new Set(test.movementGroups.filter(g => g.id !== groupId)
      .flatMap(g => ends(test, g.id, 'origin').map(id => short(portalName(id, scenes)))))
    return `drivers from ${list([...new Set(names('origin').map(n => other.has(short(n)) ? n : short(n)))])}`
  }
  return `drivers to ${list(names('destination'))}`
}

export function conditionText(test: TestDefinition, o: ObjectiveProgress, scenes: Places): string {
  const who = groupName(test, o.movementGroupId, scenes)
  // The count beside it carries the number to reach.
  if (o.metric === 'completed' && o.operator === 'gte') return who.replace(/^drivers f/, 'F').replace(/^d/, 'D')
  if (o.metric === 'completed') return `At most ${o.required} ${who} arrive`
  if (o.operator === 'lte' && o.required === 0) return `No ${who} are cut off`
  return `${o.operator === 'lte' ? 'At most' : 'At least'} ${o.required} ${who} cut off`
}

export interface Condition { id: string; text: string; observed: number; required: number; operator: ObjectiveProgress['operator']; state: ObjectiveProgress['state'] }
/** The engine gives its verdict at the cutoff. Until then a condition shows how it stands: both counts can only grow. */
export function standing(p: Pick<ObjectiveProgress, 'state' | 'operator' | 'observed' | 'required'>): ObjectiveProgress['state'] {
  if (p.state !== 'pending') return p.state
  return p.operator === 'gte' ? p.observed >= p.required ? 'met' : 'pending' : p.observed <= p.required ? 'met' : 'missed'
}
/** Conditions in words. "Nobody cut off" reads the same for every group, so those share one line. */
export function conditionsOf(test: TestDefinition, progress: ObjectiveProgress[], scenes: Places): Condition[] {
  const routes = progress.filter(p => p.metric === 'unreachable' && p.operator === 'lte' && p.required === 0)
  const shown = routes.length > 1 ? progress.filter(p => !routes.includes(p)) : progress
  const one = shown.map(p => ({ ...p, text: conditionText(test, p, scenes), state: standing(p) }))
  if (shown === progress) return one
  const states = routes.map(standing)
  return [...one, { ...routes[0]!, text: 'Nobody in these groups is cut off', observed: routes.reduce((n, p) => n + p.observed, 0),
    state: states.includes('missed') ? 'missed' : states.includes('pending') ? 'pending' : 'met' }]
}

/** The goal at the end of a test, with the target furthest from reach when it was missed. */
export function goalOf(report: RunReport, scenes: Places): { met: boolean; detail: string } | null {
  if (report.status !== 'complete' || !report.objectiveResults.length) return null
  const missed = conditionsOf(report.test, report.objectiveResults, scenes).filter(c => c.state === 'missed')
  if (!missed.length) return { met: true, detail: 'Every target was reached.' }
  const cut = missed.find(c => c.operator === 'lte' && c.required === 0)
  if (cut) return { met: false, detail: `${cut.observed} drivers who need this route were cut off.` }
  const worst = missed.sort((a, b) => a.observed / a.required - b.observed / b.required)[0]!
  return { met: false, detail: `${worst.text}: ${worst.observed} arrived, ${worst.required} needed.` }
}

export interface GroupArrivals { name: string; arrived: number; before: number | null }
type Run = Pick<RunReport, 'test' | 'movements'>
/** Arrivals per group the test watches, then everyone else by destination, so a loss elsewhere still shows. */
export function arrivals(now: Run, before: Run | null, scenes: Places): GroupArrivals[] {
  const watched = now.test.movementGroups.map(g => ({ name: groupName(now.test, g.id, scenes),
    has: (m: MovementCounts) => g.movements.some(x => x.origin === m.origin && x.destination === m.destination) }))
  const rest = now.movements.filter(m => !watched.some(g => g.has(m)))
  const named = [...watched, ...[...new Set(rest.map(m => m.destination))].map(id => ({
    name: `${watched.some(g => rest.length && now.movements.some(m => m.destination === id && g.has(m))) ? 'other drivers' : 'drivers'} to ${portalName(id, scenes)}`,
    has: (m: MovementCounts) => m.destination === id && rest.some(r => r.origin === m.origin && r.destination === id) }))]
  const sum = (run: Run, has: (m: MovementCounts) => boolean) => run.movements.filter(has).reduce((n, m) => n + m.completed, 0)
  return named.map(({ name, has }) => ({ name, arrived: sum(now, has), before: before && sum(before, has) }))
}

/** Counts are only comparable for the same drivers at the same moment of the test. */
export const comparable = (a: RunReport, b: RunReport | null): b is RunReport => !!b && a.scheduleHash === b.scheduleHash &&
  a.test.id === b.test.id && a.test.version === b.test.version && a.simSec === b.simSec

export function biggestChanges(groups: GroupArrivals[]): { better: string | null; worse: string | null } {
  const moved = groups.flatMap(g => g.before === null ? [] : [{ name: g.name, by: g.arrived - g.before }]).sort((a, b) => b.by - a.by)
  const best = moved[0], worst = moved.at(-1)
  return {
    better: best && best.by > 0 ? `${best.by} more ${best.name} arrived` : null,
    worse: worst && worst.by < 0 ? `${-worst.by} fewer ${worst.name} arrived` : null,
  }
}

export type Verdict = 'improved' | 'worsened' | 'mixed' | 'unclear'
// One test of one morning. A change smaller than this says nothing about the road.
const SHARE = .02, FEWEST = 5
const counts = (by: number, before: number) => Math.abs(by) >= Math.max(FEWEST, before * SHARE)
/**
 * Judged by arrivals for the same drivers at the same moment, never by speed: a road that turns drivers away looks fast.
 * Gains count for the groups the test watches and for everyone together. A loss counts wherever it falls.
 */
export function verdictOf(now: RunReport, before: RunReport, scenes: Places): Verdict {
  const groups = arrivals(now, before, scenes), watched = now.test.movementGroups.length
  const all = { arrived: now.totals.completed, before: before.totals.completed }
  const by = (g: Pick<GroupArrivals, 'arrived' | 'before'>) => { const d = g.arrived - (g.before ?? 0); return counts(d, g.before ?? 0) ? d : 0 }
  // Cutting drivers off, or getting fewer people through overall, is worse whoever else gained.
  if (by(all) < 0 || now.totals.unreachable > before.totals.unreachable) return 'worsened'
  const up = [all, ...groups.slice(0, watched)].some(g => by(g) > 0)
  const down = groups.some(g => by(g) < 0)
  return up && down ? 'mixed' : up ? 'improved' : down ? 'worsened' : 'unclear'
}

/** Clock time of a simulation second, to the minute. */
export const instantAt = (clock: Pick<SimulationSnapshot, 'simTimeISO' | 'simSec'>, simSec: number) =>
  new Date(Date.parse(clock.simTimeISO) + (simSec - clock.simSec) * 1000).toISOString()
