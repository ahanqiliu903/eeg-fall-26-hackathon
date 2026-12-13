import { create } from 'zustand'
import { SimulationSnapshot, type RoadScene } from '@interstate/contracts'
import { base, pathId } from '../net'

// The baseline universe: the read-only control run the engine advances in lockstep with the main session.
// The server owns its clock, speed and demand, so this client only listens.
type TwinStatus = 'idle' | 'connecting' | 'connected' | 'stale' | 'offline' | 'frozen'
interface TwinState {
  status: TwinStatus
  /** Received frames, oldest first. The two sockets are separate, so playback picks the matching one. */
  frames: SimulationSnapshot[]
  /** The roads this side drives on. The very object the main view uses when both sides share a map. */
  referenceScene: RoadScene | null
  /** Lane picked on this side when its roads differ from the main view's. */
  selectedLaneId: string | null
  attach(baselineId: string, scene: RoadScene): void
  selectLane(id: string | null): void
  /** Stop listening but keep the last frames on screen. */
  freeze(): void
  stop(): void
}

const MAX_FRAMES = 600

/** Append a frame. When full, thin older history so a fast baseline keeps covering the main clock. */
export function pushFrame(frames: SimulationSnapshot[], next: SimulationSnapshot): SimulationSnapshot[] {
  const last = frames.at(-1)
  const kept = last?.simSec === next.simSec ? frames.slice(0, -1) : frames
  const all = [...kept, next]
  return all.length > MAX_FRAMES ? all.filter((_, i) => i % 2 === 0 || i === all.length - 1) : all
}

export interface Aligned {
  snapshot: SimulationSnapshot | null
  previous: SimulationSnapshot | null
  /** Seconds the shown baseline frame trails the main clock. */
  gapSec: number
}
/** The newest baseline frame that is not ahead of the main clock. */
export function frameAt(frames: SimulationSnapshot[], simSec: number): Aligned {
  let i = frames.length - 1
  while (i >= 0 && frames[i].simSec > simSec) i--
  if (i < 0) return { snapshot: null, previous: null, gapSec: 0 }
  return { snapshot: frames[i], previous: frames[i - 1] ?? null, gapSec: simSec - frames[i].simSec }
}

/** Forget frames the main clock has already passed, keeping one for interpolation. */
export function forgetBefore(frames: SimulationSnapshot[], simSec: number): SimulationSnapshot[] {
  let i = frames.length - 1
  while (i >= 0 && frames[i].simSec > simSec) i--
  return i > 1 ? frames.slice(i - 1) : frames
}

export const useTwinStore = create<TwinState>((set, get) => {
  let socket: WebSocket | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let watchdog: ReturnType<typeof setTimeout> | undefined
  let lanes: Set<string> | undefined

  function close() {
    clearTimeout(retry)
    clearTimeout(watchdog)
    const old = socket
    socket = undefined
    old?.close()
  }
  function stop() {
    close()
    lanes = undefined
    set({ status: 'idle', frames: [], referenceScene: null, selectedLaneId: null })
  }

  function connect(id: string, attempt = 0) {
    const url = new URL(base + '/ws/sessions/' + pathId(id))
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
        const frame = SimulationSnapshot.parse(JSON.parse(data))
        const last = get().frames.at(-1)
        const known = lanes
        if (frame.scenarioId !== id || (last && frame.simSec < last.simSec) ||
            (known && (frame.vehicles.some(v => !known.has(v.laneId)) ||
              frame.laneState.some(l => !known.has(l.laneId))))) throw new Error()
        watch()
        attempt = 0
        set({ status: 'connected', frames: pushFrame(get().frames, frame) })
      } catch {
        set({ status: 'stale' })
        ws.close(4000)
      }
    }
    ws.onclose = () => {
      if (socket !== ws) return
      clearTimeout(watchdog)
      socket = undefined
      if (attempt >= 4) return set({ status: 'offline' })
      set({ status: 'stale' })
      retry = setTimeout(() => connect(id, attempt + 1), 500 * 2 ** attempt)
    }
  }

  return {
    status: 'idle', frames: [], referenceScene: null, selectedLaneId: null, stop,
    selectLane: selectedLaneId => set({ selectedLaneId }),
    freeze() {
      if (get().status === 'idle') return
      close()
      set({ status: 'frozen' })
    },
    attach(baselineId, scene) {
      stop()
      lanes = new Set(scene.lanes.map(l => l.id))
      set({ status: 'connecting', referenceScene: scene })
      connect(baselineId)
    },
  }
})

/** Keep only what playback can still need. */
export const trimTwin = (simSec: number) => {
  const { frames } = useTwinStore.getState()
  const kept = forgetBefore(frames, simSec)
  if (kept !== frames) useTwinStore.setState({ frames: kept })
}
