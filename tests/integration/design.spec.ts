import { expect, test, type Page } from '@playwright/test'

// Phase H: the design loop as a player does it, with a mouse, the real compiler and real SUMO.
// Drawn in software these take too long to finish, so CI leaves them out. Run them with E2E_GPU=1 before a release.
test.skip(!!process.env.CI && !process.env.E2E_GPU, 'Needs a graphics card')
type Spot = [east: number, north: number, up: number]
const EXIT = 'hce_eb_out'

/** Look straight at a spot, then click it on the road. */
async function clickRoad(page: Page, at: Spot) {
  const look = () => page.evaluate(async p => {
    const { useViewStore } = await import('/src/render/view.ts' as string)
    useViewStore.getState().go({ kind: 'place', at: [p[0], p[2], -p[1]] })
  }, at)
  const where = () => page.evaluate(p => {
    const probe = (window as unknown as { __interstate: { camera: { position: { clone(): { set(...v: number[]): { project(c: unknown): { x: number; y: number } } } } } } }).__interstate
    const v = probe.camera.position.clone().set(p[0], p[2], -p[1]).project(probe.camera)
    const r = document.querySelector('canvas')!.getBoundingClientRect()
    return { x: Math.round(r.left + (v.x + 1) / 2 * r.width), y: Math.round(r.top + (1 - v.y) / 2 * r.height) }
  }, at)
  await look()
  let last = { x: NaN, y: NaN }
  await expect.poll(async () => { const now = await where(), still = now.x === last.x && now.y === last.y; last = now; return still }, { intervals: [400] }).toBe(true)
  await page.mouse.click(last.x, last.y)
}
const next = (page: Page) => page.getByRole('region', { name: 'Next step' })
const settled = (page: Page) => expect(next(page).getByRole('button', { name: 'Cancel' })).toHaveCount(0, { timeout: 120_000 })
async function press(page: Page, name: string | RegExp) {
  await next(page).getByRole('button', { name }).click()
  await settled(page)
}
async function open(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: /Start building/ }).click()
  await expect(next(page).getByRole('button', { name: 'Skip to first jam' })).toBeEnabled()
  await press(page, 'Skip to first jam')
  await next(page).getByRole('button', { name: 'Build roads' }).click()
  await expect(page.getByRole('region', { name: 'Build roads' })).toBeVisible()
}
const state = (page: Page) => page.evaluate(async () => {
  const load = (path: string) => import(path) // The same modules the app runs.
  const build = (await load('/src/build/store.ts')).useBuildStore.getState()
  const sim = (await load('/src/simulation.ts')).useSimulationStore.getState()
  const { tested } = (await load('/src/ui/results/retest.ts')).useRetest.getState()
  const cut = (sim.snapshot?.alerts ?? []).filter((a: { kind: string }) => a.kind === 'unreachable').length
  return { draft: build.draft?.revisionId as string, edits: build.draft?.edits.length as number, undo: build.past.length as number,
    tested: tested?.revisionId ?? null, scene: sim.scene?.version as string, session: sim.session?.sessionId as string, cut, simSec: sim.snapshot?.simSec as number }
})
async function remove(page: Page, at: Spot) {
  await page.getByRole('button', { name: 'Select road' }).click()
  await clickRoad(page, at)
  await page.getByRole('button', { name: 'Remove road', exact: true }).click()
  await page.getByRole('button', { name: 'Confirm removal' }).click()
}

test('a player widens the exit, relinks two lanes and meets the goal', async ({ page }, info) => {
  await open(page)
  await page.getByRole('button', { name: 'Select road' }).click()
  await clickRoad(page, [983.9, -471.7, 8.2])
  await expect(page.getByRole('region', { name: 'Build roads' })).toContainText('Newark Bay Extension')
  await page.getByLabel('Lanes', { exact: true }).fill('3')
  await page.getByRole('button', { name: 'Apply road settings' }).click()
  await page.getByRole('button', { name: 'Lane links' }).click()
  for (const spot of [[229, -81, 14], [273.6, -94.4, 13.9], [231.5, -74, 14], [275.2, -91.3, 13.9]] as Spot[]) await clickRoad(page, spot)
  await expect.poll(async () => (await state(page)).edits).toBe(3)
  await info.attach('draft', { body: await page.screenshot(), contentType: 'image/png' })
  await press(page, /^(Test|Retest) design/)
  await press(page, 'Compare with original')
  const results = page.locator('.results')
  await expect(results).toContainText('Goal met')
  await expect(results).toContainText('Improved overall')
  await info.attach('goal met', { body: await page.screenshot(), contentType: 'image/png' })

  // Without the second link the design falls short, and it can be held against the one that worked.
  await press(page, 'Edit this design')
  await page.getByRole('button', { name: 'Undo build edit' }).click()
  await press(page, /^(Test|Retest) design/)
  await press(page, 'Compare with original')
  await expect(results).toContainText('Goal missed')
  await press(page, 'Compare with previous')
  await expect(results).toContainText('Compared with your previous design')
  await expect(results).toContainText(/Worsened|Mixed/)
})

test('a refused ramp keeps the draft, its history and the last tested roads', async ({ page }) => {
  await open(page)
  await page.getByLabel('Shape').selectOption('straight')
  // This ramp leaves I-95 North and gets its own merge lane.
  await clickRoad(page, [105.16, -32.57, 9.56]); await clickRoad(page, [512.66, -237.8, 9.85])
  await expect.poll(async () => (await state(page)).edits).toBe(3)
  await press(page, /^(Test|Retest) design/)
  const good = await state(page)
  expect(good.tested).toBe(good.draft)

  await next(page).getByRole('button', { name: /Edit|Build/ }).first().click()
  await page.getByLabel('Shape').selectOption('straight')
  // This one cuts through the roads between I-95 South and the exit.
  await clickRoad(page, [21.63, 12.18, 11.13]); await clickRoad(page, [785.11, -384.47, 7])
  await expect.poll(async () => (await state(page)).edits).toBe(6)
  const draft = await state(page)
  await press(page, /^(Test|Retest) design/)
  await expect(next(page)).toContainText('too close to another road')
  expect(await state(page)).toEqual({ ...draft, simSec: expect.any(Number) })
  expect(draft).toMatchObject({ tested: good.tested, scene: good.scene, session: good.session })

  await page.getByRole('button', { name: 'Undo build edit' }).click()
  expect(await state(page)).toMatchObject({ draft: good.draft, tested: good.tested, session: good.session })
  await expect(next(page)).not.toContainText('too close')
  await press(page, 'Compare with original')
  expect((await state(page)).tested).toBe(good.draft)
})

test('cutting off the exit is reported, the old jam stays a place, and undo brings everyone back', async ({ page }, info) => {
  await open(page)
  await remove(page, [200.1, -59.4, 14])
  await remove(page, [-5.8, -63.3, 7])
  await expect.poll(async () => (await state(page)).edits).toBe(2)
  await press(page, /^(Test|Retest) design/)
  await expect.poll(async () => (await state(page)).cut).toBeGreaterThan(0)
  await expect(page.getByRole('region', { name: /Traffic problems/ })).toContainText('No way to I-78 East, Newark Bay Extension')
  await info.attach('cut off', { body: await page.screenshot(), contentType: 'image/png' })
  await next(page).getByRole('button', { name: /Edit|Build/ }).first().click()
  await page.getByRole('button', { name: 'Undo build edit' }).click()
  await page.getByRole('button', { name: 'Undo build edit' }).click()
  await press(page, /^(Test|Retest) design/)
  await expect.poll(async () => (await state(page)).cut).toBe(0)
})

test('an answer for an older draft never reaches the map', async ({ page }) => {
  await open(page)
  const before = await state(page)
  await remove(page, [200.1, -59.4, 14])
  let release = () => {}
  const held = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/designs/compile', async route => { await held; await route.continue() }, { times: 1 })
  await next(page).getByRole('button', { name: /^(Test|Retest) design/ }).click()
  await page.getByRole('button', { name: 'Undo build edit' }).click()
  release()
  await settled(page)
  expect(await state(page)).toMatchObject({ scene: before.scene, session: before.session, tested: null })
  await expect(next(page)).toContainText('You changed the design')
})
