// The public address of the simulator. Browsers talk to this server, which passes each request and
// live traffic stream on to the computer that runs SUMO. That computer reports its current address
// to POST /api/host, so it can move or restart without a new deploy.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createHash, timingSafeEqual } from 'node:crypto'
import { getStore } from '@netlify/blobs'
import { onShutdown, type Config } from '@netlify/server'
import { WebSocket, WebSocketServer } from 'ws'

const MAX_BODY_BYTES = 262_144
const MAX_BACKLOG_BYTES = 4_000_000
const MAX_VIEWERS = 100
const API = /^\/api\/(scenes|tests|bundles|designs|sessions)(\/[\w-]+){0,3}$/
const STREAM = /^\/ws\/sessions\/[\w-]{1,128}$/
// Roads change only with a new simulator version. Caching them spares the simulator's connection.
const CACHED = /^\/api\/(scenes|bundles)\/[\w-]+(\/scene)?$/
// Netlify does not tell a server its own address. The simulator's ALLOWED_ORIGINS must name the same one.
const site = process.env.SITE_URL || 'https://interstate-traffic.netlify.app'

const store = () => getStore({ name: 'simulator', consistency: 'strong' })
let host: { url: string | null; at: number } = { url: null, at: 0 }
/** SIMULATOR_URL fixes the address, for a permanent server or local work. */
async function simulator(): Promise<string | null> {
  if (process.env.SIMULATOR_URL) return process.env.SIMULATOR_URL.replace(/\/+$/, '')
  if (Date.now() - host.at > 10_000) host = { url: await store().get('url', { type: 'text' }), at: Date.now() }
  return host.url
}

const digest = (s: string) => createHash('sha256').update(s).digest()
function isHost(req: IncomingMessage) {
  const key = process.env.SIMULATOR_KEY
  return !!key && key.length >= 32 && timingSafeEqual(digest(req.headers.authorization ?? ''), digest('Bearer ' + key))
}
/** Browsers name the page that calls. Only this site's own pages may. */
const isOwnPage = (req: IncomingMessage) => req.headers.origin === site

function reply(res: ServerResponse, status: number, detail?: string) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(detail === undefined ? '' : JSON.stringify({ detail }))
}

async function readBody(req: IncomingMessage): Promise<Buffer | null> {
  const parts: Buffer[] = []
  let size = 0
  for await (const part of req) {
    size += part.length
    if (size > MAX_BODY_BYTES) return null
    parts.push(part)
  }
  return Buffer.concat(parts)
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  const path = (req.url ?? '/').split('?')[0]!, method = req.method ?? 'GET'
  if (path === '/api/host' && method === 'POST') {
    if (!isHost(req)) return reply(res, 401, 'Unauthorized')
    const url = (await readBody(req))?.toString() ?? ''
    if (!/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(url)) return reply(res, 422, 'Unexpected address')
    await store().set('url', url)
    host = { url, at: Date.now() }
    return reply(res, 204)
  }
  if (path !== '/health' && !API.test(path)) return reply(res, 404, 'Not found')
  if (!['GET', 'POST', 'DELETE'].includes(method)) return reply(res, 405, 'Method not allowed')
  if (req.headers.origin !== undefined || method !== 'GET') {
    if (!isOwnPage(req)) return reply(res, 403, 'Forbidden')
  }
  const body = method === 'POST' ? await readBody(req) : undefined
  if (body === null) return reply(res, 413, 'Request too large')

  const base = await simulator()
  if (!base) return reply(res, 503, 'The simulator is offline')
  const query = req.url?.split('?')[1]
  let answer: Response, data: Buffer
  try {
    answer = await fetch(base + path + (query ? '?' + query : ''), {
      method, redirect: 'error', signal: AbortSignal.timeout(15_000),
      ...(body && { body: new Uint8Array(body), headers: { 'Content-Type': req.headers['content-type'] ?? '' } }),
    })
    data = Buffer.from(await answer.arrayBuffer())
  } catch {
    return reply(res, 502, 'The simulator is not responding')
  }
  const type = answer.headers.get('content-type')
  // A closed tunnel answers with the provider's own web page.
  if (type && !type.startsWith('application/json')) return reply(res, 502, 'The simulator is not responding')
  res.writeHead(answer.status, {
    'Cache-Control': 'no-store',
    ...(type && { 'Content-Type': type }),
    ...(method === 'GET' && answer.ok && CACHED.test(path) && { 'Netlify-CDN-Cache-Control': 'public, max-age=60' }),
  })
  res.end(data)
}

const server = createServer((req, res) => {
  handle(req, res).catch(error => {
    console.error(error instanceof Error ? error.message : 'Request failed')
    if (!res.headersSent) reply(res, 500, 'Request failed')
    else res.end()
  })
})

// Frames are repetitive JSON, so compression cuts them to about a quarter.
const viewers = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: { threshold: 1024 } })
server.on('upgrade', (req, socket, head) => {
  const path = (req.url ?? '').split('?')[0]!
  const refuse = (status: string) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
  socket.on('error', () => socket.destroy())
  if (!STREAM.test(path)) return refuse('404 Not Found')
  if (!isOwnPage(req)) return refuse('403 Forbidden')
  if (viewers.clients.size >= MAX_VIEWERS) return refuse('503 Service Unavailable')
  viewers.handleUpgrade(req, socket, head, viewer => { void relay(viewer, path) })
})

async function relay(viewer: WebSocket, path: string) {
  let source: WebSocket | undefined
  viewer.on('error', () => viewer.terminate())
  viewer.on('close', () => source?.terminate())
  // The stream is one way. Commands use HTTP.
  viewer.on('message', () => viewer.close(1008))
  const base = await simulator().catch(() => null)
  if (viewer.readyState !== WebSocket.OPEN) return
  if (!base) return viewer.close(1013)
  source = new WebSocket(base.replace(/^http/, 'ws') + path, { origin: site, maxPayload: 16_000_000, handshakeTimeout: 10_000 })
  source.on('message', (data, isBinary) => {
    // Every frame is complete, so a slow viewer skips some instead of falling behind.
    if (viewer.readyState === WebSocket.OPEN && viewer.bufferedAmount < MAX_BACKLOG_BYTES)
      viewer.send(data, { binary: isBinary })
  })
  source.on('error', () => viewer.close(1011))
  source.on('close', () => viewer.close(1001))
}

onShutdown(() => {
  for (const viewer of viewers.clients) viewer.close(1012)
})

export default server
export const config: Config = { path: ['/api/*', '/ws/*', '/health'], region: 'cmh', size: 'small' }
