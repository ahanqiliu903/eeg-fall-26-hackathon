import { useEffect, useState } from 'react'
import { MousePointer2, MousePointerClick, TriangleAlert } from 'lucide-react'
import { useBuildStore } from '../build'
import { rampError } from '../build/store'
import { laneLinkView } from '../build/laneLinks'
import { useSimulationStore } from '../simulation'

/** The canvas owns picking; this cue explains the current pick beside the pointer. */
export function BuildCursorHint() {
  const [pointer, setPointer] = useState<{ x: number; y: number; width: number; height: number } | null>(null)
  const { active, scene, draft, accepted, testedDraft, start, hover, tool, shape, ownLane, connectionAction } = useBuildStore()
  const displayed = useSimulationStore(s => s.scene)
  useEffect(() => {
    if (!active || tool === 'select') return
    const move = (event: PointerEvent) => {
      const target = event.target
      const viewport = target instanceof HTMLCanvasElement ? target.closest('.viewport') : null
      if (!viewport || event.pointerType === 'touch') { setPointer(null); return }
      const rect = viewport.getBoundingClientRect()
      setPointer({ x: event.clientX - rect.left, y: event.clientY - rect.top, width: rect.width, height: rect.height })
    }
    window.addEventListener('pointermove', move)
    return () => window.removeEventListener('pointermove', move)
  }, [active, tool])
  if (!active || tool === 'select') return null

  const links = tool === 'connection' ? laneLinkView(scene, displayed, accepted, testedDraft, draft) : null
  const inspecting = links?.incomingChoice(start, hover)
  const error = start && hover && (tool === 'ramp'
    ? rampError(start, hover, ownLane, shape)
    : !inspecting && links?.connectionError(start, hover, connectionAction))
  const ready = !!start && !!hover && !error && !inspecting
  const message = inspecting ? 'Click this lane to see where it leads.' : error ? error
    : ready ? tool === 'ramp'
      ? 'Draft ramp: click to attach here. Only its endpoints connect; testing checks crossings.'
      : `Click to ${connectionAction} this lane link.`
    : start ? tool === 'ramp' ? 'Point to the destination lane. Esc cancels.' : 'Point to the outgoing lane. Esc cancels.'
    : hover && tool === 'ramp' ? 'Click this lane to start the ramp.'
    : tool === 'ramp' ? 'Point to a lane to start.' : 'Point to an incoming lane.'
  const Icon = error ? TriangleAlert : ready ? MousePointerClick : MousePointer2

  return <div className="build-cursor-layer">
    {pointer && <p className="build-cursor-cue" data-state={error ? 'invalid' : ready ? 'ready' : 'step'}
      style={{ left: pointer.x + 252 > pointer.width ? Math.max(8, pointer.x - 246) : pointer.x + 18,
        top: pointer.y + 100 > pointer.height ? Math.max(8, pointer.y - 92) : pointer.y + 18 }}>
      <Icon aria-hidden="true" />{message}
    </p>}
  </div>
}
