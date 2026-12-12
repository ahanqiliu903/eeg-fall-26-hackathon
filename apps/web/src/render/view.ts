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

interface ViewState {
  /** Last requested move. `nonce` changes on every request so repeats still fire. */
  move: (CameraMove & { nonce: number }) | null
  /** Keep the camera on the selected vehicle. Any manual pan switches it off. */
  tracking: boolean
  /** Compass heading the camera looks toward, degrees clockwise from north. */
  headingDeg: number
  go(move: CameraMove): void
  setTracking(on: boolean): void
}

let nonce = 0
export const useViewStore = create<ViewState>(set => ({
  move: null,
  tracking: false,
  headingDeg: 0,
  go: move => set({ move: { ...move, nonce: ++nonce }, ...(move.kind === 'north' ? {} : { tracking: false }) }),
  setTracking: tracking => set({ tracking }),
}))
