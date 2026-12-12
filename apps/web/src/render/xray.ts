import type { Lane, LaneState } from '@interstate/contracts'

// One definition for the 3D ribbons and the UI legend, so they cannot disagree.
// Metric: engine lane mean speed / posted speed limit in the current snapshot.
export const XRAY_METRIC = 'Lane mean speed ÷ speed limit, current snapshot'

/** Stops run from stopped (0) to free flow (1). Ordered in lightness as well as hue. */
export const XRAY_STOPS = [
  { at: 0, color: '#d81e5b', label: 'Stopped' },
  { at: 0.25, color: '#f2542d', label: '25%' },
  { at: 0.5, color: '#f7a823', label: '50%' },
  { at: 0.75, color: '#b9dc7a', label: '75%' },
  { at: 1, color: '#7fe3dc', label: 'At limit' },
] as const
export const XRAY_EMPTY = '#5c6b73' // no vehicles, so no measured speed
export const XRAY_CLOSED = '#ff6a13'

/** 0..1 speed ratio, or null when the engine reports no speed for the lane. */
export function speedRatio(lane: Lane, state: LaneState | undefined): number | null {
  if (!state || state.meanSpeedMps === null) return null
  return Math.min(1, state.meanSpeedMps / lane.speedLimitMps)
}
