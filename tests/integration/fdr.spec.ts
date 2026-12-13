import { expect, test, type Page } from '@playwright/test'
import type { SimulationSnapshot } from '@interstate/contracts'

type Probe = { vehicles: number; stage: { live: { snapshot: SimulationSnapshot | null } } }
const snapshot = (page: Page) => page.evaluate(() =>
  (window as unknown as { __interstate?: Probe }).__interstate?.stage.live.snapshot ?? null)
const on = async (page: Page, segment: RegExp) =>
  (await snapshot(page))?.vehicles.filter(v => segment.test(v.laneId)) ?? []

async function launch(page: Page, road: RegExp) {
  await page.getByRole('radio', { name: road }).check({ force: true })
  const start = page.getByRole('button', { name: 'Start simulation' })
  if (road.source.includes('Turnpike')) await page.getByText('Free play', { exact: true }).click()
  await start.click()
  await expect.poll(async () => (await snapshot(page))?.vehicles.length ?? 0).toBeGreaterThan(10)
}
/** Arrow keys turn the camera, N faces it north. */
async function turns(page: Page) {
  const compass = page.getByRole('button', { name: /^Face north/ })
  const heading = async () => Number((await compass.getAttribute('aria-label'))!.match(/\d+/)![0])
  const toNorth = async () => Math.min(await heading(), 360 - await heading())
  await page.keyboard.press('n')
  await expect.poll(toNorth).toBeLessThan(2)
  await page.keyboard.down('ArrowRight')
  await expect.poll(toNorth).toBeGreaterThan(20)
  await page.keyboard.up('ArrowRight')
  await compass.click()
  await expect.poll(toNorth).toBeLessThan(2)
}
const leave = (page: Page) => page.getByRole('button', { name: 'Exit to road select', exact: true }).click()

test('FDR Drive runs with bridge traffic, a closure, and a switch back to the Turnpike', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto('/')
  await launch(page, /FDR Drive/)
  await turns(page)
  const speed = page.getByRole('slider', { name: 'Simulation speed', exact: true })
  await speed.focus()
  await speed.press('End')

  // Cars cross all three bridges, and the ramps and streets between them and FDR Drive carry traffic.
  for (const part of [/^brooklyn_bridge_/, /^manhattan_bridge_/, /^wb_(in|out)_/, /^(x2s|x2n)_bridge/, /^fly_north/,
    /^pike_nb/, /^south_eb/, /^grand_(wb|eb)/]) {
    await expect.poll(async () => (await on(page, part)).length, { timeout: 45_000, message: String(part) }).toBeGreaterThan(0)
  }
  expect((await snapshot(page))!.vehicles.every(v => v.class === 'passenger')).toBe(true)
  await page.getByRole('button', { name: 'Events', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Overturned car' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Truck rollover' })).toHaveCount(0)

  await page.getByRole('combobox', { name: 'Go to road' }).selectOption({ label: 'FDR Drive North' })
  const lane = page.getByRole('region', { name: 'Selected lane', exact: true })
  await expect(lane).toBeVisible()
  await page.getByRole('button', { name: 'Overturned car', exact: true }).click()
  await expect.poll(async () => (await snapshot(page))?.events.length).toBe(1)
  const blocked = (await snapshot(page))!.events[0]!.affectedLaneIds[0]!
  await expect.poll(async () => (await snapshot(page))?.laneState.find(l => l.laneId === blocked)?.queued ?? 0,
    { timeout: 45_000 }).toBeGreaterThan(2)
  // At the 2 frames per second of CI the page can call its data stale and turn the button off just as it is clicked.
  await expect(async () => {
    if ((await snapshot(page))?.events.length) await page.getByRole('button', { name: 'Clear all', exact: true }).click({ timeout: 10_000 })
    await expect.poll(async () => (await snapshot(page))?.events.length, { timeout: 10_000 }).toBe(0)
  }).toPass({ timeout: 60_000 })

  await leave(page)
  await launch(page, /NJ Turnpike/)
  await turns(page)
  await expect.poll(async () => (await on(page, /^i95_/)).length).toBeGreaterThan(0)
  await leave(page)
  expect(errors).toEqual([])
})
