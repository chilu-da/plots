import { z } from 'zod'

// A bounded, inert vector document, stored in the existing noteContent string.
export const canvasWidth = 1000
export const canvasHeight = 1250
export const handwritingLimit = 120000
export const maxStrokes = 500
export const maxPoints = 1500
const x = z.number().finite().min(0).max(canvasWidth)
const y = z.number().finite().min(0).max(canvasHeight)
const point = z.tuple([x, y])
const width = z.number().int().min(2).max(18)
const color = z.enum(['ink', 'blue', 'red', 'green'])
const base = { id: z.uuid(), color }
const strokeBase = { ...base, width }
const ink = z.strictObject({
  ...strokeBase,
  type: z.literal('pen'),
  points: z.array(point).min(1).max(maxPoints),
})
const shape = (type: 'rectangle' | 'ellipse' | 'line') =>
  z.strictObject({ ...strokeBase, type: z.literal(type), a: point, b: point })
const text = z.strictObject({
  ...base,
  type: z.literal('text'),
  at: point,
  value: z.string().trim().min(1).max(1000),
  size: z.number().int().min(20).max(96),
})
const element = z.discriminatedUnion('type', [
  ink,
  shape('rectangle'),
  shape('ellipse'),
  shape('line'),
  text,
])
export type DrawingElement = z.infer<typeof element>
export type DrawingPoint = [number, number]
export const drawingDocument = z
  .strictObject({ version: z.literal(1), items: z.array(element).max(maxStrokes) })
  .refine((d) => new Set(d.items.map((i) => i.id)).size === d.items.length)
export type DrawingDocument = z.infer<typeof drawingDocument>
export function parseDrawing(value: string): DrawingDocument | null {
  if (!value) return { version: 1, items: [] }
  if (value.length > handwritingLimit) return null
  try {
    const result = drawingDocument.safeParse(JSON.parse(value))
    return result.success ? result.data : null
  } catch {
    return null
  }
}
export function drawingText(i: Extract<DrawingElement, { type: 'text' }>) {
  const n = Math.max(1, Math.floor((canvasWidth - i.at[0] - 6) / i.size))
  return i.value.split('\n').flatMap((line) => {
    const chars = Array.from(line),
      rows: string[] = []
    for (let at = 0; at < chars.length; at += n) rows.push(chars.slice(at, at + n).join(''))
    return rows.length ? rows : ['']
  })
}
