import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import { Vector3, type Sprite } from 'three'
import { placeLabel, signFont } from '../render/textures'
import { useStage } from './context'

const HEIGHT = .0155 // share of viewport height at unit distance, smaller than road names
/** Brown landmark signs. Earlier places in the scene win when two would overlap. */
export function Places() {
  const { world, live } = useStage(), { places } = world.scenery, [closest, farthest] = world.street ? [55, 700] as const : [260, 4200] as const
  const [ready, setReady] = useState(false)
  useEffect(() => { let on = true; void signFont().then(() => on && setReady(true)); return () => { on = false } }, [])
  const list = useMemo(() => ready ? places.map(p => ({ ...p, label: placeLabel(p.name) })) : [], [places, ready])
  useEffect(() => () => list.forEach(p => p.label.texture.dispose()), [list])
  const sprites = useRef<(Sprite | null)[]>([]), tick = useRef(0), v = useMemo(() => new Vector3(), [])
  useFrame(({ camera, size }) => {
    if (tick.current++ % 6) return
    const boxes = [...live.labels]
    list.forEach((p, i) => {
      const h = HEIGHT * size.height * 1.7, w = h * p.label.aspect
      v.set(p.x, p.y, p.z)
      const d = camera.position.distanceTo(v)
      v.project(camera)
      const x = (v.x + 1) / 2 * size.width, y = (1 - v.y) / 2 * size.height
      const on = v.z < 1 && d > closest && d < farthest && x > w / 2 && x < size.width - w / 2 && y > 84 && y < size.height - 110
        && !boxes.some(b => Math.abs(b[0]! - x) < (b[2]! + w) / 2 + 10 && Math.abs(b[1]! - y) < (b[3]! + h) / 2 + 8)
      if (on) boxes.push([x, y, w, h])
      const s = sprites.current[i]
      if (s) s.visible = on
    })
  })
  return <>{list.map((p, i) => <sprite key={p.name} ref={s => { sprites.current[i] = s }} visible={false} position={[p.x, p.y, p.z]}
    scale={[HEIGHT * p.label.aspect, HEIGHT, 1]} renderOrder={9}>
    <spriteMaterial map={p.label.texture} sizeAttenuation={false} depthTest={false} transparent toneMapped={false} fog={false} />
  </sprite>)}</>
}
