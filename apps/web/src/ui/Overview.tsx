import { useEffect, useMemo, useState } from 'react'
import { RoadScene, type Point } from '@interstate/contracts'
import { pathId, request } from './net'

/** Scene geometry for the map drawing on the home screen. Decorative, so failure is silent. */
export function useOverviewScene(sceneId: string | undefined): RoadScene | null {
  const [scene, setScene] = useState<{ id: string; scene: RoadScene } | null>(null)
  useEffect(() => {
    if (!sceneId) return
    let live = true
    void (async () => {
      try {
        const loaded = await request('/api/scenes/' + pathId(sceneId), RoadScene)
        if (live) setScene({ id: sceneId, scene: loaded })
      } catch { /* The Start button reports a missing scene. */ }
    })()
    return () => { live = false }
  }, [sceneId])
  return scene && scene.id === sceneId ? scene.scene : null
}

const line = (points: Point[]) => 'M' + points.map(([x, y]) => `${x.toFixed(1)} ${(-y).toFixed(1)}`).join('L')
const kindClass = (kind: string) =>
  /water|bay|river/i.test(kind) ? 'water' : /runway|taxi|apron/i.test(kind) ? 'runway' : /rail/i.test(kind) ? 'rail'
    : /build|terminal|shed|hangar|warehouse/i.test(kind) ? 'building' : 'ground'

/** Plan view drawn from the same centerlines the simulation drives on. */
export function Overview({ scene }: { scene: RoadScene }) {
  const { viewBox, ground, flat, raised } = useMemo(() => {
    // Centre on the bridges, where the interchange is, rather than on the whole network.
    const raisedPoints = scene.lanes.filter(l => l.bridge).flatMap(l => l.centerline.filter(p => p[2] > 4))
    const focus = raisedPoints.length ? raisedPoints : scene.lanes.flatMap(l => l.centerline)
    const middle = (k: 0 | 1) => focus.map(p => p[k]).sort((a, b) => a - b)[focus.length >> 1]
    const [cx, cy] = [middle(0), middle(1)]
    const roads = (bridge: boolean) => {
      const byWidth = new Map<number, string>()
      for (const l of scene.lanes) if (l.bridge === bridge)
        byWidth.set(l.widthM, (byWidth.get(l.widthM) ?? '') + line(l.centerline))
      return [...byWidth]
    }
    const order = ['ground', 'water', 'runway', 'rail', 'building']
    return {
      // The sign covers the left third, so the interchange sits right of centre.
      viewBox: `${cx - 1250} ${-cy - 640} 2000 1250`,
      ground: scene.scenery.map(s => ({ id: s.id, kind: kindClass(s.kind), d: line(s.footprint) }))
        .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)),
      flat: roads(false), raised: roads(true),
    }
  }, [scene])
  return <svg className="overview" viewBox={viewBox} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    {ground.map(g => <path key={g.id} className={`ov-${g.kind}`} d={g.kind === 'rail' ? g.d : g.d + 'Z'} />)}
    {[flat, raised].map((level, i) => <g key={i}>
      {level.map(([w, d]) => <path key={w} className="ov-casing" d={d} strokeWidth={w + 9} />)}
      {level.map(([w, d]) => <path key={w} className="ov-road" d={d} strokeWidth={w + 2.5} />)}
    </g>)}
  </svg>
}
