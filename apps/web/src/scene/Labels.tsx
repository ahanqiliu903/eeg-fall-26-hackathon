import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import { Vector3, type Sprite } from 'three'
import type { RoadScene } from '@interstate/contracts'
import { samplePath } from '../render/lanes'
import { roadLabel, signFont, type Label } from '../render/textures'
import { useStage } from './context'

const HEIGHT = .021 // share of viewport height at unit distance
interface Entry { name: string; label: Label; spots: Vector3[]; weight: number }

/** Guide-sign names from the scene, one per road, kept on screen and never overlapping. */
export function Labels({ scene }: { scene: RoadScene }) {
  const { world, twin, live } = useStage()
  const [ready, setReady] = useState(false)
  useEffect(() => { let on = true; void signFont().then(() => on && setReady(true)); return () => { on = false } }, [])
  const entries = useMemo(() => {
    if (!ready) return []
    const by = new Map<string, Entry>()
    for (const seg of scene.roadSegments) {
      if (seg.name === seg.id || seg.name.startsWith(':') || /junction|\blink\b/i.test(seg.name)) continue
      const p = world.index.byId.get(seg.laneIds[Math.floor(seg.laneIds.length / 2)]!)
      if (!p || p.length < (world.street ? 20 : 60)) continue
      const e = by.get(seg.name) ?? { name: seg.name, label: null as unknown as Label, spots: [], weight: 0 }
      for (let s = Math.min(60, p.length / 2); s < p.length; s += world.street ? 30 : 130) { const o = samplePath(p, s); e.spots.push(new Vector3(o.x, o.y + 5, o.z)) }
      e.weight += p.length * seg.laneIds.length
      by.set(seg.name, e)
    }
    // Through routes outrank ramps ("A → B") when there is not room for both.
    const rank = (e: Entry) => e.weight * (/→/.test(e.name) ? .2 : 1)
    const list = [...by.values()].sort((a, b) => rank(b) - rank(a))
    for (const e of list) e.label = roadLabel(e.name)
    return list
  }, [scene, world, ready])
  useEffect(() => () => entries.forEach(e => e.label.texture.dispose()), [entries])

  const sprites = useRef<(Sprite | null)[]>([])
  const spot = useRef<number[]>([])
  const tick = useRef(0), v = useMemo(() => new Vector3(), [])
  useFrame(({ camera, size }) => {
    if (tick.current++ % 6) return
    const dist = camera.position.y, boxes: number[][] = live.labels = []
    entries.forEach((e, i) => {
      const s = sprites.current[i]
      if (!s) return
      const h = HEIGHT * size.height * 1.6, w = h * e.label.aspect
      const test = (k: number): [number, number, number] | null => {
        v.copy(e.spots[k]!).project(camera)
        const x = (v.x + 1) / 2 * size.width, y = (1 - v.y) / 2 * size.height
        if (v.z > 1 || x < w / 2 + 12 || x > size.width - w / 2 - 12 || y < 84 || y > size.height - 110) return null
        // Space the HUD covers: metrics on the right, or on the baseline side while comparing.
        const split = innerWidth - size.width > 40
        if (split ? (twin ? x - w / 2 < 430 : x - w / 2 < 310) && y < (twin ? 550 : 260) : x + w / 2 > size.width - 310 && y < 450) return null
        if (boxes.some(b => Math.abs(b[0]! - x) < (b[2]! + w) / 2 + 60 && Math.abs(b[1]! - y) < (b[3]! + h) / 2 + 34)) return null
        return [x, y, Math.hypot(x - size.width / 2, (y - size.height / 2) * 1.3)]
      }
      // Stay put while the current spot still works; otherwise take the free spot nearest the centre.
      let k = spot.current[i] ?? -1, hit = k >= 0 ? test(k) : null
      const limit = boxes.length >= 6 ? 0 : /→/.test(e.name) ? 420 : 2600
      if (!hit && dist < limit) for (let j = 0; j < e.spots.length; j++) { const q = test(j); if (q && (!hit || q[2] < hit[2])) { hit = q; k = j } }
      const on = !!hit && dist < limit
      s.visible = on; spot.current[i] = on ? k : -1
      if (on) { s.position.copy(e.spots[k]!); boxes.push([hit![0], hit![1], w, h]) }
    })
  })
  return <>{entries.map((e, i) => <sprite key={e.name} ref={s => { sprites.current[i] = s }} visible={false}
    scale={[HEIGHT * e.label.aspect, HEIGHT, 1]} renderOrder={10}>
    <spriteMaterial map={e.label.texture} sizeAttenuation={false} depthTest={false} transparent toneMapped={false} fog={false} />
  </sprite>)}</>
}
