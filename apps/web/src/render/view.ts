import { create } from 'zustand'

// The D/E seam. UI asks for camera moves here; the renderer carries them out.
// Nothing in this store touches simulation state.
export type CameraMove =
  | { kind: 'home' }
  | { kind: 'top' }
  | { kind: 'north' }
  | { kind: 'zoom'; factor: number }
  | { kind: 'lane'; laneId: string }
  | { kind: 'vehicle'; vehicleId: string }
  /** A fixed spot in Three.js space. It stays valid after the road that stood there is gone. */
  | { kind: 'place'; at: [number, number, number] }

/** A short note standing on the road, in Three.js space. `past` marks where something used to be. */
export interface Mark { key: string; at: [number, number, number]; text: string; past: boolean }

interface ViewState {
  marks: Mark[]
  /** Notes of the left side in Parallel Universes. */
  twinMarks: Mark[]
  /** Last requested move. `nonce` changes on every request so repeats still fire. */
  move: (CameraMove & { nonce: number }) | null
  /** Keep the camera on the selected vehicle. Any manual pan switches it off. */
  tracking: boolean
  povVehicleId: string | null
  enterPov(vehicleId: string): void
  exitPov(): void
  /** Compass heading the camera looks toward, degrees clockwise from north. */
  headingDeg: number
  /** The next map opens on its home view. Otherwise the camera stays where it was. */
  opening: boolean
  go(move: CameraMove): void
  setTracking(on: boolean): void
}

let nonce = 0
export const useViewStore = create<ViewState>(set => ({
  marks: [], twinMarks: [],
  move: null,
  tracking: false,
  povVehicleId: null,
  enterPov: povVehicleId => set({povVehicleId,tracking:false,move:null}),
  exitPov: () => set({povVehicleId:null,tracking:false,move:{kind:'home',nonce:++nonce}}),
  headingDeg: 0,
  opening: true,
  go: move => set({ povVehicleId:null, move: { ...move, nonce: ++nonce }, ...(move.kind === 'north' ? {} : { tracking: false }) }),
  setTracking: tracking => set({ tracking }),
}))
