import { z } from 'zod'

export const id = z.string().min(1).max(128)
export const uint = z.int().nonnegative()
export const seed = uint.max(2147483647)
export const nonnegative = z.number().nonnegative()
export const positive = z.number().positive()
export const instant = z.iso.datetime({ offset: true })
export const vehicleClass = z.enum(['passenger', 'truck', 'bus'])
export const ids = z.array(id).min(1).max(256)
export const point = z.tuple([z.number(), z.number(), z.number()])
export const quality = z.enum(['observed', 'estimated', 'synthetic'])
export const speed = uint.max(120)
