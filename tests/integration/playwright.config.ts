import { defineConfig } from '@playwright/test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const web = process.env.E2E_WEB_URL || 'http://localhost:5174'
const api = process.env.E2E_API_URL || 'http://localhost:8001'

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  timeout: 180_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['json', { outputFile: fileURLToPath(new URL('../../test-results/integration/results.json', import.meta.url)) }]],
  outputDir: '../../test-results/integration',
  use: {
    baseURL: web,
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      channel: process.env.CHROME_CHANNEL || (process.env.CI ? undefined : 'chrome'),
      // E2E_GPU=1 draws with the Mac's own graphics, which is much faster. CI has none.
      args: process.env.E2E_GPU ? ['--use-angle=metal', '--ignore-gpu-blocklist']
        : ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    },
  },
  webServer: process.env.E2E_EXTERNAL ? undefined : [
    {
      command: `.venv/bin/python -m uvicorn app.main:app --app-dir services/sim --host 127.0.0.1 --port ${new URL(api).port} --workers 1 --no-access-log --log-level warning --ws-max-size 8192`,
      cwd: root,
      url: api + '/health',
      timeout: 60_000,
      reuseExistingServer: false,
      env: { ALLOWED_ORIGINS: web, INTERSTATE_DEMAND: 'traffic' },
    },
    {
      command: `npm run dev -- --config tests/integration/vite.config.ts --host 127.0.0.1 --port ${new URL(web).port}`,
      cwd: root,
      url: web,
      timeout: 60_000,
      reuseExistingServer: false,
      env: { VITE_API_BASE_URL: api },
    },
  ],
})
