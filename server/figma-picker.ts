import { z } from 'zod'
import { figmaFileKey } from '../shared/figma.ts'
import type { Resource, ResourcePage } from '../shared/resources.ts'
import { serviceCredential } from './integrations.ts'
import { fail, owner, type Context } from './store.ts'

const keySchema = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/)
const ids = (value?: string) =>
  [
    ...new Set(
      (value || '')
        .split(',')
        .map((x) => x.trim())
        .filter((x) => /^\d{1,24}$/.test(x)),
    ),
  ].slice(0, 32)
const PAGE = 50
// Restrict discovery to the already configured sources. Do not enumerate other
// teams or fetch whole documents, and never store private candidate lists.
const MAX_SCANS = 3
const LIMIT = 16 * 1024 * 1024
const safeName = (value: unknown) => (typeof value === 'string' ? value.trim().slice(0, 255) : '')
type Position = { source: number; folder: number; offset: number }
function decode(cursor?: string): Position {
  if (!cursor) return { source: 0, folder: 0, offset: 0 }
  const match = /^f1:(\d{1,2}):(\d{1,5}):(\d{1,6})$/.exec(cursor)
  if (!match) fail(400, '作品一覧を開き直してください。')
  const [source, folder, offset] = match.slice(1).map(Number)
  if (source > 64 || folder > 10000 || offset > 100000 || offset % PAGE)
    fail(400, '作品一覧を開き直してください。')
  return { source, folder, offset }
}
const encode = ({ source, folder, offset }: Position) => ['f1', source, folder, offset].join(':')
function allowedTarget(c: Context, key: string, editorType?: unknown) {
  const allow = c.keys.ALLOWED_TARGETS?.split(',').map((x) => x.trim())
  if (allow) {
    // Respect an explicitly allowed URL alias for this same file identity.
    const target = allow.find((x) => x.startsWith('figma:') && figmaFileKey(x.slice(6)) === key)
    return target?.slice(6)
  }
  const type = editorType === 'figjam' ? 'board' : editorType === 'figma' ? 'design' : 'file'
  return 'https://www.figma.com/' + type + '/' + key
}
async function source(c: Context, signal?: AbortSignal) {
  owner(c)
  const cred = await serviceCredential(c, 'figma')
  if (!cred?.token) fail(409, 'Figmaを設定で接続してください。')
  async function read(path: string, skipMissing = false): Promise<any | undefined> {
    const res = await fetch('https://api.figma.com' + path, {
      redirect: 'manual',
      headers: { Authorization: 'Bearer ' + cred!.token, Accept: 'application/json' },
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
        : AbortSignal.timeout(15000),
    })
    if (res.status === 429) fail(429, 'Figmaの利用上限に達しました。時間をおいて再試行してください。')
    if (skipMissing && [403, 404].includes(res.status)) return undefined
    if ([401, 403].includes(res.status))
      fail(403, 'Figmaの作品を開く権限がありません。接続中のアカウントを確認してください。')
    if (res.status === 404) fail(404, 'Figmaの作品が見つかりません。')
    if (!res.ok) fail(502, 'Figmaの作品を読み込めませんでした。')
    if (Number(res.headers.get('content-length')) > LIMIT) {
      await res.body?.cancel()
      fail(413, 'Figmaの読み込み上限を超えました。')
    }
    if (!res.body) fail(502, 'Figmaの作品を読み込めませんでした。')
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let bytes = 0,
      text = ''
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > LIMIT) {
        await reader.cancel()
        fail(413, 'Figmaの読み込み上限を超えました。')
      }
      text += decoder.decode(value, { stream: true })
    }
    try {
      return JSON.parse(text + decoder.decode())
    } catch {
      fail(502, 'Figmaの作品を読み込めませんでした。')
    }
  }
  return read
}

export async function listFigmaWorks(
  c: Context,
  cursor?: string,
  signal?: AbortSignal,
): Promise<ResourcePage> {
  const read = await source(c, signal)
  const projects = ids(c.keys.FIGMA_PROJECT_IDS)
  const sources = [
    ...projects.map((id) => ({ id, team: false })),
    ...ids(c.keys.FIGMA_TEAM_IDS).map((id) => ({ id, team: true })),
  ]
  let pos = decode(cursor)
  if (pos.source >= sources.length) return { items: [] }
  let denied = false
  // Inspect only a small number of configured folders per page, and stop on
  // the first nonempty page. A cursor contains indexes, never a provider URL.
  for (let scan = 0; scan < MAX_SCANS && pos.source < sources.length; scan++) {
    const current = sources[pos.source]
    let folder = current.id
    let folderName = ''
    let nextFolder = { source: pos.source + 1, folder: 0, offset: 0 }
    if (current.team) {
      const response = await read('/v2/teams/' + current.id + '/folders', true)
      if (!response) {
        denied = true
        pos = nextFolder
        continue
      }
      if (!Array.isArray(response.folders)) fail(502, 'Figmaの作品一覧を読み込めませんでした。')
      const unique = new Map<string, string>()
      for (const row of response.folders) {
        const id = typeof row?.id === 'string' || Number.isSafeInteger(row?.id) ? String(row.id) : ''
        if (/^\d{1,24}$/.test(id) && !projects.includes(id)) unique.set(id, safeName(row.name))
      }
      const folders = [...unique.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(0, 10000)
      if (pos.folder >= folders.length) {
        pos = nextFolder
        continue
      }
      ;[folder, folderName] = folders[pos.folder]
      if (pos.folder + 1 < folders.length)
        nextFolder = { source: pos.source, folder: pos.folder + 1, offset: 0 }
    } else if (pos.folder !== 0) fail(400, '作品一覧を開き直してください。')
    const data = await read('/v2/folders/' + folder + '/files', true)
    if (!data) {
      denied = true
      pos = nextFolder
      continue
    }
    if (!Array.isArray(data.files)) fail(502, 'Figmaの作品一覧を読み込めませんでした。')
    const detail = folderName || safeName(data.name) || undefined
    const found = new Map<string, Resource>()
    for (const file of data.files) {
      const parsed = keySchema.safeParse(file?.key)
      const name = safeName(file?.name)
      if (!parsed.success || !name) continue
      const target = allowedTarget(c, parsed.data, file.editorType)
      if (target) found.set(parsed.data, { name, target, detail })
    }
    const files = [...found.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, row]) => row)
    const items = files.slice(pos.offset, pos.offset + PAGE)
    const next =
      files.length > pos.offset + PAGE && pos.offset + PAGE <= 100000
        ? { ...pos, offset: pos.offset + PAGE }
        : nextFolder
    if (items.length) return { items, next: next.source < sources.length ? encode(next) : undefined }
    pos = next
  }
  if (pos.source < sources.length) return { items: [], next: encode(pos) }
  if (denied) fail(403, 'Figmaの作品一覧を取得できません。作品URLで追加できます。')
  return { items: [] }
}

// Both chosen candidates and manually pasted URLs are resolved by their actual
// file key using the current credential before registration, never by a slug.
export async function selectedFigmaFile(
  c: Context,
  rawKey: string,
  signal?: AbortSignal,
): Promise<Resource> {
  owner(c)
  const key = keySchema.parse(rawKey)
  if (!allowedTarget(c, key)) fail(403, 'このFigma作品は連携対象外です。')
  const read = await source(c, signal)
  const data = await read('/v1/files/' + key + '?depth=1')
  const name = safeName(data?.name)
  if (!name) fail(502, 'Figmaの作品名を取得できませんでした。')
  return { name, target: allowedTarget(c, key, data.editorType)! }
}
