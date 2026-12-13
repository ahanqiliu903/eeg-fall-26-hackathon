import type { TrafficAlert } from '@interstate/contracts'
import { mainProblem } from './text'

export const FIRST_OBJECTIVE = 'exit14-morning-rush'

interface ObjectiveBrief {
  title: string
  brief: string
  atProblem?(alert: TrafficAlert): boolean
}

export const OBJECTIVES: Record<string, ObjectiveBrief> = {
  [FIRST_OBJECTIVE]: {
    title: 'Morning rush',
    brief: 'Get more Newark drivers onto the Bay Extension and keep northbound traffic moving.',
  },
  'exit14-westbound-split': {
    title: 'The westbound split',
    brief: 'Drivers queue outside the westbound entrance. Give I-78 Express and I-95 South more room while keeping the other exits moving.',
    atProblem: alert => alert.portalId === 'hce_wb_in' || alert.laneIds.some(id => id.startsWith('hce_wb_in_')),
  },
  'exit14-northbound-shortcut': {
    title: 'A northbound shortcut',
    brief: 'Give drivers on the northbound All Vehicles roadway a faster route onto the Bay Extension. Keep the Cars Only and Newark approaches moving.',
    atProblem: alert => alert.laneIds.some(id => id.startsWith('th_') || id.startsWith('s_e_')),
  },
}

export function objectiveProblem(alerts: TrafficAlert[], testId?: string): TrafficAlert | undefined {
  const atProblem = testId ? OBJECTIVES[testId]?.atProblem : undefined
  return mainProblem(atProblem ? alerts.filter(atProblem) : alerts)
}
