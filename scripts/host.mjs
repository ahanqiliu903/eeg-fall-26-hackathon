// Runs the simulations for the public site on this computer, through a Cloudflare quick tunnel.
// The tunnel address changes on every start. This reports it to apps/web/netlify/server, so nothing is republished.
// Usage: npm run host   (Ctrl+C takes simulations offline)
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const root = fileURLToPath(new URL('..', import.meta.url))
const site = (process.env.SITE_URL || 'https://interstate-traffic.netlify.app').replace(/\/+$/, '')
const port = process.env.HOST_API_PORT || '8020'
if (!/^\d+$/.test(port)) throw new Error('HOST_API_PORT must be a port number')
let key = process.env.SIMULATOR_KEY
try { key ||= readFileSync(root + '.env.simulator', 'utf8').match(/^SIMULATOR_KEY=(\S+)/m)?.[1] } catch {}
if (!key) throw new Error('Put SIMULATOR_KEY in .env.simulator. It must match the one set on Netlify.')
const children = new Set()
let ending = false

function stop(code = 0) {
  if (ending) return
  ending = true
  process.exitCode = code
  for (const child of children) child.kill('SIGTERM')
}
function start(command, args, options = {}) {
  const child = spawn(command, args, { cwd: root, stdio: 'inherit', ...options })
  children.add(child)
  child.on('error', error => { console.error(`${command}: ${error.message}`); stop(1) })
  child.on('exit', () => children.delete(child))
  return child
}
async function healthy(base, label) {
  for (let i = 0; i < 90 && !ending; i++) {
    try {
      const res = await fetch(base + '/health', { signal: AbortSignal.timeout(4000) })
      if (res.ok && (await res.json()).status === 'ok') return
    } catch {}
    await delay(1000)
  }
  throw new Error(`${label} did not become ready`)
}
/** Cloudflare sometimes refuses a new address for a while, so wait longer each time. */
async function openTunnel() {
  for (const wait of [0, 30, 60, 120, 240]) {
    if (wait) console.log(`No tunnel address yet. Trying again in ${wait} s.`)
    await delay(wait * 1000)
    if (ending) break
    const tunnel = start('cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`],
      { stdio: ['ignore', 'ignore', 'pipe'] })
    let log = ''
    const address = await new Promise(resolve => {
      tunnel.stderr.on('data', chunk => {
        log = (log + chunk).slice(-20000)
        const found = log.match(/https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/)
        if (found) resolve(found[0])
      })
      tunnel.on('close', () => resolve(null))
    })
    if (address) {
      const lost = () => { if (!ending) { console.error('The tunnel stopped.'); stop(1) } }
      if (tunnel.exitCode !== null) lost()
      tunnel.on('exit', lost)
      return address
    }
    console.error(log.trim().split('\n').at(-1))
  }
  throw new Error('Cloudflare gave no tunnel address. Try again later.')
}

process.on('SIGINT', () => stop())
process.on('SIGTERM', () => stop())
try {
  if (await fetch(`http://127.0.0.1:${port}/health`).then(() => true, () => false))
    throw new Error(`Port ${port} is already in use`)
  // The key stays out of the simulator's environment.
  const { SIMULATOR_KEY: _, ...env } = process.env
  const simulator = start('uv', ['run', '--cache-dir', '.uv-cache', '--locked', 'python', '-m', 'uvicorn',
    'app.main:app', '--app-dir', 'services/sim', '--host', '127.0.0.1', '--port', port, '--workers', '1',
    '--no-access-log', '--log-level', 'warning', '--ws-max-size', '8192'],
  { env: { ...env, ALLOWED_ORIGINS: site } })
  simulator.on('exit', () => { if (!ending) { console.error('The simulator stopped.'); stop(1) } })
  await healthy(`http://127.0.0.1:${port}`, 'The simulator')

  const tunnel = await openTunnel()
  await delay(5000) // An early lookup caches a missing name.
  await healthy(tunnel, 'The tunnel')
  const res = await fetch(site + '/api/host', {
    method: 'POST', body: tunnel, headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(30_000),
  })
  if (res.status !== 204) throw new Error(`The site refused this computer's address (HTTP ${res.status})`)
  await healthy(site, 'The site')
  if (process.platform === 'darwin') start('caffeinate', ['-i', '-w', String(process.pid)])
  console.log(`\nSimulations are live at ${site}\nKeep this running and the computer awake. Ctrl+C takes them offline.`)
} catch (error) {
  if (!ending) console.error(error.message)
  stop(1)
}
