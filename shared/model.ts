import { z } from 'zod'
import { parseDrawing } from './handwriting.ts'
import { linkedGigafileFile } from './gigafile.ts'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'

export const uid = () => crypto.randomUUID()
export const CHUNK = 2 * 1024 * 1024
export const maxBytes = 2 ** 34
export const hashSchema = z.string().regex(/^[0-9a-f]{64}$/)
export const kinds = {
  project: 'プロジェクト',
  task: 'タスク',
  folder: 'フォルダ',
  file: 'ファイル',
  note: 'メモ',
  connection: '連携先',
} as const
export const shapes = {
  sticky: '付箋',
  text: 'テキスト',
  box: '四角形',
  circle: '円',
  arrow: '矢印',
  image: '画像',
  reference: '参照',
  link: 'リンク',
} as const
export const noteFormats = {
  standard: '標準',
  plain: 'プレーン',
  rich: 'リッチ',
  markdown: 'Markdown',
  board: 'ボード',
  handwriting: '手書き',
} as const
export const services = {
  github: 'GitHub',
  pages: 'Cloudflare Pages',
  worker: 'Cloudflare Workers',
  drive: 'Google Drive',
  figma: 'Figma / FigJam',
} as const
export const idSchema = z.uuid()
export const safeURL = (value: string) => {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && !url.port
  } catch {
    return false
  }
}
export function validService(provider: string, value: string) {
  if (provider === 'github')
    return (
      /^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[\w.-]{1,100}$/.test(value) &&
      !['.', '..'].includes(value.split('/')[1])
    )
  if (provider === 'drive') return /^[a-zA-Z0-9_-]{1,180}$/.test(value)
  if (provider === 'figma' && /^https:\/\/www\.figma\.com\/files\/project\/\d{1,24}$/.test(value))
    return true
  if (provider === 'figma')
    return (
      safeURL(value) &&
      /^https:\/\/(www\.)?figma\.com\/(file|design|board|proto)\/[a-zA-Z0-9_-]+(\/|\?|$)/.test(value)
    )
  return /^[a-z0-9][a-z0-9_-]{0,62}$/.test(value)
}
export const driveFileURL = (target: string) =>
  'https://drive.google.com/open?id=' + encodeURIComponent(target)
export const linkedDriveFile = (i: {
  kind: string
  provider?: string
  target?: string
  hash?: string
}) => i.kind === 'file' && i.provider === 'drive' && !!i.target && !i.hash
const coord = z.number().finite().min(-1000000).max(1000000)
const dimension = z.number().min(48).max(6000)
export const schema = z
  .strictObject({
    id: idSchema,
    kind: z.enum(Object.keys(kinds) as (keyof typeof kinds)[]),
    name: z.string().trim().min(1).max(255),
    body: z.string().max(12000).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
    star: z.boolean().optional(),
    deleted: z.boolean().optional(),
    purged: z.literal(true).optional(),
    archived: z.boolean().optional(),
    project: idSchema.optional(),
    projectIcon: z
      .string()
      .regex(/^[A-Z][A-Za-z0-9]{0,49}$/)
      .optional(),
    projectColor: z
      .string()
      .regex(/^#[0-9a-f]{6}$/i)
      .optional(),
    parent: idSchema.optional(),
    state: z.enum(['未着手', '進行中', '保留', '完了']).optional(),
    priority: z.enum(['高', '中', '低']).optional(),
    due: z.iso.date().optional(),
    assignee: z.string().max(100).optional(),
    assigneeMentions: z
      .array(
        z.strictObject({
          id: idSchema,
          start: z.int().min(0).max(100),
          end: z.int().min(1).max(100),
        }),
      )
      .max(20)
      .optional(),
    bytes: z.int().min(0).max(maxBytes).optional(),
    hash: hashSchema.optional(),
    mime: z.string().max(150).optional(),
    noteFormat: z.enum(Object.keys(noteFormats) as (keyof typeof noteFormats)[]).optional(),
    noteContent: z.string().max(120000).optional(),
    board: idSchema.optional(),
    shape: z.enum(Object.keys(shapes) as (keyof typeof shapes)[]).optional(),
    x: coord.optional(),
    y: coord.optional(),
    w: dimension.optional(),
    h: dimension.optional(),
    ref: idSchema.optional(),
    url: z.string().max(2000).refine(safeURL).optional(),
    provider: z.enum(Object.keys(services) as (keyof typeof services)[]).optional(),
    target: z.string().max(2000).optional(),
  })
  .refine((i) => {
    if (i.purged)
      return (
        i.deleted === true &&
        i.name === '削除済み' &&
        Object.keys(i).every((k) => ['id', 'kind', 'name', 'deleted', 'purged'].includes(k))
      )
    if (
      i.assigneeMentions?.length &&
      (i.kind !== 'task' ||
        !i.project ||
        !i.assignee ||
        i.assigneeMentions.some(
          (r, index) =>
            r.start >= r.end ||
            r.end > i.assignee!.length ||
            i.assignee![r.start] !== '@' ||
            r.start < (i.assigneeMentions![index - 1]?.end ?? 0),
        ))
    )
      return false
    if (i.kind !== 'note' && (i.noteFormat || i.noteContent !== undefined || i.board)) return false
    if (i.kind === 'project' && (i.project || i.parent)) return false
    if (i.parent && !['file', 'folder'].includes(i.kind)) return false
    if (i.kind === 'connection')
      return !!(i.project && i.provider && i.target && validService(i.provider, i.target))
    if (i.kind === 'file')
      return linkedGigafileFile(i)
        ? i.bytes === undefined && !i.mime
        : linkedDriveFile(i)
          ? validService('drive', i.target!) &&
            i.url === driveFileURL(i.target!) &&
            i.bytes === undefined &&
            !i.mime
          : i.bytes !== undefined && !!i.hash
    if (i.kind === 'note' && i.noteFormat)
      return (
        !!i.project &&
        !i.board &&
        !i.shape &&
        (i.noteFormat !== 'board' || !i.noteContent) &&
        (i.noteFormat !== 'handwriting' || !!parseDrawing(i.noteContent || ''))
      )
    if (i.kind === 'note')
      return (
        !!i.project &&
        !!i.shape &&
        [i.x, i.y, i.w, i.h].every((n) => n !== undefined) &&
        (i.shape !== 'link' || !!i.url) &&
        (!['image', 'reference'].includes(i.shape) || !!i.ref)
      )
    return true
  })
export type Item = z.infer<typeof schema>
export type Entry = Item & { version: number; modified: number }
export const editSchema = z.strictObject({ op: idSchema, base: z.int().nonnegative(), data: schema })
export type Edit = z.infer<typeof editSchema>
export type Change = { cursor: number; op: string; item: Entry }
export type Session = {
  generation: string
  workspace: string
  user: string
  role: 'owner' | 'editor' | 'viewer'
  storage: 'local' | 'drive' | 'gas' | 'none'
  connections: string[]
  actions: boolean
}
export const content = ({ version, modified, ...rest }: Entry): Item => rest
export async function digest(blob: Blob) {
  const hash = sha256.create()
  for (let pos = 0; pos < blob.size; pos += CHUNK)
    hash.update(new Uint8Array(await blob.slice(pos, pos + CHUNK).arrayBuffer()))
  return bytesToHex(hash.digest())
}
export function visible(item: Item, byId: Map<string, Item>) {
  const seen = new Set<string>()
  let here: Item | undefined = item
  while (here) {
    if (here.deleted || seen.has(here.id)) return false
    seen.add(here.id)
    const next: string | undefined = here.parent || here.board || here.project
    if (!next) return true
    here = byId.get(next)
  }
  return false
}
