import { expect, test, type Page } from '@playwright/test'

import { TrafficProfileInfo } from '@interstate/contracts'

// CI draws about 2 frames per second, where one click or screenshot can take over 15 seconds.
test.use({ actionTimeout:60_000 })

const profileRoute = '**/api/sessions/*/traffic-info'
const trafficButton = (page: Page) => page.getByRole('button', { name: 'Traffic Data', exact: true })
const panel = (page: Page) => page.getByRole('dialog', { name: 'Traffic Data', exact: true })

async function start(page: Page, road: RegExp) {
  await page.goto('/')
  await expect(page.getByRole('radio', { name: road })).toBeEnabled()
  await page.getByRole('radio', { name: road }).check({ force: true })
  await page.getByText(road.source.includes('Turnpike') ? 'Free play' : 'Date, time and seed', { exact: true }).click()
  await page.getByLabel('Date', { exact: true }).fill('2026-12-14')
  await page.getByLabel('Local time (ET)', { exact: true }).fill('07:59')
  await page.getByRole('button', { name: 'Start simulation', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeEnabled()
  await expect(trafficButton(page)).toBeEnabled()
}
const hour = (page: Page) => page.locator('.clock time').getAttribute('datetime').then(value =>
  Number(new Intl.DateTimeFormat('en-US', {timeZone:'America/New_York',hour:'numeric',hourCycle:'h23'}).format(new Date(value!))))
const leave = (page: Page) => page.getByRole('button', {name:'Exit to road select',exact:true}).click()

for (const [name, road, id] of [
  ['Exit 14', /NJ Turnpike/, 'turnpike14'],
  ['FDR Drive', /FDR Drive/, 'fdr_lower_manhattan'],
] as const) {
  test(`${name} shows cached model inputs and follows the simulated hour`, async ({page}, testInfo) => {
    let requests = 0
    page.on('request', req => { if (/\/api\/sessions\/[^/]+\/traffic-info$/.test(req.url())) requests++ })
    try {
      await start(page, road)
      const response = page.waitForResponse(r => /\/api\/sessions\/[^/]+\/traffic-info$/.test(r.url()) && r.ok())
      await trafficButton(page).click()
      const info = TrafficProfileInfo.parse(await (await response).json())
      expect(info.roadId).toBe(id)
      expect(info.weekdayHourlyVehPerHour).toHaveLength(24)
      expect(info.weekendHourlyVehPerHour).toHaveLength(24)
      expect(info.weekdayHourlyVehPerHour.every(n => Number.isFinite(n) && n >= 0)).toBe(true)
      await expect(panel(page)).toBeVisible()
      const chart = panel(page).getByRole('img', { name:'24-hour modeled traffic demand profile' })
      await expect(chart).toBeVisible()
      await expect.poll(async () => Number(await panel(page).locator('[data-selected-hour]').getAttribute('data-selected-hour'))).toBe(await hour(page))
      await expect(panel(page)).toContainText(/simulat|modeled/i)
      const selected = await hour(page)
      await expect(panel(page)).toContainText(info.weekdayHourlyVehPerHour[selected]!.toLocaleString('en-US'))
      const retrieved = info.evidence.filter(e => e.retrievedWith === 'string')
      if (retrieved.length) {
        await expect(panel(page)).toContainText('Retrieved with String')
        for (const entry of retrieved) {
          expect(entry.value).toBeGreaterThan(0)
          expect(entry.units).toBeTruthy()
          expect(entry.sourceYear).toBeGreaterThan(1900)
          expect(entry.sourceUrl).toMatch(/^https:\/\//)
          expect(entry.metric).toBeTruthy()
          expect(await panel(page).locator('a').evaluateAll(links => links.map(a => a.getAttribute('href')))).toContain(entry.sourceUrl)
        }
      } else await expect(panel(page).getByText('Retrieved with String', {exact:true})).toHaveCount(0)
      await page.screenshot({path:testInfo.outputPath('traffic-info.png')})
      const count = requests
      await page.keyboard.press('Escape')
      await expect(panel(page)).not.toBeVisible()
      await expect(trafficButton(page)).toBeFocused()
      const slider = page.getByRole('slider', {name:'Simulation speed',exact:true})
      await slider.focus()
      await slider.press('End')
      await trafficButton(page).click()
      await expect(panel(page)).toBeVisible()
      await expect.poll(() => hour(page), {timeout:45_000}).toBeGreaterThanOrEqual(8)
      await expect.poll(async () => Number(await panel(page).locator('[data-selected-hour]').getAttribute('data-selected-hour'))).toBe(await hour(page))
      expect(requests).toBe(count)
      if (id === 'turnpike14') {
        await page.getByRole('region', {name:'Next step',exact:true}).getByRole('button', {name:'Build roads',exact:true}).click()
        await expect(panel(page)).not.toBeVisible()
        await expect(trafficButton(page)).toBeDisabled()
        await expect(page.getByRole('region', {name:'Build roads',exact:true})).toBeVisible()
        await page.getByRole('button', {name:'Close build tools',exact:true}).click()
        await expect(trafficButton(page)).toBeEnabled()
      } else await page.keyboard.press('Escape')
    } finally {
      const exit = page.getByRole('button', {name:'Exit to road select',exact:true})
      if (await exit.isVisible().catch(() => false)) await leave(page)
    }
  })
}

test('a failed evidence request can retry and missing evidence has no String claim', async ({page}) => {
  await page.route(profileRoute, route => route.fulfill({status:503,json:{detail:'Unavailable'}}))
  try {
    await start(page, /FDR Drive/)
    await trafficButton(page).click()
    await expect(panel(page)).toContainText('Traffic data unavailable')
    await page.unroute(profileRoute)
    await page.route(profileRoute, async route => {
      const response = await route.fetch()
      const info = await response.json()
      await route.fulfill({response,json:{...info,evidence:[],retrievedAt:null}})
    })
    await panel(page).getByRole('button', {name:/retry/i}).click()
    await expect(panel(page).getByRole('img', {name:'24-hour modeled traffic demand profile'})).toBeVisible()
    await expect(panel(page)).toContainText('Published counts unavailable')
    await expect(panel(page).getByText('Retrieved with String', {exact:true})).toHaveCount(0)
  } finally {
    const exit = page.getByRole('button', {name:'Exit to road select',exact:true})
    if (await exit.isVisible().catch(() => false)) await leave(page)
  }
})
