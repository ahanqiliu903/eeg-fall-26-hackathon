import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TrafficProfileInfo } from '@interstate/contracts'
import { TrafficProfileContent, TrafficChart } from './TrafficData'
import { modeledHour, profilePaths, trafficClock } from './model'

const fixture = () => TrafficProfileInfo.parse({
  roadId: 'turnpike14', roadName: 'Exit 14', profileId: 'turnpike14', basis: 'calibrated',
  metricLabel: 'Requested network entries', scope: 'Requests across all entries before capacity constraints.',
  weekdayHourlyVehPerHour: Array.from({length: 24}, (_, h) => 1000 + h * 10),
  weekendHourlyVehPerHour: Array.from({length: 24}, (_, h) => 500 + h * 5),
  assumptions: ['Hourly shape includes illustrative demand. Segment observations differ in scope.'],
  evidence: [{id:'njta',sourceName:'NJTA',sourceUrl:'https://www.njta.gov/document/traffic',
    sourceYear:2019,retrievedAt:'2026-12-13T01:00:00Z',retrievedWith:'string',quality:'observed',
    metric:'peak_hour_volume',value:3761,units:'vehicles/hour',direction:'Eastbound',
    segment:'Interchanges 14–14A',evidenceNote:'Tuesday–Thursday toll average during the published AM peak.'}],
  retrievedAt:'2026-12-13T01:00:00Z',modelFingerprint:'a'.repeat(64),
})

describe('traffic clock and model selection', () => {
  it('uses New York day and hour regardless of the wire offset', () => {
    expect(trafficClock('2026-12-14T12:00:00Z')).toEqual({hour:7,day:'weekday'})
    expect(trafficClock('2026-12-13T02:00:00Z')).toEqual({hour:21,day:'weekend'})
    expect(trafficClock('2026-07-01T12:00:00Z')).toEqual({hour:8,day:'weekday'})
    expect(trafficClock()).toEqual({hour:null,day:null})
  })
  it('reads the active day type and selected hour from the supplied profile', () => {
    const profile = fixture()
    expect(modeledHour(profile, {hour:7,day:'weekday'})).toBe(1070)
    expect(modeledHour(profile, {hour:7,day:'weekend'})).toBe(535)
    expect(modeledHour(profile, {hour:null,day:null})).toBeNull()
  })
  it('plots both profiles against one finite scale including empty demand', () => {
    const zero = Array(24).fill(0)
    const paths = profilePaths(zero, zero)
    expect(paths.max).toBe(1)
    expect(paths.weekday).not.toMatch(/NaN|Infinity/)
    expect(paths.x(23)).toBe(337)
  })
})

it('marks the simulated hour while preserving observation year and segment scope', () => {
  const markup = renderToStaticMarkup(<TrafficProfileContent profile={fixture()} instant="2026-12-14T12:00:00Z" />)
  expect(markup).toContain('data-selected-hour="7"')
  expect(markup).toContain('Selected hour 07:00–08:00')
  expect(markup).toContain('1,070')
  expect(markup).toContain('3,761')
  expect(markup).toContain('2019')
  expect(markup).toContain('Interchanges 14–14A')
  expect(markup).toContain('Observed')
  expect(markup).toContain('Retrieved with String')
  expect(markup).toContain('href="https://www.njta.gov/document/traffic"')
  expect(markup).toContain('not live counts or a precise future forecast')
})

it('does not claim String retrieval or measured counts when they are absent', () => {
  const profile = fixture()
  profile.evidence = []
  profile.retrievedAt = null
  profile.basis = 'illustrative'
  const markup = renderToStaticMarkup(<TrafficProfileContent profile={profile} instant="2026-12-12T08:00:00-05:00" />)
  expect(markup).toContain('Published counts unavailable')
  expect(markup).toContain('Illustrative model')
  expect(markup).toContain('Last checked unavailable')
  expect(markup).not.toContain('Retrieved with String')
  expect(markup).not.toContain('calibrated from published observations')
})

it('says which hours are not modeled instead of drawing them as empty', () => {
  const profile = fixture()
  Object.assign(profile, { basis: 'illustrative', weekdayHourlyVehPerHour: Array.from({length: 24}, (_, h) => h === 17 ? 2551 : 0), weekendHourlyVehPerHour: Array(24).fill(0) })
  const at = (instant: string) => renderToStaticMarkup(<TrafficProfileContent profile={profile} instant={instant} />)
  expect(at('2026-10-20T17:05:00-04:00')).toContain('2,551')
  expect(at('2026-10-20T17:05:00-04:00')).toContain('Only 17:00 to 18:00 on a weekday is modeled')
  expect(at('2026-10-20T18:05:00-04:00')).toContain('<dd>Not modeled</dd>')
  expect(at('2026-10-20T18:05:00-04:00')).not.toContain('traffic-line')
})

it('withholds String badge for evidence retrieved by another path', () => {
  const profile = fixture()
  profile.evidence[0]!.retrievedWith = null
  const markup = renderToStaticMarkup(<TrafficProfileContent profile={profile} />)
  expect(markup).not.toContain('Retrieved with String')
  expect(markup).toContain('String retrieval unavailable for this profile')
})

it('does not invent an hour marker before the first clock frame', () => {
  const markup = renderToStaticMarkup(<TrafficChart profile={fixture()} clock={{hour:null,day:null}} />)
  expect(markup).not.toContain('data-selected-hour')
})
