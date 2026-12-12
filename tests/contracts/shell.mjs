// Real browser, fixture HTTP catalog. No running backend or SUMO session needed.
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { createServer } from 'vite'
import session from '../../packages/contracts/fixtures/session.json' with { type: 'json' }

const server = await createServer({ root: 'apps/web', server: {host: '127.0.0.1', port: 0} })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  let calls = 0
  await page.route('**/api/scenes', route => {
    calls++
    return route.fulfill({ json: [session.summary] })
  })
  const catalog = page.waitForResponse('**/api/scenes', {timeout: 10000})
  await page.goto(server.resolvedUrls.local[0])
  await catalog
  await page.waitForLoadState('networkidle')
  assert.equal(calls, 1)
  assert.deepEqual(errors, [])
  console.log('Web shell requested the scene catalog without browser exceptions.')
} finally {
  await browser?.close()
  await server.close()
}
