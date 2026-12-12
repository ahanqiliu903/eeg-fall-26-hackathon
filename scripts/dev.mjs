import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'

// Both children inherit the terminal. Closing either process closes this run.
const apiPort = process.env.DEV_API_PORT || '8000'
const webPort = process.env.DEV_WEB_PORT || '5173'
if (![apiPort, webPort].every(p => /^\d+$/.test(p) && +p > 0 && +p < 65536) || apiPort === webPort)
  throw new Error('Choose distinct valid DEV_API_PORT and DEV_WEB_PORT values')
const children = new Set()
let ending = false
function stop(code = 0) {
  if (ending) return
  ending = true
  process.exitCode = code
  for (const child of children) child.kill('SIGTERM')
}
function run(command, args, env = {}) {
  const child = spawn(command, args, { stdio: 'inherit', env: { ...process.env, ...env } })
  children.add(child)
  child.on('error', error => { console.error(error.message); stop(1) })
  child.on('exit', code => { children.delete(child); stop(code || 0) })
  return child
}
process.on('SIGINT', () => stop())
process.on('SIGTERM', () => stop())
run('uv', ['run', '--cache-dir', '.uv-cache', '--locked', 'python', '-m', 'uvicorn',
  'app.main:app', '--app-dir', 'services/sim', '--host', '127.0.0.1', '--port', apiPort,
  '--workers', '1', '--no-access-log', '--log-level', 'warning', '--ws-max-size', '8192'],
  { ALLOWED_ORIGINS: `http://localhost:${webPort},http://127.0.0.1:${webPort}`, INTERSTATE_DEMAND: process.env.INTERSTATE_DEMAND || 'traffic' })
let ready = false
for (let i = 0; i < 120 && !ending; i++) {
  try {
    const response = await fetch(`http://127.0.0.1:${apiPort}/health`, { signal: AbortSignal.timeout(500) })
    if (response.ok) { ready = true; break }
  } catch {}
  await delay(250)
}
if (!ending && ready) run('npm', ['run', 'dev', '--', '--port', webPort], { VITE_API_BASE_URL: `http://localhost:${apiPort}` })
else if (!ending) { console.error('Simulation service did not become ready.'); stop(1) }
