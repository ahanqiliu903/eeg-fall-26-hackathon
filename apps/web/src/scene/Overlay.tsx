import { useEffect, useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import { DataTexture, LinearSRGBColorSpace, RGBAFormat, UnsignedByteType } from 'three'
import { laneOverlayMaterial } from '../render/material'
import { XRAY_EMPTY, XRAY_STOPS, speedRatio } from '../render/xray'
import { useStage } from './context'

const WIDTH = 256
const bytes = (hex: string) => { const n = parseInt(hex.slice(1), 16); return [n >> 16, n >> 8 & 255, n & 255] as const }
const STOPS = XRAY_STOPS.map(s => ({ at: s.at, rgb: bytes(s.color) })), EMPTY = bytes(XRAY_EMPTY)
function ramp(r: number, out: number[]) {
  let i = 1
  while (i < STOPS.length - 1 && STOPS[i]!.at < r) i++
  const a = STOPS[i - 1]!, b = STOPS[i]!, t = Math.min(1, Math.max(0, (r - a.at) / (b.at - a.at)))
  for (let k = 0; k < 3; k++) out[k] = a.rgb[k]! + (b.rgb[k]! - a.rgb[k]!) * t
}

/** One mesh for every lane. Only two small textures change when a snapshot arrives. */
export function LaneOverlay() {
  const { world, env, live } = useStage()
  const { material, color, flags, shown, goal } = useMemo(() => {
    const n = world.index.list.length, h = Math.max(1, Math.ceil(n / WIDTH))
    const tex = () => {
      const t = new DataTexture(new Uint8Array(WIDTH * h * 4), WIDTH, h, RGBAFormat, UnsignedByteType)
      t.colorSpace = LinearSRGBColorSpace; t.needsUpdate = true; return t
    }
    const color = tex(), flags = tex()
    return { color, flags, material: laneOverlayMaterial(env, color, flags, WIDTH), shown: new Float32Array(n * 4), goal: new Float32Array(n * 4) }
  }, [world, env])
  useEffect(() => () => { material.dispose(); color.dispose(); flags.dispose() }, [material, color, flags])
  const seen = useMemo(() => ({ snap: null as unknown, rgb: [0, 0, 0] }), [])

  useFrame((_, dt) => {
    const { byId, list } = world.index, f = flags.image.data as Uint8Array, c = color.image.data as Uint8Array
    if (live.snapshot && seen.snap !== live.snapshot) {
      seen.snap = live.snapshot
      for (let i = 0; i < list.length; i++) { goal.set(EMPTY, i * 4); goal[i * 4 + 3] = 120; f[i * 4] = f[i * 4 + 1] = 0 }
      for (const s of live.snapshot.laneState) {
        const p = byId.get(s.laneId)
        if (!p) continue
        const r = speedRatio(p.lane, s)
        if (r !== null) { ramp(r, seen.rgb); goal.set(seen.rgb, p.index * 4); goal[p.index * 4 + 3] = 238 }
        f[p.index * 4] = s.closed ? 255 : 0
        f[p.index * 4 + 1] = s.queued > 2 ? 255 : 0
      }
    }
    for (let i = 0; i < list.length; i++) {
      f[i * 4 + 2] = list[i]!.id === live.selectedLaneId ? 255 : 0
      f[i * 4 + 3] = list[i]!.id === live.hoverLaneId ? 255 : 0
    }
    const k = 1 - Math.exp(-dt * 7)
    for (let i = 0; i < shown.length; i++) c[i] = shown[i] = shown[i]! + (goal[i]! - shown[i]!) * k
    color.needsUpdate = flags.needsUpdate = true
  })
  return <mesh geometry={world.roads.overlay} material={material} renderOrder={2} />
}
