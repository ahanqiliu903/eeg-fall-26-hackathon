import { expect, test, type Page } from '@playwright/test'
import type { SimulationSnapshot } from '@interstate/contracts'

interface Probe {
  camera: { position: { x: number; y: number; z: number } }
  cameraTarget?: { x: number; y: number; z: number }
  controls?: { target: { x: number; y: number; z: number } }
  frames: number
  calls: number
  triangles: number
  vehicles: number
  stage: { live: { snapshot: SimulationSnapshot | null; selectedLaneId: string | null } }
}

function probe(page: Page) {
  return page.evaluate(() => {
    const p = (window as unknown as { __interstate?: Probe }).__interstate
    if (!p) return null
    const target = p.cameraTarget ?? p.controls?.target
    return {
      frames: p.frames, calls: p.calls, triangles: p.triangles, vehicles: p.vehicles,
      position: { x: p.camera.position.x, y: p.camera.position.y, z: p.camera.position.z },
      target: target ? { x: target.x, y: target.y, z: target.z } : null,
      snapshot: p.stage.live.snapshot, selectedLaneId: p.stage.live.selectedLaneId,
    }
  })
}
async function snapshot(page: Page) {
  return (await probe(page))?.snapshot ?? null
}
async function speed(page: Page, value: number) {
  const slider = page.getByRole('slider', { name: 'Simulation speed', exact: true })
  await slider.focus()
  if (value === 120) await slider.press('End')
  else {
    await slider.press('Home')
    for (let i = 1; i < value; i++) await slider.press('ArrowRight')
  }
  await expect.poll(async () => (await snapshot(page))?.speedTarget).toBe(value)
}
async function road(page: Page) {
  await page.getByRole('combobox', { name: 'Go to road' }).selectOption('s_e_0')
  await expect(page.getByRole('region', { name: 'Selected lane', exact: true })).toBeVisible()
  await expect.poll(async () => (await probe(page))?.selectedLaneId).toBe('s_e_0')
}
const distance = (p: Awaited<ReturnType<typeof probe>>) => {
  if (!p?.target) throw new Error('Camera target probe unavailable')
  return Math.hypot(p.position.x-p.target.x, p.position.y-p.target.y, p.position.z-p.target.z)
}

async function start(page: Page) {
  await page.goto('/')
  await page.getByText('Free play', { exact: true }).click()
  await expect(page.getByRole('button', { name: 'Start simulation' })).toBeEnabled()
  await page.getByRole('button', { name: 'Start simulation' }).click()
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeEnabled()
  await expect.poll(async () => (await probe(page))?.vehicles ?? 0).toBeGreaterThan(10)
}

test('real traffic, camera controls, incidents and synchronized comparison', async ({ page }, info) => {
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  try {
    await start(page)
    const sample = () => page.evaluate(() => {
      const p = (window as unknown as { __interstate?: Probe }).__interstate!
      return { at:performance.now(), frames:p.frames, vehicles:p.vehicles, calls:p.calls, triangles:p.triangles }
    })
    const startSample = await sample()
    await page.waitForTimeout(2500)
    const endSample = await sample()
    await info.attach('renderer-benchmark', {contentType:'application/json',body:JSON.stringify({
      ...endSample, elapsedMs:endSample.at-startSample.at,
      observedFps:1000*(endSample.frames-startSample.frames)/(endSample.at-startSample.at),
      renderer:'Headless Chrome with SwiftShader software WebGL',
    })})
    const earlier = await snapshot(page)
    await expect.poll(async () => {
      const now = await snapshot(page)
      return earlier?.vehicles.some(v => now?.vehicles.some(w => w.id === v.id && Math.hypot(w.x-v.x,w.y-v.y) > 1))
    }).toBe(true)
    await page.getByRole('button', { name: 'Pause', exact: true }).click()
    await expect.poll(async () => (await snapshot(page))?.speedTarget).toBe(0)

    // Button zoom is measured against actual Three.js camera distance.
    const initialDistance = distance(await probe(page))
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
    await expect.poll(async () => distance(await probe(page))).toBeLessThan(initialDistance * .9)
    const closer = distance(await probe(page))
    await page.getByRole('button', { name: 'Zoom out', exact: true }).click()
    await expect.poll(async () => distance(await probe(page))).toBeGreaterThan(closer * 1.1)
    // The mouse wheel must zoom both ways and left dragging must move the view.
    const canvas = page.getByRole('application', { name: /^Traffic map/ }).locator('canvas')
    const box = await canvas.boundingBox()
    expect(box).not.toBeNull()
    const pointer = { x: box!.x + box!.width * .58, y: box!.y + box!.height * .66 }
    await page.mouse.move(pointer.x, pointer.y)
    // The button zoom is still gliding. Let it finish, or it moves the starting point.
    let settled = NaN
    await expect.poll(async () => { const now = distance(await probe(page)), same = Math.abs(now - settled) < .01; settled = now; return same }, { intervals: [400] }).toBe(true)
    const beforeWheel = distance(await probe(page))
    await page.mouse.wheel(0, -400)
    await expect.poll(async () => distance(await probe(page))).toBeLessThan(beforeWheel * .98)
    const wheelIn = distance(await probe(page))
    await page.mouse.wheel(0, 400)
    await expect.poll(async () => distance(await probe(page))).toBeGreaterThan(wheelIn * 1.02)
    await speed(page, 2)
    const beforePan = (await probe(page))!
    await page.mouse.move(pointer.x, pointer.y)
    await page.mouse.down()
    for (let i = 1; i <= 12; i++) {
      await page.mouse.move(pointer.x + 90*i/12, pointer.y - 40*i/12)
      await page.waitForTimeout(100) // Keep dragging across multiple server snapshots.
    }
    await page.mouse.up()
    await expect.poll(async () => {
      const p = await probe(page)
      return p?.target && beforePan.target ? Math.hypot(p.target.x-beforePan.target.x,p.target.z-beforePan.target.z) : 0
    }).toBeGreaterThan(10)
    expect((await probe(page))?.selectedLaneId).toBeNull()

    await speed(page, 2)
    await speed(page, 120)
    await road(page)
    await page.getByRole('button', { name: 'Events', exact: true }).click()
    await page.getByRole('button', { name: 'Close lane', exact: true }).click()
    await expect.poll(async () => (await snapshot(page))?.laneState.find(l => l.laneId === 's_e_0')?.closed).toBe(true)
    await expect.poll(async () => (await snapshot(page))?.events.some(e => e.type === 'LANE_CLOSURE')).toBe(true)
    await page.getByRole('button', { name: 'Clear all', exact: true }).click()
    await expect.poll(async () => (await snapshot(page))?.events.length).toBe(0)

    await page.getByRole('button', { name: 'Truck rollover', exact: true }).click()
    await expect.poll(async () => (await snapshot(page))?.events.some(e => e.type === 'TRUCK_ROLLOVER')).toBe(true)
    await page.getByRole('button', { name: 'X-Ray', exact: true }).click()
    await expect(page.getByRole('region', { name: 'X-Ray legend' })).toBeVisible()
    await expect.poll(async () => (await snapshot(page))?.laneState.find(l => l.laneId === 's_e_0')?.queued ?? 0,
      { timeout: 30_000 }).toBeGreaterThan(2)
    await page.getByRole('button', { name: 'Metrics', exact: true }).click()
    await expect(page.getByRole('region', { name: 'Traffic metrics' })).toContainText('Waiting to enter')
    await page.getByRole('button', { name: 'Clear all', exact: true }).click()
    await expect.poll(async () => (await snapshot(page))?.laneState.find(l => l.laneId === 's_e_0')?.closed).toBe(false)

    await page.getByRole('button', { name: 'Compare', exact: true }).click()
    await page.getByRole('button', { name: 'Restart both', exact: true }).click()
    await expect(page.getByRole('application', { name: /^Baseline map/ })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('Ready. Press play to release both.', { exact: true })).toBeVisible()
    const main = await snapshot(page)
    expect(main?.speedTarget).toBe(0)
    const state = await page.evaluate(async () => {
      const url = '/src/simulation.ts'
      const { useSimulationStore } = await import(/* @vite-ignore */ url)
      const { session } = useSimulationStore.getState()
      return session as { scenarioId: string; baselineId: string; odScheduleHash: string }
    })
    expect(state.baselineId).toBeTruthy()
    expect(state.odScheduleHash).toMatch(/^[a-f0-9]{64}$/)
    await road(page)
    await page.getByRole('button', { name: 'Truck rollover', exact: true }).click()
    await expect.poll(async () => (await snapshot(page))?.events.length).toBe(1)
    await speed(page, 60)
    await expect.poll(async () => (await snapshot(page))?.simSec ?? 0).toBeGreaterThan(10)
    await expect(page.getByRole('region', { name: 'Traffic metrics' })).toContainText('Difference')
    const current = await probe(page)
    await info.attach('renderer-measurement', { contentType: 'application/json', body: JSON.stringify({
      calls: current?.calls, triangles: current?.triangles, vehicles: current?.vehicles,
      note: 'Headless software WebGL. Functional coverage, not a GPU frame-rate benchmark.',
    }) })
    expect(errors).toEqual([])
  } catch (error) {
    await info.attach('failure-before-cleanup', {body:await page.screenshot(),contentType:'image/png'})
    throw error
  } finally {
    const exit = page.getByRole('button', { name: 'Exit to road select', exact: true })
    if (await exit.isVisible()) await exit.click()
  }
})

test('stream silence is shown as stale and reconnects to real engine state', async ({ page }) => {
  let dropUpdates = false
  await page.routeWebSocket('**/ws/sessions/**', socket => {
    const upstream = socket.connectToServer()
    upstream.onMessage(message => { if (!dropUpdates) socket.send(message) })
  })
  try {
    await start(page)
    const before = (await snapshot(page))!.simSec
    dropUpdates = true
    await expect(page.getByText('Connection interrupted, reconnecting', { exact: true })).toBeVisible({ timeout: 15_000 })
    dropUpdates = false
    await expect(page.getByText('Connection interrupted, reconnecting', { exact: true })).not.toBeVisible({ timeout: 15_000 })
    await expect.poll(async () => (await snapshot(page))?.simSec ?? 0).toBeGreaterThan(before)
  } finally {
    dropUpdates = false
    const exit = page.getByRole('button', { name: 'Exit to road select', exact: true })
    if (await exit.isVisible()) await exit.click()
  }
})

test('reports renderer FPS and draw calls on real demand', async ({ page }, info) => {
  const sample = () => page.evaluate(() => {
    const p = (window as unknown as { __interstate?: Probe }).__interstate!
    return { at:performance.now(), frames:p.frames, vehicles:p.vehicles, calls:p.calls, triangles:p.triangles }
  })
  try {
    await start(page)
    const first = await sample()
    await page.waitForTimeout(3000)
    const last = await sample()
    const measured = {
      renderer: 'Headless Chrome with SwiftShader software WebGL',
      elapsedMs:Math.round(last.at-first.at), observedFps:Number((1000*(last.frames-first.frames)/(last.at-first.at)).toFixed(1)),
      firstVehicles:first.vehicles, lastVehicles:last.vehicles, drawCalls:last.calls, triangles:last.triangles,
      limitation:'This is software-renderer throughput. It does not establish physical-GPU performance.',
    }
    await expect(page.getByRole('link', { name: /OpenStreetMap contributors/ })).toBeVisible()
    await page.screenshot({path:info.outputPath('traffic-scene.png')})
    console.log('Renderer measurement', measured)
    await info.attach('renderer-benchmark', {contentType:'application/json',body:JSON.stringify(measured)})
    expect(last.frames).toBeGreaterThan(first.frames)
    expect(last.calls).toBeGreaterThan(0)
  } finally {
    const exit = page.getByRole('button', { name: 'Exit to road select', exact: true })
    if (await exit.isVisible()) await exit.click()
  }
})
