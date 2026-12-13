import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import type { ReplayManifest } from '@interstate/contracts'

const manifestPath = new URL('../../apps/web/public/fifth/sample/manifest.json', import.meta.url)
const sample = () => JSON.parse(readFileSync(manifestPath, 'utf8')) as ReplayManifest

async function openPilot(page: Page) {
  await page.route('**/api/**', route => route.abort())
  await page.route('**/fifth/pilot/manifest.json', route => route.fulfill({ status: 404 }))
  await page.goto('/')
  await page.getByRole('radio', { name: /Fifth Avenue/ }).check()
  await page.getByRole('button', { name: 'Compare this place' }).click()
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

test('shows added sidewalk width, exactly zero time change, and an empty cohort', async ({ page }) => {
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
  await expect(page.getByText('Little or no change · 0 s difference')).toBeVisible()
  await expect(page.getByText(/0 matched cyclists/)).toBeVisible()
  await expect(page.getByText('No result')).toBeVisible()
  await expect(page.getByText('Proposal 21.8 ft')).toBeVisible()
})
