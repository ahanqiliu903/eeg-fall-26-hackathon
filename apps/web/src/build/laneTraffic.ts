import { useEffect, useState } from 'react'
import { z } from 'zod'
import { useSimulationStore } from '../simulation'
import { pathId, request } from '../ui/net'

const id = z.string().min(1).max(128)
const vehicles = z.number().int().nonnegative().max(5000)
const LaneTraffic = z.strictObject({
  laneId: id,
  simSec: z.number().int().nonnegative(),
  simTimeISO: z.iso.datetime({ offset: true }),
  vehicles,
  nextLanes: z.array(z.strictObject({ laneId: id, vehicles })).max(5000),
  destinations: z.array(z.strictObject({ portalId: id, vehicles })).max(512),
})
interface Reading { key: string; traffic: z.infer<typeof LaneTraffic> | null }

/** Keep readings scoped to the lane and running bundle the player is inspecting. */
export function useLaneTraffic(laneId?: string) {
  const session = useSimulationStore(s => s.session?.scenarioId)
  const status = useSimulationStore(s => s.status)
  const pausedAt = useSimulationStore(s => s.snapshot?.speedTarget === 0 ? s.snapshot.simSec : undefined)
  const [reading, setReading] = useState<Reading>()
  const key = session && laneId ? `${session}/${laneId}` : undefined

  useEffect(() => {
    if (!key || !session || !laneId || status !== 'connected') return
    let current = true, busy = false
    const read = async () => {
      if (busy) return
      busy = true
      try {
        const path = `/api/sessions/${pathId(session)}/lane-traffic?laneId=${encodeURIComponent(laneId)}`
        const traffic = await request(path, LaneTraffic)
        if (current) setReading({ key, traffic: traffic.laneId === laneId ? traffic : null })
      } catch {
        if (current) setReading({ key, traffic: null })
      } finally {
        busy = false
      }
    }
    void read()
    const timer = pausedAt === undefined ? setInterval(() => void read(), 1000) : undefined
    return () => { current = false; clearInterval(timer) }
  }, [key, session, laneId, pausedAt, status])

  if (reading?.key !== key || !reading) return status === 'connected' ? undefined : null
  return reading.traffic
}
