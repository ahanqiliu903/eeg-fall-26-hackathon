import { renderToStaticMarkup as html } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { RoadScene, SimulationSnapshot, type SceneSummary } from '@interstate/contracts'
import sceneJson from '../../../../packages/contracts/fixtures/scene.json'
import framesJson from '../../../../packages/contracts/fixtures/frames.json'
import { clockNote } from './Compare'
import { actionsFor } from './Dock'
import { eventLabel } from './format'
import { RoadCard, trafficQualifier } from './Home'
import { XrayLegend } from './MapTools'
import { homeView, planOf } from './Overview'
import { pickRoad, roadChoices, scenarioOf } from './scenarios'
import { DotBoard } from './MessageSign'
import { MetricsTable, difference } from './Metrics'
import { noticeFor } from './Notice'
import { XRAY_METRIC } from '../render/xray'

const frame = SimulationSnapshot.parse(framesJson[0])

describe('metrics', () => {
  it('shows missing values as missing, not zero', () => {
    const text = html(<MetricsTable metrics={frame.metrics} />)
    expect(text).toMatch(/Throughput.*?<td>–<\/td>/)
    expect(text).toContain('role="tooltip"')
  })
  it('refuses to subtract across different windows', () => {
    const text = html(<MetricsTable metrics={frame.metrics} baseline={{ ...frame.metrics, windowSec: 300 }} />)
    expect(text).toContain('Not comparable')
  })
  it('signs differences', () => {
    const row = { show: (n: number | null) => String(n) }
    expect([difference(row, 2, 5), difference(row, 5, 2), difference(row, 2, 2), difference(row, null, 2)]).toEqual(['+3', '−3', '0', '–'])
  })
})

describe('status', () => {
  it('keeps pause, staleness, catching up and disconnection apart', () => {
    expect(noticeFor('connected', { ...frame, speedTarget: 0 }, 'off')).toBeNull()
    const titles = [noticeFor('stale', frame, 'off'), noticeFor('offline', frame, 'off'), noticeFor('loading', null, 'off'),
      noticeFor('connecting', null, 'off'), noticeFor('connected', { ...frame, catchingUp: true }, 'off')].map(n => n?.title)
    expect(new Set(titles).size).toBe(5)
    expect(titles).not.toContain(undefined)
  })
  it('states baseline lag', () => {
    expect(clockNote('connected', { snapshot: frame, previous: null, gapSec: 12 }, false)).toContain('12 s behind')
    expect(clockNote('offline', { snapshot: frame, previous: null, gapSec: 0 }, false)).toBe('Baseline disconnected')
  })
})

it('claims calibration only for non-synthetic traffic', () => {
  expect(trafficQualifier('estimated')).toContain('calibrated using published counts')
  expect(trafficQualifier('synthetic')).toContain('not calibrated')
  expect(trafficQualifier(undefined)).not.toContain('calibrated')
})
it('labels the legend with the renderer metric', () => expect(html(<XrayLegend />)).toContain(XRAY_METRIC))
it('reads the message sign aloud', () =>
  expect(html(<DotBoard lines={['AIRCRAFT ON ROADWAY', 'I-95', 'FICTIONAL EVENT']} />)).toContain('aria-label="AIRCRAFT ON ROADWAY. I-95. FICTIONAL EVENT"'))

describe('roads', () => {
  const ewr: SceneSummary = { id: 'turnpike14', name: 'Catalog name', version: 'v1', quality: 'estimated' }
  const fdr: SceneSummary = { ...ewr, id: 'fdr_lower_manhattan' }
  const other: SceneSummary = { ...ewr, id: 'somewhere', name: 'Somewhere Else' }
  it('names the live maps and the offline replay and falls back to the catalog for others', () => {
    expect(scenarioOf('turnpike14', 'x').name).toBe('NJ Turnpike — EWR')
    expect(scenarioOf('fdr_lower_manhattan', 'x').name).toBe('FDR Drive — Lower Manhattan')
    expect(scenarioOf('somewhere', 'Somewhere Else').name).toBe('Somewhere Else')
    expect(roadChoices([ewr, other]).map(c => [c.scenario.id, c.summary !== null]))
      .toEqual([['turnpike14', true], ['fdr_lower_manhattan', false], ['fifth_avenue', false], ['somewhere', true]])
    expect(scenarioOf('fifth_avenue').recording).toBe(true)
  })
  it('starts on the turnpike, and never on a road the engine lacks', () => {
    expect(pickRoad([fdr, ewr], null)).toBe(ewr)
    expect(pickRoad([ewr, fdr], 'fdr_lower_manhattan')).toBe(fdr)
    expect(pickRoad([ewr], 'fdr_lower_manhattan')).toBe(ewr)
    expect(pickRoad([], null)).toBeUndefined()
  })
  it('shows a missing road as disabled, but blames the engine only once its catalog has arrived', () => {
    const choice = roadChoices([ewr])[1]!
    const missing = html(<RoadCard choice={choice} selected={false} catalogReady />)
    expect(missing).toMatch(/<input[^>]*disabled/)
    expect(missing).toContain('Not in the engine yet')
    expect(html(<RoadCard choice={choice} selected={false} catalogReady={false} />)).not.toContain('Not in the engine')
    expect(html(<RoadCard choice={roadChoices([fdr])[1]!} selected catalogReady />)).not.toMatch(/<input[^>]*disabled/)
  })

  const base = RoadScene.parse(sceneJson), box = [[0, 0, 0], [40, 0, 0], [40, 40, 0], [0, 40, 0]] as [number, number, number][]
  const withLanes = (allowedClasses: ('passenger' | 'truck')[], scenery: RoadScene['scenery'] = []): RoadScene =>
    ({ ...base, lanes: base.lanes.map(l => ({ ...l, allowedClasses })), scenery })
  const item = (kind: string, footprint = box) => ({ id: kind, kind, footprint, heightM: 10 })
  it('names the rollover after the vehicles the road allows', () => {
    const cars = withLanes(['passenger']), mixed = withLanes(['passenger', 'truck'])
    expect(eventLabel('TRUCK_ROLLOVER', cars)).toBe('Overturned car')
    expect([eventLabel('TRUCK_ROLLOVER', mixed), eventLabel('TRUCK_ROLLOVER', null)]).toEqual(['Truck rollover', 'Truck rollover'])
    expect(actionsFor(cars).main.map(a => a.label)).toContain('Overturned car')
    expect(actionsFor(mixed).main.map(a => a.label)).toContain('Truck rollover')
  })
  it('offers the aircraft incident only beside a runway', () => {
    const types = (s: RoadScene) => actionsFor(s).chaos.map(c => c.type)
    expect(types(withLanes(['passenger']))).toEqual(['FALLEN_TREE'])
    expect(types(withLanes(['passenger', 'truck'], [item('runway')]))).toContain('AIRCRAFT_OBSTRUCTION')
  })
  it('draws each kind once, hides markers, and follows the camera home', () => {
    const scene = withLanes(['passenger'], [item('building:city'), item('building:brick'), item('place'), item('street:13', box.slice(0, 2)),
      item('building:city', box.map(([x, y]) => [x / 10, y / 10, 0])), item('camera_home', [[900, 0, 500], [100, 50, 0]])])
    const { ground } = planOf(scene)
    expect(ground.map(g => [g.kind, g.width, g.d.split('M').length - 1])).toEqual([['street', 13, 1], ['building', undefined, 2]])
    const [x, y, w, h] = homeView(scene).split(' ').map(Number) as [number, number, number, number]
    expect(x + w * .58).toBeCloseTo(100, -1); expect(y + h * .6).toBeCloseTo(-50, -1)
    expect(homeView(withLanes(['passenger']))).toMatch(/ 2000 1250$/)
  })
})
