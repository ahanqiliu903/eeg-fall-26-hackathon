import { create } from 'zustand'
import { z } from 'zod'
import {
  CommandAck, RoadScene, SceneSummary, SessionInfo, SessionRequest,
  SimulationCommand, SimulationSnapshot, type CommandInput, type LayoutId,
} from '@interstate/contracts'

export interface SceneProps {
  scene: RoadScene
  snapshot: SimulationSnapshot | null
  previous: SimulationSnapshot | null
  selectedLaneId: string | null
  selectedVehicleId: string | null
  xray: boolean
  /** The base map. Rebuilt roads keep it, so the camera stays where the player left it. */
  mapId?: string | null
  onLaneClick(id: string): void
  onVehicleClick(id: string): void
}

/** `frozen`: the session was given up to make room for its replacement. Its last frame stays on screen. */
type Status = 'idle' | 'loading' | 'connecting' | 'connected' | 'stale' | 'offline' | 'frozen'
export type ReplaceOutcome = 'replaced' | 'failed' | 'superseded'
interface SimulationState {
  status: Status
  error: string | null
  scenes: SceneSummary[]
  mapId: string | null
  session: SessionInfo | null
  scene: RoadScene | null
  snapshot: SimulationSnapshot | null
  previous: SimulationSnapshot | null
  selectedLaneId: string | null
  selectedVehicleId: string | null
  xray: boolean
  /** A replacement session is being prepared while the current one stays on screen. */
  replacing: boolean
  replaceError: string | null
  selectLane(id: string | null): void
  selectVehicle(id: string | null): void
  setXray(enabled: boolean): void
  loadScenes(): Promise<void>
  start(request: SessionRequest): Promise<void>
  /**
   * Start a new run of the same base map and swap it in only once it exists. A failure leaves the current run as it is.
   * `onRelease` fires if a full server forces the current session to close first. `accept` has the last word
   * before the swap, so an answer to an outdated design is dropped.
   */
  replace(request: SessionRequest, hooks?: { onRelease?(): void; accept?(): boolean }): Promise<ReplaceOutcome>
  cancelReplace(): void
  sendCommand(input: CommandInput): Promise<CommandAck>
  disconnect(): void
}

const base = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000').replace(/\/+$/, '')
const pathId = (id: string) => {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new Error('Invalid resource id')
  return id
}
class HttpError extends Error {
  constructor(readonly status: number, readonly detail: string) { super('HTTP ' + status) }
}
async function request<T>(path: string, schema: z.ZodType<T>, body?: unknown): Promise<T> {
  const res = await fetch(base + path, {
    signal: AbortSignal.timeout(15000), credentials: 'omit',
    ...(body === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }),
  })
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => null)
    const detail = body && typeof body === 'object' && 'detail' in body ? body.detail : ''
    throw new HttpError(res.status, typeof detail === 'string' ? detail : '')
  }
  return schema.parse(await res.json())
}

/** A compiled design brings its own roads. Without one, the base map's, in the given layout where a road has two. */
export const loadScene = (sceneId: string, bundleId?: string, layout?: LayoutId): Promise<RoadScene> =>
  request(bundleId ? `/api/bundles/${pathId(bundleId)}/scene`
    : '/api/scenes/' + pathId(sceneId) + (layout ? `?layout=${layout}` : ''), RoadScene)

/** The server also answers 503 when an engine crashes on startup. Closing the old run would not help there. */
const isFull = (e: unknown) => e instanceof HttpError && e.status === 503 && !/startup failed/i.test(e.detail)
function whyNotReplaced(e: unknown): string {
  if (isFull(e)) return 'The server is running as many tests as it can. Try again in a minute.'
  if (e instanceof HttpError && e.status === 429) return 'Too many tests in a short time. Wait a minute, then try again.'
  if (e instanceof HttpError && e.status === 503) return 'The traffic engine could not run this design.'
  if (e instanceof Error && e.name === 'TimeoutError') return 'The server took too long to answer. Try again.'
  return 'The server did not accept this test. Try again.'
}

/** The same id can name a different stretch of road after a rebuild, so a lane carries over only if it has not moved. */
function sameLane(id: string | null, from: RoadScene | null, to: RoadScene): string | null {
  if (!id || from === to) return id
  const line = (scene: RoadScene | null) => JSON.stringify(scene?.lanes.find(l => l.id === id)?.centerline)
  return line(to) !== undefined && line(from) === line(to) ? id : null
}

const blank = {
  scene: null, mapId: null, session: null, snapshot: null, previous: null, error: null,
  selectedLaneId: null, selectedVehicleId: null, xray: false, replacing: false, replaceError: null,
}

export const useSimulationStore = create<SimulationState>((set, get) => {
  let generation = 0
  let socket: WebSocket | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let watchdog: ReturnType<typeof setTimeout> | undefined
  let lanes = new Set<string>()
  let freed: Promise<void> | undefined

  async function release(session: SessionInfo): Promise<void> {
    // The server also expires abandoned sessions if the browser disappears.
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(session.scenarioId)) return
    try {
      await fetch(base + '/api/sessions/' + pathId(session.scenarioId), {
        method: 'DELETE', credentials: 'omit', keepalive: true,
      })
    } catch { /* It expires by itself. */ }
  }

  function closeSocket() {
    clearTimeout(retry)
    clearTimeout(watchdog)
    const old = socket
    socket = undefined
    old?.close()
  }

  function disconnect() {
    generation++
    closeSocket()
    const { session, status } = get()
    if (session && status !== 'frozen') void release(session)
    lanes.clear()
    set({ ...blank, status: 'idle' })
  }

  /** Give up the running engine but keep its last frame. Resolves once the server has room again. */
  function freeze(): Promise<void> {
    const { session, status } = get()
    if (session && status !== 'frozen') {
      closeSocket()
      set({ status: 'frozen' })
      freed = release(session)
    }
    return freed ?? Promise.resolve()
  }

  function connect(session: SessionInfo, attempt = 0) {
    const url = new URL(base + '/ws/sessions/' + pathId(session.scenarioId))
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    const ws = new WebSocket(url.href)
    socket = ws
    const watch = () => {
      clearTimeout(watchdog)
      watchdog = setTimeout(() => {
        if (socket !== ws) return
        set({ status: 'stale' })
        ws.close()
      }, 5000)
    }
    watch()
    ws.onmessage = ({ data }) => {
      if (socket !== ws) return
      try {
        if (typeof data !== 'string' || data.length > 16_000_000) throw new Error()
        const snapshot = SimulationSnapshot.parse(JSON.parse(data))
        const previous = get().snapshot
        if (snapshot.scenarioId !== session.scenarioId ||
            (previous && snapshot.simSec < previous.simSec) ||
            snapshot.vehicles.some(v => !lanes.has(v.laneId)) ||
            snapshot.laneState.some(l => !lanes.has(l.laneId)) ||
            snapshot.events.some(e => e.affectedLaneIds.some(l => !lanes.has(l)))) throw new Error()
        watch()
        attempt = 0
        set({ status: 'connected', previous, snapshot, error: null })
      } catch {
        set({ status: 'stale', error: 'Invalid simulation update' })
        ws.close(4000)
      }
    }
    ws.onclose = () => {
      if (socket !== ws) return
      clearTimeout(watchdog)
      socket = undefined
      if (attempt >= 4) {
        set({ status: 'offline', error: 'Connection lost. Start a new session.' })
        return
      }
      set({ status: 'stale' })
      retry = setTimeout(() => connect(session, attempt + 1), 500 * 2 ** attempt)
    }
  }

  return {
    ...blank, scenes: [], status: 'idle', disconnect,
    selectLane: id => set({ selectedLaneId: id, selectedVehicleId: null }),
    selectVehicle: id => set({ selectedVehicleId: id, selectedLaneId: null }),
    setXray: xray => set({ xray }),
    async loadScenes() {
      if (get().session || get().status === 'loading') return
      const token = ++generation
      set({ status: 'loading', error: null })
      try {
        const scenes = await request('/api/scenes', z.array(SceneSummary).max(64))
        if (token === generation) set({ scenes, status: 'idle' })
      } catch {
        if (token === generation) set({ scenes: [], status: 'offline', error: 'Scene catalog unavailable' })
      }
    },
    async start(input) {
      disconnect()
      const token = generation
      set({ status: 'loading' })
      try {
        const body = SessionRequest.parse(input)
        const scene = await loadScene(body.sceneId, body.bundleId, body.layout)
        if (token !== generation) return
        const session = await request('/api/sessions', SessionInfo, body)
        if (token !== generation) return void release(session)
        if (scene.version !== session.sceneVersion || body.sceneId !== session.sceneId) {
          void release(session)
          throw new Error()
        }
        lanes = new Set(scene.lanes.map(l => l.id))
        set({ scene, mapId: body.sceneId, session, status: 'connecting' })
        connect(session)
      } catch {
        if (token === generation) set({ ...blank, status: 'offline', error: 'Unable to start simulation' })
      }
    },
    async replace(input, { onRelease, accept } = {}) {
      if (!get().session) {
        await get().start(input)
        return get().session ? 'replaced' : 'failed'
      }
      const token = ++generation
      set({ replacing: true, replaceError: null })
      let session: SessionInfo | undefined, fetched: RoadScene
      try {
        const body = SessionRequest.parse(input)
        fetched = await loadScene(body.sceneId, body.bundleId, body.layout)
        if (token !== generation) return 'superseded'
        const open = () => request('/api/sessions', SessionInfo, body)
        session = await open().catch(async error => {
          if (token !== generation || !isFull(error)) throw error
          onRelease?.()
          await freeze()
          if (token !== generation) throw error
          return open()
        })
        if (token !== generation) {
          void release(session)
          return 'superseded'
        }
        if (fetched.version !== session.sceneVersion || body.sceneId !== session.sceneId) throw new Error()
        if (accept && !accept()) {
          void release(session)
          set({ replacing: false })
          return 'superseded'
        }
      } catch (error) {
        if (session) void release(session)
        if (token !== generation) return 'superseded'
        set({ replacing: false, replaceError: whyNotReplaced(error) })
        return 'failed'
      }
      const old = get()
      // An unchanged road keeps its object, and with it the geometry already on the graphics card.
      const scene = old.scene?.version === fetched.version ? old.scene : fetched
      closeSocket()
      if (old.session && old.status !== 'frozen') void release(old.session)
      lanes = new Set(scene.lanes.map(l => l.id))
      set({
        scene, session, status: 'connecting', snapshot: null, previous: null, error: null, replacing: false,
        selectedVehicleId: null, selectedLaneId: sameLane(old.selectedLaneId, old.scene, scene),
      })
      connect(session)
      return 'replaced'
    },
    cancelReplace() {
      if (!get().replacing) return
      generation++ // a late answer is released, not shown
      set({ replacing: false })
    },
    async sendCommand(input) {
      const { session, status } = get()
      if (!session || status !== 'connected') throw new Error('Session unavailable')
      const command = SimulationCommand.parse({
        ...input, scenarioId: session.scenarioId, commandId: crypto.randomUUID(), issuedAt: new Date().toISOString(),
      })
      const ack = await request('/api/sessions/' + pathId(session.scenarioId) + '/command', CommandAck, command)
      if (get().session !== session || ack.commandId !== command.commandId) throw new Error('Invalid acknowledgement')
      return ack
    },
  }
})
