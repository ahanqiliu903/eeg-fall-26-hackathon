import { expect, it } from 'vitest'
import { TrafficProfileInfo } from '@interstate/contracts'
import profiles from '../../packages/contracts/fixtures/traffic-info.json'

it('round trips Python traffic profiles with measured and estimated evidence', () => {
  for (const profile of profiles) expect(TrafficProfileInfo.parse(profile)).toEqual(profile)
  expect(profiles.flatMap(p => p.evidence.map(e => e.quality))).toContain('observed')
  expect(profiles.flatMap(p => p.evidence.map(e => e.quality))).toContain('estimated')
})

it('rejects incomplete or unsafe profile data', () => {
  expect(TrafficProfileInfo.safeParse({...profiles[0],weekdayHourlyVehPerHour:[1]}).success).toBe(false)
  expect(TrafficProfileInfo.safeParse({...profiles[0],modelFingerprint:'unknown'}).success).toBe(false)
  expect(TrafficProfileInfo.safeParse({...profiles[0],evidence:[{...profiles[0].evidence[0],sourceUrl:'javascript:alert(1)'}]}).success).toBe(false)
})
