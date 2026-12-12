import { create } from 'zustand'
import { z } from 'zod'
import {
  CommandAck, RoadScene, SceneSummary, SessionInfo, SessionRequest,
  SimulationCommand, SimulationSnapshot, type CommandInput,
} from '@interstate/contracts'

export interface SceneProps {
  scene: RoadScene
  snapshot: SimulationSnapshot | null
  previous: SimulationSnapshot | null
  selectedLaneId: string | null
  selectedVehicleId: string | null
  xray: boolean
  onLaneClick(id: string): void
  onVehicleClick(id: string): void
}

type Status = 'idle' | 'loading' | 'connecting' | 'connected' | 'stale' | 'offline'
interface SimulationState {
  status: Status
  error: string | null
  scenes: SceneSummary[]
  session: SessionInfo | null
  scene: RoadScene | null
  snapshot: SimulationSnapshot | null
  previous: SimulationSnapshot | null
  selectedLaneId: string | null
  selectedVehicleId: string | null
  xray: boolean
  selectLane(id: string | null): void
  selectVehicle(id: string | null): void
  setXray(enabled: boolean): void
  loadScenes(): Promise<void>
  start(request: SessionRequest): Promise<void>
  sendCommand(input: CommandInput): Promise<CommandAck>
  disconnect(): void
}

const base = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000').replace(/\/+$/, '')
const pathId = (id: string) => {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new Error('Invalid resource id')
  return id
}
async function request<T>(path: string, schema: z.ZodType<T>, body?: unknown): Promise<T> {
  const res = await fetch(base + path, {
    signal: AbortSignal.timeout(15000), credentials: 'omit',
    ...(body === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }),
  })
  if (!res.ok) throw new Error('HTTP ' + res.status)
  return schema.parse(await res.json())
}

const blank = {
  scene: null, session: null, snapshot: null, previous: null, error: null,
  selectedLaneId: null, selectedVehicleId: null, xray: false,
}

export const useSimulationStore = create<SimulationState>((set, get) => {
  let generation = 0
  let socket: WebSocket | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let watchdog: ReturnType<typeof setTimeout> | undefined
  let lanes = new Set<string>()

  function release(session: SessionInfo) {
    // The server also expires abandoned sessions if the browser disappears.
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(session.scenarioId)) return
    void fetch(base + '/api/sessions/' + pathId(session.scenarioId), {
      method: 'DELETE', credentials: 'omit', keepalive: true,
    }).catch(() => {})
  }

  function disconnect() {
    generation++
    clearTimeout(retry)
    clearTimeout(watchdog)
    const old = socket
    socket = undefined
    old?.close()
    const previous = get().session
    if (previous) release(previous)
    lanes.clear()
    set({ ...blank, status: 'idle' })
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
        const scene = await request('/api/scenes/' + pathId(body.sceneId), RoadScene)
        if (token !== generation) return
        const session = await request('/api/sessions', SessionInfo, body)
        if (token !== generation) return release(session)
        if (scene.version !== session.sceneVersion || body.sceneId !== session.sceneId) {
          release(session)
          throw new Error()
        }
        lanes = new Set(scene.lanes.map(l => l.id))
        set({ scene, session, status: 'connecting' })
        connect(session)
      } catch {
        if (token === generation) set({ ...blank, status: 'offline', error: 'Unable to start simulation' })
      }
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
