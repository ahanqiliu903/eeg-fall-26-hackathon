import { expect, it } from 'vitest'
import * as wire from '@interstate/contracts'
import base from '../../packages/contracts/fixtures/design-unchanged.json'
import ramp from '../../packages/contracts/fixtures/design-ramp.json'
import invalid from '../../packages/contracts/fixtures/design-invalid-reference.json'
import report from '../../packages/contracts/fixtures/run-report.json'
import frames from '../../packages/contracts/fixtures/frames.json'
import session from '../../packages/contracts/fixtures/session.json'

it.each([base, ramp])('reads design revision $revisionId', design => {
  expect(wire.DesignRevision.parse(design)).toEqual(design)
})
it('reports the invalid carriageway with its revision', () => {
  const roads = ['n_e', 'hce_eb_out']
  expect(wire.validateDesignReferences(wire.DesignRevision.parse(ramp), roads)).toEqual([])
  expect(wire.validateDesignReferences(wire.DesignRevision.parse(invalid), roads)).toEqual([{
    code: 'UNKNOWN_ROAD', severity: 'error', revisionId: invalid.revisionId,
    roadId: 'missing-carriageway', message: 'Edit 3: road "missing-carriageway" is unavailable.',
  }])
})
it('round trips a report and rejects inconsistent movement counts', () => {
  expect(wire.RunReport.parse(report)).toEqual(report)
  expect(wire.MovementCounts.safeParse({ ...report.movements[0], waiting: 3 }).success).toBe(false)
})
it('accepts an alert with only the original fields', () => {
  const { title, detail, count, trend, tail, movements, ...legacy } = report.alerts[0]
  expect(wire.TrafficAlert.parse(legacy)).toEqual(legacy)
})
it('round trips the optional revision and test fields on existing session messages', () => {
  const bundleId = report.bundle.bundleId
  const request = { ...session.request, bundleId, referenceBundleId: bundleId, testId: report.test.id }
  const info = { ...session.info, bundleId, referenceBundleId: bundleId, referenceSceneVersion: 'reference' }
  const advance = { ...session.command, type: 'ADVANCE_TO', payload: { simSec: 240 } }
  const frame = { ...frames[0], movements: report.movements, alerts: report.alerts,
    objectiveProgress: report.objectiveResults }
  expect(wire.SessionRequest.parse(request)).toEqual(request)
  expect(wire.SessionInfo.parse(info)).toEqual(info)
  expect(wire.SimulationCommand.parse(advance)).toEqual(advance)
  expect(wire.SimulationSnapshot.parse(frame)).toEqual(frame)
})
