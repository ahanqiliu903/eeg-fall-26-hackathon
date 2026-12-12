import { z } from 'zod'

// Same transport rules as ../simulation, which keeps its client private.
export const base = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000').replace(/\/+$/, '')

export function pathId(id: string): string {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new Error('Invalid resource id')
  return id
}

export async function request<T>(path: string, schema: z.ZodType<T>, body?: unknown): Promise<T> {
  const res = await fetch(base + path, {
    signal: AbortSignal.timeout(15000), credentials: 'omit',
    ...(body === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }),
  })
  if (!res.ok) throw new Error('HTTP ' + res.status)
  return schema.parse(await res.json())
}
