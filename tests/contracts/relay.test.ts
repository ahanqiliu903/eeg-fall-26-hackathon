import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { gzipSync } from 'node:zlib'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { WebSocket, WebSocketServer } from 'ws'

const SITE = 'https://site.test'
const frame = JSON.stringify({ vehicles: Array.from({ length: 500 }, (_, i) => ({ id: 'car' + i, laneId: 'a_0' })) })
let simulator: Server, relay: Server, base = ''
const seen: string[] = [], origins: (string | undefined)[] = []
let streams = 0

const listen = async (server: Server) => {
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}
const closed = (ws: WebSocket) => new Promise<number>(done => ws.on('close', done))
const call = (path: string, init: RequestInit = {}) => fetch(base + path, init)
const post = (path: string, body: string, origin?: string) =>
  call(path, { method: 'POST', body, headers: { 'Content-Type': 'application/json', ...(origin && { Origin: origin }) } })

beforeAll(async () => {
  simulator = createServer(async (req, res) => {
    let body = ''
    for await (const part of req) body += part
    seen.push(`${req.method} ${req.url} ${body}`)
    if (req.url === '/api/tests') return void res.writeHead(530, { 'Content-Type': 'text/html' }).end('<p>tunnel</p>')
    if (req.method === 'DELETE') return void res.writeHead(204).end()
    res.writeHead(req.url === '/api/sessions' ? 201 : 200, { 'Content-Type': 'application/json' }).end('{"ok":true}')
  })
  const wss = new WebSocketServer({ server: simulator })
  wss.on('connection', (ws, req) => {
    streams++
    origins.push(req.headers.origin)
    ws.on('close', () => streams--)
    ws.send(frame)
    if (req.url?.endsWith('ending')) ws.close(1001)
  })
  process.env.SITE_URL = SITE
  process.env.SIMULATOR_URL = await listen(simulator)
  process.env.SIMULATOR_KEY = 'k'.repeat(40)
  relay = (await import('../../apps/web/netlify/server/index')).default
  base = await listen(relay)
})
afterAll(() => { relay.closeAllConnections(); relay.close(); simulator.closeAllConnections(); simulator.close() })

test('passes requests on and returns the answer', async () => {
  const made = await post('/api/sessions', '{"seed":7}', SITE)
  expect([made.status, await made.json()]).toEqual([201, { ok: true }])
  expect((await call('/api/sessions/abc', { method: 'DELETE', headers: { Origin: SITE } })).status).toBe(204)
  await call('/api/sessions/abc/report?final=true')
  expect(seen).toEqual(['POST /api/sessions {"seed":7}', 'DELETE /api/sessions/abc ', 'GET /api/sessions/abc/report?final=true '])
})

test('caches roads only', async () => {
  const header = 'netlify-cdn-cache-control'
  expect((await call('/api/scenes/turnpike14')).headers.get(header)).toContain('max-age=60')
  expect((await call('/api/sessions/abc/metrics')).headers.get(header)).toBeNull()
})

test('refuses other pages, other paths and large bodies before they reach the simulator', async () => {
  const before = seen.length
  expect((await post('/api/sessions', '{}', 'https://evil.test')).status).toBe(403)
  expect((await post('/api/sessions', '{}')).status).toBe(403)
  expect((await call('/api/admin')).status).toBe(404)
  expect((await call('/api/sessions/%2e%2e/x')).status).toBe(404)
  expect((await post('/api/designs/compile', 'x'.repeat(262_145), SITE)).status).toBe(413)
  expect(seen.length).toBe(before)
})

test('only the key holder may move the simulator, and only to a tunnel', async () => {
  const move = (url: string, key: string) => call('/api/host', { method: 'POST', body: url, headers: { Authorization: 'Bearer ' + key } })
  expect((await move('https://a-b.trycloudflare.com', 'wrong')).status).toBe(401)
  expect((await move('https://evil.test', 'k'.repeat(40))).status).toBe(422)
})

test('a closed tunnel reads as a simulator that does not respond', async () => {
  const res = await call('/api/tests')
  expect([res.status, await res.json()]).toEqual([502, { detail: 'The simulator is not responding' }])
})

test('streams compressed frames and closes both ends together', async () => {
  const ws = new WebSocket(base.replace('http', 'ws') + '/ws/sessions/abc', { origin: SITE })
  expect(await new Promise(done => ws.on('message', data => done(data.toString())))).toBe(frame)
  expect(ws.extensions).toContain('permessage-deflate')
  const socket = (ws as unknown as { _socket: { bytesRead: number } })._socket
  expect(socket.bytesRead).toBeLessThan(gzipSync(frame).length * 3)
  expect(origins).toEqual([SITE])
  ws.close()
  await expect.poll(() => streams).toBe(0)

  const ending = new WebSocket(base.replace('http', 'ws') + '/ws/sessions/ending', { origin: SITE })
  expect(await closed(ending)).toBe(1001)
})

test('refuses a stream to another page', async () => {
  const ws = new WebSocket(base.replace('http', 'ws') + '/ws/sessions/abc', { origin: 'https://evil.test' })
  expect(await new Promise(done => ws.on('error', e => done(e.message)))).toContain('403')
})
