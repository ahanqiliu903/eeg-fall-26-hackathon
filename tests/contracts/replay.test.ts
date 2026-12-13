import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { ReplayManifest, StreetLayout, StreetReplay, unpack } from '@interstate/contracts'

const folder = (name: string) => new URL(`../../apps/web/public/fifth/${name}/`, import.meta.url)

test.each(['sample', 'pilot'].filter(name => existsSync(new URL('manifest.json', folder(name)))))('%s replay pair matches its contract', name => {
  const read = (file: string) => readFileSync(new URL(file, folder(name)), 'utf8')
  const manifest = ReplayManifest.parse(JSON.parse(read('manifest.json')))
  const known = new Set(manifest.assumptions.map(a => a.id))
  for (const result of manifest.results) for (const id of result.assumptionIds) expect(known).toContain(id)
  const pair = (['existing', 'proposal'] as const).map(layout => {
    const run = manifest.layouts[layout], files = [read(run.layoutFile), read(run.replayFile)] as const
    expect(files.map(f => createHash('sha256').update(f).digest('hex'))).toEqual([run.layoutFileSha256, run.replayFileSha256])
    const street = StreetLayout.parse(JSON.parse(files[0])), replay = StreetReplay.parse(JSON.parse(files[1]))
    expect([street.layout, replay.layout, replay.demandSha256]).toEqual([layout, layout, manifest.layouts.existing.demandSha256])
    expect([replay.networkSha256, replay.signalsSha256]).toEqual([street.networkSha256, street.signalsSha256])
    expect(Object.keys(replay.signals).sort()).toEqual(street.signalHeads.map(h => h.id).sort())
    for (const actor of replay.actors) {
      expect(actor.x.length).toBe(actor.y.length)
      expect(actor.yaw.length).toBe(actor.x.length)
      expect(actor.start + (actor.x.length - 1) * replay.stepSec).toBeLessThan(replay.durationSec)
      // Nobody leaves the modelled street or jumps.
      const x = unpack(actor.x), y = unpack(actor.y)
      for (let i = 0; i < x.length; i++) expect(Math.hypot(x[i]!, y[i]!)).toBeLessThan(30_000)
      for (let i = 1; i < x.length; i++) expect(Math.hypot(actor.x[i]!, actor.y[i]!)).toBeLessThan(1500)
    }
    return { ledger: run.ledger.map(l => [l.mode, l.requested]), start: replay.startSec, length: replay.durationSec }
  })
  expect(pair[0]).toEqual(pair[1])
})

test('a pair with different trips is refused', () => {
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', folder('sample')), 'utf8'))
  manifest.layouts.proposal.demandSha256 = '0'.repeat(64)
  expect(ReplayManifest.safeParse(manifest).success).toBe(false)
})
