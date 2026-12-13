import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import type { ReplayManifest, SimulationSnapshot } from '@interstate/contracts'

const manifestPath = new URL('../../apps/web/public/fifth/sample/manifest.json', import.meta.url)
const pilotPath = new URL('../../apps/web/public/fifth/pilot/', import.meta.url)
const sample = () => JSON.parse(readFileSync(manifestPath, 'utf8')) as ReplayManifest

/** Without an engine the road opens as a recording. `sampleOnly` stands in for a build without the real pair. */
async function openPilot(page: Page, sampleOnly = true) {
  await page.route('**/api/**', route => route.abort())
  if (sampleOnly) await page.route('**/fifth/pilot/manifest.json', route => route.fulfill({ status: 404 }))
  await page.goto('/')
  await page.getByRole('radio', { name: /Fifth Avenue/ }).check({ force: true })
  await expect(page.getByText(/This is a recording/)).toBeVisible()
  await page.getByRole('button', { name: 'Open the recording' }).click()
}

test('plays the shared sample offline and switches at the same camera and clock', async ({ page }) => {
  await openPilot(page)
  const clock = page.getByLabel('Replay clock')
  const view = page.getByRole('region', { name: /Street view/ })
  await expect(clock).toHaveText('5:02:00 PM ET')
  await expect(view.locator('canvas')).toBeVisible()
  await expect(view).toHaveAttribute('data-frame-sec', '420')
  const camera = await view.getAttribute('data-camera')
  await expect(page.getByText('Illustrative traffic', { exact: true })).toBeVisible()
  for (const [mode, count] of Object.entries({ pedestrian: 121, bike: 5, bus: 7, car: 11 })) {
    await expect(view.locator(`[data-mode="${mode}"] b`)).toHaveText(String(count))
  }
  await view.getByText('Signals', { exact: true }).click()
  await expect(view.getByText('50.avenue.vehicle · green')).toBeAttached()
  await page.getByRole('button', { name: 'City proposal · modeled design' }).click()
  await expect(view.getByText('50.avenue.bike · green')).toBeAttached()
  await expect(view).toHaveAttribute('data-camera', camera!)
  await expect(clock).toHaveText('5:02:00 PM ET')
  await expect(page.getByText('21.8 ft', { exact: true })).toBeVisible()
  await expect(page.getByText('Little or no change', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Play replay' }).click()
  await expect.poll(async () => await clock.textContent()).not.toBe('5:02:00 PM ET')
  await page.getByRole('button', { name: 'Roads' }).click()
  await expect(page.getByRole('radio', { name: /Fifth Avenue/ })).toBeChecked()
})

test('refuses different demand hashes before mounting a replay', async ({ page }) => {
  const manifest = sample()
  manifest.layouts.proposal.demandSha256 = 'b'.repeat(64)
  await page.route('**/fifth/sample/manifest.json', route => route.fulfill({ json: manifest }))
  await openPilot(page)
  await expect(page.getByRole('alert')).toContainText('different demand hashes')
  await expect(page.locator('canvas')).toHaveCount(0)
})

test('shows the real pair with the wording its repeat runs allow', async ({ page }) => {
  await openPilot(page, false)
  const { layouts } = JSON.parse(readFileSync(new URL('manifest.json', pilotPath), 'utf8')) as ReplayManifest
  const cars = layouts.proposal.ledger.find(t => t.mode === 'car')!
  const results = page.getByRole('complementary', { name: '49th-51st results' })
  await expect(results.getByText('No clear change', { exact: true })).toBeVisible()
  await expect(results.getByText('Much slower', { exact: true })).toBeVisible()
  await expect(results.getByText(`${cars.waitingToEnter} of ${cars.requested.toLocaleString('en-US')} cars never got into the proposal`, { exact: false })).toContainText('nobody changes route, time or mode')
  await expect(results.getByText(/Proposal .* (more|less)$/)).toHaveCount(0)
})

test('refuses a recording that was altered after the manifest was written', async ({ page }) => {
  const replay = readFileSync(new URL('proposal.replay.json', pilotPath), 'utf8')
  await page.route('**/fifth/pilot/proposal.replay.json', route => route.fulfill({ contentType: 'application/json', body: replay + ' ' }))
  await openPilot(page, false)
  await expect(page.getByRole('alert')).toContainText('proposal.replay.json does not match its manifest')
  await expect(page.locator('canvas')).toHaveCount(0)
})

test('shows added sidewalk width, no time change, and an empty cohort', async ({ page }) => {
  const manifest = sample()
  const walk = manifest.results.find(r => r.id === 'walk.crossing_wait')!
  walk.proposal = walk.existing
  walk.difference = 0
  const bike = manifest.results.find(r => r.id === 'bike.trip_time')!
  bike.existing = bike.proposal = { value: null, n: 0, spread: null }
  bike.difference = null
  bike.matched = 0
  await page.route('**/fifth/sample/manifest.json', route => route.fulfill({ json: manifest }))
  await openPilot(page)
  await expect(page.getByText('Little or no change', { exact: true })).toBeVisible()
  await expect(page.getByText(/0 matched cyclists/)).toBeVisible()
  await expect(page.getByText('No result')).toBeVisible()
  await expect(page.getByText('Proposal 21.8 ft')).toBeVisible()
})

// ---- The live road, on the real engine

const live = (page: Page) => page.evaluate(() =>
  (window as unknown as { __interstate?: { stage: { live: { snapshot: SimulationSnapshot | null } } } }).__interstate?.stage.live.snapshot ?? null)
const step = (page: Page) => page.getByRole('region', { name: 'Next step' })

async function choose(page: Page) {
  await page.goto('/')
  await page.getByRole('radio', { name: /Fifth Avenue/ }).check({ force: true })
  await expect(page.getByLabel('Date')).toHaveCount(0)
  await expect(page.getByText(/recording/i)).toHaveCount(0)
}
const warm = (page: Page) => expect(page.getByText(/^(Warming up|Starting)/).first()).toBeHidden({ timeout: 120_000 })

test('opens both streets at 5:05, shows what changed, and blocks a lane on both', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  await choose(page)
  await page.getByRole('button', { name: 'See before and after' }).click()
  await expect(page.getByText('City proposal', { exact: true }).first()).toBeVisible()
  await expect.poll(async () => (await live(page))?.simSec ?? 0, { timeout: 120_000 }).toBeGreaterThanOrEqual(1200)
  await warm(page)
  await expect(page.locator('canvas')).toHaveCount(2)
  await expect.poll(async () => (await live(page))?.speedTarget).toBe(1)

  await step(page).getByRole('button', { name: 'What changed' }).click()
  const panel = page.getByRole('region', { name: 'Before and after' })
  await expect(panel).toContainText('not a matched comparison')
  await expect(panel.getByText('Much slower')).toBeAttached()
  await expect(panel).not.toContainText('—')
  await step(page).getByRole('button', { name: 'Hide results' }).click()

  await step(page).getByRole('button', { name: 'Events' }).click()
  await page.getByRole('combobox', { name: 'Go to road' }).selectOption({ label: 'Fifth Avenue' })
  await page.getByRole('button', { name: 'Close lane', exact: true }).click()
  await expect(page.getByText(/Lane closed: applied on both streets/)).toBeVisible()
  await expect(page.getByText('1 incident, on both streets')).toBeVisible()
  await page.getByRole('button', { name: 'Clear all', exact: true }).click()
  await expect.poll(async () => (await live(page))?.events.length).toBe(0)
  expect(errors).toEqual([])
})

test('switches between the streets in single view at the same moment and camera', async ({ page }) => {
  await choose(page)
  await page.getByRole('button', { name: 'Look at one street' }).click()
  await warm(page)
  const shown = step(page).getByRole('group', { name: 'Street shown' })
  await expect(shown.getByRole('button', { name: 'Today' })).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(async () => (await live(page))?.speedTarget).toBe(1)
  await page.waitForTimeout(6000) // the opening glide
  const eye = () => page.evaluate(() => (window as unknown as { __interstate: { camera: { position: { toArray(): number[] } } } }).__interstate.camera.position.toArray().map(Math.round))
  const before = (await live(page))!.simSec, at = await eye()
  await shown.getByRole('button', { name: 'City proposal' }).click()
  await expect.poll(async () => (await live(page))?.scenarioId ? (await shown.getByRole('button', { name: 'City proposal' }).getAttribute('aria-pressed')) : null).toBe('true')
  await warm(page)
  await expect.poll(async () => (await live(page))?.simSec ?? 0, { timeout: 120_000 }).toBeGreaterThanOrEqual(before)
  expect(await eye()).toEqual(at)
})
