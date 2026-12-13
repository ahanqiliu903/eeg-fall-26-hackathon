import { createContext, useContext } from 'react'
import type { SimulationSnapshot } from '@interstate/contracts'
import type { World } from '../render/build'
import type { Daylight } from '../render/daylight'
import type { Env } from '../render/material'
import type { Motion } from '../render/motion'
import type { Crowd } from '../render/people'

/** Mutable per-viewport state. Frame loops read it directly, so snapshots never re-render the map. */
export interface Stage {
  world: World
  motion: Motion
  /** People on foot and on bicycles, on maps that have them. */
  walkers: Crowd
  cyclists: Crowd
  env: Env
  light: Daylight
  live: {
    snapshot: SimulationSnapshot | null
    selectedLaneId: string | null
    selectedVehicleId: string | null
    hoverLaneId: string | null
    xray: boolean
    /** Screen boxes of the road names now shown: centre x, y, width, height. Landmark names keep clear. */
    labels: number[][]
  }
  twin: boolean
}
export const StageContext = createContext<Stage | null>(null)
export const useStage = () => {
  const s = useContext(StageContext)
  if (!s) throw new Error('Scene part rendered outside its viewport')
  return s
}
export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches
