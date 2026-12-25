import { z } from 'zod'
import { idSchema, type Item } from './model.ts'
export const roleSchema = z.enum(['viewer', 'editor'])
export const annotationSchema = z
  .object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    w: z.number().positive().max(1),
    h: z.number().positive().max(1),
  })
  .refine((a) => a.x + a.w <= 1.001 && a.y + a.h <= 1.001)
export const commentSchema = z
  .object({
    body: z.string().trim().max(4000),
    mentions: z.array(idSchema).max(30).default([]),
    target: idSchema.optional(),
    from: z.number().int().min(1).max(120001).optional(),
    to: z.number().int().min(1).max(120001).optional(),
    reply: idSchema.optional(),
    quoteImage: idSchema.optional(),
    annotation: annotationSchema.optional(),
  })
  .refine((x) => (!x.from && !x.to) || (!!x.target && !!x.from && !!x.to && x.to >= x.from))
  .refine((x) => !x.annotation || !!x.quoteImage)
export type CommentInput = z.infer<typeof commentSchema>
export type Attachment = { name: string; mime: string; bytes: number; hash: string }
export type ProjectMessage = CommentInput & {
  cursor: number
  order?: number
  edited?: number
  deleted?: boolean
  mine?: boolean
  id: string
  name: string
  created: number
  attachment?: Attachment
  iconVersion?: string
  targetVersion?: number
}
export type Member = { id: string; name: string; role: 'viewer' | 'editor'; iconVersion?: string }
export type ProjectLink = { id: string; role: Member['role']; invite: number; created: number }

// Logical lines, not viewport wrapping: use the same definition for client and server.
export function noteLines(i: Item) {
  if (i.noteFormat === 'handwriting') return [] // Canvas marks do not have stable logical text lines.
  const raw = i.noteContent || i.body || ''
  if (i.noteFormat === 'plain' || i.noteFormat === 'markdown') return raw.split('\n')
  return raw
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<\/(p|h[1-6]|li|blockquote|pre|div)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\n$/, '')
    .split('\n')
}
