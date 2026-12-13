import type { ReactNode } from 'react'
import type { SceneSummary } from '@interstate/contracts'
import { InterstateShield } from './Shield'

// How each road is presented. Nothing here affects the simulation: the engine's catalog decides what can run.
export interface Scenario {
  id: string
  name: string
  region: string
  /** Guide-sign wording, one entry per line. */
  sign: string[]
  /** Read before the sign text by screen readers, where the exit tab is only visual. */
  spoken?: string
  tab?: [word: string, number: string]
  short: { title: string; detail: string }
  marker(size: number): ReactNode
  topMarker: ReactNode
  /** `traffic` and `travelers` replace the general wording where a road has its own sources. */
  facts: { roads: string; scenery: string; traffic?: string; travelers?: string; incidents?: string }
  /** A recording stands in while the engine cannot run this road. */
  recording?: true
}

/** A plain white plate for a named, unnumbered road. Not a copy of any official marker. */
export function NamedRoute({ name, kind, size }: { name: string; kind: string; size: number }) {
  return <svg className="shield" height={size} width={size * 1.35} viewBox="0 0 54 40" role="img" aria-label={`${name} ${kind}`}>
    <rect x="1" y="1" width="52" height="38" rx="7" fill="#fff" />
    <rect x="3.6" y="3.6" width="46.8" height="32.8" rx="4.8" fill="none" stroke="#00573f" strokeWidth="1.8" />
    <text x="27" y="23.2" textAnchor="middle" fill="#00432f" fontSize="18.5" fontWeight="850">{name}</text>
    <text x="27" y="32.4" textAnchor="middle" fill="#00432f" fontSize="8" fontWeight="750" letterSpacing=".7">{kind.toUpperCase()}</text>
  </svg>
}

export const SCENARIOS: Scenario[] = [
  {
    id: 'turnpike14', name: 'NJ Turnpike — EWR', region: 'Newark, New Jersey',
    sign: ['NJ Turnpike', 'Newark Airport (EWR)'], spoken: 'Exit 14, ', tab: ['EXIT', '14'],
    short: { title: 'Exit 14', detail: 'Newark Airport' },
    marker: size => <><InterstateShield route="95" size={size} /><InterstateShield route="78" size={size} /></>,
    topMarker: <InterstateShield route="95" size={30} />,
    facts: {
      roads: 'Alignment and ramp directions come from OpenStreetMap. Bridge heights are estimates.',
      scenery: 'The airport, port and buildings are simplified shapes.',
    },
  },
  {
    id: 'fdr_lower_manhattan', name: 'FDR Drive — Lower Manhattan', region: 'New York, New York',
    sign: ['FDR Drive', 'Lower Manhattan'], tab: ['EXITS', '1–5'],
    short: { title: 'Lower Manhattan', detail: 'Battery to Houston St' },
    marker: size => <NamedRoute name="FDR" kind="Drive" size={size} />,
    topMarker: <NamedRoute name="FDR" kind="Drive" size={32} />,
    facts: {
      roads: 'Alignment and one-way exits come from OpenStreetMap. Deck heights are estimates. Cars reach the Brooklyn Bridge on its own ramps, and the other two bridges over city streets. Trucks are banned on FDR Drive and left off the bridges here too.',
      scenery: 'Buildings, shoreline and bridge towers come from OpenStreetMap. Cables, boats and trees are decorative.',
    },
  },
  {
    id: 'fifth_avenue', name: 'Fifth Avenue 49th to 51st', region: 'New York, New York',
    sign: ['Fifth Avenue', '49th to 51st'], recording: true,
    short: { title: 'Fifth Avenue', detail: '49th to 51st' },
    marker: size => <NamedRoute name="5th" kind="Ave" size={size} />,
    topMarker: <NamedRoute name="5th" kind="Ave" size={32} />,
    facts: {
      roads: 'Today’s widths, lanes, crossings and bus stops come from city plans, the MTA and OpenStreetMap. The proposal is our model of the design the city announced in December 2026. The bike lane’s width is worked out, not published.',
      traffic: 'City counts from different years: people walking in September 2026, bikes in summer 2019, motor traffic in late 2017. Buses follow the MTA’s October 2026 schedule. There is no live feed.',
      travelers: 'Modeled from those counts, the same on both streets. Signal timing is assumed, and no result was checked against a measurement of the street. Not a forecast.',
      incidents: 'Fictional. They happen only when you place them, and side by side they happen on both streets.',
      scenery: 'Buildings and trees are simplified shapes. Curbs, crossings and signals sit where the model has them.',
    },
  },
]

export const DEFAULT_ROAD = 'turnpike14'

/** Presentation for a catalog id. A road this build does not know still gets its catalog name. */
export function scenarioOf(id: string, catalogName?: string): Scenario {
  const name = catalogName ?? id
  return SCENARIOS.find(s => s.id === id) ?? {
    id, name, region: '', sign: [name], short: { title: name, detail: '' }, marker: () => null, topMarker: null,
    facts: { roads: 'See the scene’s own source records.', scenery: 'Simplified shapes.' },
  }
}

export interface RoadChoice { scenario: Scenario; summary: SceneSummary | null }
/** Every road this build presents, then any others the engine offers. No summary means it cannot run yet. */
export const roadChoices = (catalog: SceneSummary[]): RoadChoice[] => [
  ...SCENARIOS.map(scenario => ({ scenario, summary: catalog.find(s => s.id === scenario.id) ?? null })),
  ...catalog.filter(s => !SCENARIOS.some(k => k.id === s.id)).map(summary => ({ scenario: scenarioOf(summary.id, summary.name), summary })),
]
/** The remembered road when it can run, else the default, else whatever the engine has. */
export const pickRoad = (catalog: SceneSummary[], wanted: string | null): SceneSummary | undefined =>
  catalog.find(s => s.id === wanted) ?? catalog.find(s => s.id === DEFAULT_ROAD) ?? catalog[0]
