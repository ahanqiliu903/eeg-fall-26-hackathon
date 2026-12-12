import { renderToStaticMarkup as html } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SimulationSnapshot } from '@interstate/contracts'
import framesJson from '../../../../packages/contracts/fixtures/frames.json'
import { clockNote } from './Compare'
import { trafficQualifier } from './Home'
import { XrayLegend } from './MapTools'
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
