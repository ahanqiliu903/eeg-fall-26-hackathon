import { beforeEach, afterEach, it, expect, vi } from 'vitest'
import { SessionRequest } from '@interstate/contracts'
import { useSimulationStore } from '../../apps/web/src/simulation'
import session from '../../packages/contracts/fixtures/session.json'
import scene from '../../packages/contracts/fixtures/scene.json'
import frames from '../../packages/contracts/fixtures/frames.json'

const state = useSimulationStore.getState
const input = SessionRequest.parse(session.request)
const http = vi.fn()
let socket: TestSocket
class TestSocket {
  constructor(readonly url: string) { socket = this }
  onmessage?: (e: { data: string }) => void
  onclose?: () => void
  close() { this.onclose?.() }
  emit(frame: unknown) { this.onmessage?.({ data: JSON.stringify(frame) }) }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', TestSocket)
  vi.stubGlobal('fetch', http)
  http.mockReset().mockResolvedValue(new Response()).mockResolvedValueOnce(Response.json(scene)).mockResolvedValueOnce(Response.json(session.info))
})

afterEach(() => {
  state().disconnect()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('only advances on validated server frames and checks the command ack', async () => {
  await state().start(input)
  expect(socket.url).toMatch(/\/ws\/sessions\/test-only$/)
  socket.emit(frames[0])
  http.mockImplementationOnce(async (_, init) => {
    const cmd = JSON.parse(init.body)
    expect(cmd.scenarioId).toBe(session.info.scenarioId)
    expect(cmd.payload).toEqual({speedTarget:0})
    return Response.json({commandId: cmd.commandId, appliedAtSimSec: 1})
  })
  await state().sendCommand({type:'SET_SPEED',payload:{speedTarget:0}})
  expect(state().snapshot?.speedTarget).toBe(60)
  socket.emit({...frames[1],speedTarget:0})
  expect(state().previous).toEqual(frames[0])
  expect(state().snapshot?.speedTarget).toBe(0)
  http.mockResolvedValueOnce(Response.json(session.ack))
  await expect(state().sendCommand({type:'CLEAR',payload:{}})).rejects.toThrow(/acknowledgement/)
})

it('refuses a mismatched scene version', async () => {
  http.mockReset().mockResolvedValueOnce(Response.json(scene))
    .mockResolvedValueOnce(Response.json({...session.info,sceneVersion:'other'}))
  await state().start(input)
  expect(state().status).toBe('offline')
  expect(state().session).toBeNull()
})

it.each([
  {...frames[1],scenarioId:'other'},
  {...frames[1],simSec:0},
  {...frames[1],vehicles:[{...frames[1].vehicles[0],laneId:'missing'}]},
])('preserves the last good frame on invalid input', async bad => {
  await state().start(input)
  socket.emit(frames[0])
  socket.emit(bad)
  expect(state().snapshot).toEqual(frames[0])
  expect(state().status).toBe('stale')
})

it('reconnects on silence and ignores old sockets after disconnect', async () => {
  await state().start(input)
  const first = socket
  first.emit(frames[0])
  vi.advanceTimersByTime(5000)
  expect(state().status).toBe('stale')
  vi.advanceTimersByTime(500)
  expect(socket).not.toBe(first)
  socket.emit(frames[1])
  expect(state().status).toBe('connected')
  first.emit(frames[0])
  expect(state().snapshot).toEqual(frames[1])
  state().disconnect()
  socket.emit(frames[1])
  expect(state().snapshot).toBeNull()
  expect(vi.getTimerCount()).toBe(0)
  expect(http).toHaveBeenCalledWith(expect.stringMatching(/sessions\/test-only$/),
    expect.objectContaining({method:'DELETE'}))
})
