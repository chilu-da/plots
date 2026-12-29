import { linkedGigafileFile } from '../shared/gigafile.ts'
import Dexie, { type Table } from 'dexie'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  CHUNK,
  content,
  digest,
  folderPathValid,
  folderScopeOf,
  folderSubtreeFits,
  schema,
  uid,
  type Change,
  type Edit,
  type Entry,
  type Item,
  type Session,
} from '../shared/model.ts'

export function scope() {
  return encodeURIComponent(JSON.stringify([session.generation, session.workspace, session.user]))
}
export class Problem extends Error {
  status = 0
}
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch('/api/' + path, {
    ...init,
    headers: {
      'X-Projects': '1',
      ...(session && !sharedData ? { 'X-Projects-Scope': scope() } : {}),
      ...init.headers,
    },
    redirect: 'error',
  })
  if (!res.ok) {
    const info = await res.json().catch(() => ({}))
    const e = new Problem(info.error || '接続できません。認証と利用上限を確認してください。')
    e.status = res.status
    throw e
  }
  return res.json()
}
export const post = <T>(path: string, data: unknown) =>
  api<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
export const message = (e: unknown) =>
  e instanceof Problem
    ? e.message
    : e instanceof Error && e.name.includes('Quota')
      ? '端末の空き容量が足りません。'
      : '保存先と通信できません。'
type Pending = Edit & {
  seq?: number
  time: number
  conflict?: boolean
  error?: string
  progress?: number
}
class Cache extends Dexie {
  records!: Table<Entry, string>
  pending!: Table<Pending, number>
  files!: Table<{ hash: string; bytes: number; mime: string }, string>
  parts!: Table<{ hash: string; index: number; bytes: ArrayBuffer }, [string, number]>
  meta!: Table<{ key: string; value: number }, string>
  constructor(name: string) {
    super(name)
    this.version(1).stores({
      records: 'id',
      pending: '++seq,&op,data.id',
      files: 'hash',
      meta: 'key',
      parts: '[hash+index],hash',
    })
  }
}
export let db: Cache
export let session: Session
let sharedData: { access: string; refresh: () => Promise<void> } | undefined
export const isShared = () => !!sharedData
export const canUpload = () => editable()
export const editable = () => session.role !== 'viewer'
export const isOwner = () => session.role === 'owner' && !isShared()
export function setSharedData(
  access: string,
  role: Session['role'],
  signedIn: boolean,
  project: string,
  refresh: () => Promise<void>,
) {
  sharedData = { access, refresh }
  session = {
    generation: 'shared',
    workspace: project,
    user: '',
    role: signedIn ? role : 'viewer',
    storage: 'none',
    connections: [],
    actions: false,
  }
}
export async function start() {
  session = await api<Session>('session', { cache: 'no-store', credentials: 'same-origin' })
  db = new Cache('projects:' + scope())
  await db.open()
  await sync()
  window.addEventListener('online', () => void sync(true))
  window.addEventListener('offline', () => report('オフライン'))
  window.addEventListener('focus', () => void sync())
  setInterval(() => {
    if (!document.hidden) void sync()
  }, 60000)
}
function project(p: Pending): Entry {
  return { ...p.data, version: p.base + 1, modified: p.time }
}
export function useData() {
  return useLiveQuery(() =>
    db.transaction('r', db.records, db.pending, db.meta, async () => {
      const records = await db.records.toArray(),
        pending = await db.pending.toArray()
      const server = new Map(records.map((i) => [i.id, i]))
      const map = new Map(server)
      for (const p of pending) map.set(p.data.id, project(p))
      return {
        all: [...map.values()].filter((i) => !i.purged).sort((a, b) => b.modified - a.modified),
        map,
        server,
        pending,
        last: (await db.meta.get('last'))?.value,
      }
    }),
  )
}
export type Data = NonNullable<ReturnType<typeof useData>>
export const syncState = { busy: false, error: '', counter: 0 }
const listeners = new EventTarget()
export function watch(f: () => void) {
  listeners.addEventListener('change', f)
  return () => listeners.removeEventListener('change', f)
}
function report(error: string) {
  syncState.error = error
  syncState.counter++
  listeners.dispatchEvent(new Event('change'))
}
export function problem(text: string): never {
  throw new Problem(text)
}
export type Draft = Item & Partial<Pick<Entry, 'version' | 'modified'>>
export async function save(...drafts: Draft[]) {
  return store(drafts)
}
export async function store(drafts: Draft[], files: { hash: string; blob: Blob }[] = []) {
  if (!editable()) problem('閲覧権限では変更できません。')
  if (sharedData) {
    if (files.length) problem('共有先ではファイル本体をアップロードできません。')
    const { access, refresh } = sharedData
    const results: Entry[] = []
    try {
      for (const draft of drafts) {
        const { version = 0, modified, ...input } = draft
        const data = schema.parse(input)
        const result = await post<Change>('collab/' + access + '/edit', {
          op: uid(),
          base: version,
          data,
        })
        results.push(result.item)
      }
      return results
    } finally {
      await refresh()
    }
  }
  // Store bounded ArrayBuffers. WebKit may reject Blob and File in IndexedDB.
  for (const { hash, blob } of files) {
    if (await db.files.get(hash)) continue
    for (let index = 0; index < blob.size; index += CHUNK) {
      const bytes = await blob.slice(index, index + CHUNK).arrayBuffer()
      await db.parts.put({ hash, index, bytes })
    }
  }
  const result = await db.transaction('rw', db.pending, db.records, db.files, async () => {
    const result: Entry[] = []
    let byId: Map<string, Item> | undefined
    for (const d of drafts) {
      const { version = 0, modified, ...input } = d
      const parsed = schema.safeParse(input)
      if (!parsed.success) problem('名前、URL、タグの長さと形式を確認してください。')
      const data = parsed.data
      const last = await db.pending.where('data.id').equals(data.id).last()
      const remote = await db.records.get(data.id)
      if (remote?.purged) problem('この項目は完全削除されています。')
      const current = last ? last.base + 1 : (remote?.version ?? 0)
      if (current !== version)
        problem('この項目は変更されています。入力内容を控え、開き直してください。')
      const old = last?.data ?? remote
      if (old?.kind === 'folder' && folderScopeOf(old) !== folderScopeOf(data))
        problem('フォルダの種類は変更できません。')
      // Check local and queued ancestors before showing an optimistic move.
      // The server independently checks authoritative state for every commit.
      if (data.parent) {
        if (!byId) {
          const records = await db.records.toArray(),
            queued = await db.pending.toArray()
          byId = new Map(records.map((i) => [i.id, i]))
          for (const q of queued) byId.set(q.data.id, q.data)
        }
        const keepDeletedParent = !!(
          data.deleted &&
          old &&
          old.parent === data.parent &&
          old.project === data.project
        )
        if (!folderPathValid(data, byId, keepDeletedParent))
          problem('移動先のフォルダを確認してください。')
        if (old?.kind === 'folder' && old.parent !== data.parent && !folderSubtreeFits(data, byId))
          problem('フォルダの階層を確認してください。')
      }
      const p: Pending = { data, time: Date.now(), base: version, op: uid() }
      if (data.hash && files.some((f) => f.hash === data.hash)) p.progress = 0
      await db.pending.add(p)
      byId?.set(data.id, data)
      result.push(project(p))
    }
    await db.files.bulkPut(files.map(({ hash, blob }) => ({ hash, bytes: blob.size, mime: blob.type })))
    return result
  })
  void sync()
  return result
}
export async function assigneeMembers(project: string) {
  return api<{ id: string; name: string }[]>(
    'collab/' + (sharedData?.access ?? 'project/' + project) + '/assignees',
  )
}
export async function addGigafile(url: string, project?: string, parent?: string) {
  const metadata = await post<{ url: string; name: string }>(
    sharedData ? 'collab/' + sharedData.access + '/gigafile' : 'files/gigafile',
    { url },
  )
  return save({ id: uid(), kind: 'file', project, parent, ...metadata })
}
export async function addFile(
  file: File,
  project?: string,
  parent?: string,
  replace?: Entry,
  onProgress?: (sent: number, total: number) => void,
) {
  const hash = await digest(file)
  const data: Draft = {
    ...replace,
    kind: 'file',
    id: replace?.id ?? uid(),
    project,
    parent,
    name: file.name,
    bytes: file.size,
    hash,
    mime: file.type,
  }
  if (sharedData) {
    const { access, refresh } = sharedData
    if (!editable()) problem('閲覧権限では変更できません。')
    const { version = 0, modified, ...input } = data
    const edit = { op: uid(), base: version, data: schema.parse(input) }
    const path = 'collab/' + access + '/uploads'
    const { chunkSize } = await post<{ chunkSize: number }>(path, edit)
    let pos = 0
    onProgress?.(0, file.size)
    do {
      const result: { next: number; done: boolean; change?: Change } = await api(
        path + '/' + edit.op + '?pos=' + pos,
        { method: 'PUT', body: file.slice(pos, pos + chunkSize) },
      )
      if (result.next !== Math.min(file.size, pos + chunkSize)) problem('転送位置が一致しません。')
      pos = result.next
      onProgress?.(pos, file.size)
      if (result.done && result.change) {
        await refresh()
        return result.change.item
      }
      if (pos === file.size) problem('転送を完了できませんでした。')
    } while (pos < file.size)
    problem('転送を完了できませんでした。')
  }
  return (await store([data], [{ hash, blob: file }]))[0]
}
export async function readFile(i: Entry, stream = false) {
  if (linkedGigafileFile(i)) problem('ギガファイル便からダウンロードしてください。')
  if (!i.hash) problem('Google Driveから元のファイルを開いてください。')
  if (sharedData) {
    const res = await fetch('/api/collab/' + sharedData.access + '/file/' + i.id, {
      cache: 'no-store',
      redirect: 'error',
    })
    if (!res.ok) problem('ファイルを取得できません。')
    const raw = await res.blob()
    if (raw.size !== i.bytes || (await digest(raw)) !== i.hash) problem('ファイルの内容が一致しません。')
    return new Blob([raw], { type: i.mime || 'application/octet-stream' })
  }
  const cached = await db.files.get(i.hash!)
  if (cached) {
    const chunks = await db.parts.where('hash').equals(i.hash!).sortBy('index')
    const blob = new Blob(
      chunks.map((c) => c.bytes),
      { type: cached.mime },
    )
    if (blob.size === i.bytes) return blob
  }
  const parts: Blob[] = []
  let pos = 0
  do {
    const res = await fetch('/api/blobs/' + i.hash + (stream ? '' : '?pos=' + pos), {
      redirect: 'error',
      headers: { 'X-Projects-Scope': scope() },
    })
    if (!res.ok) problem('ファイルを取得できません。')
    const part = await res.blob()
    parts.push(part)
    const next = res.headers.get('X-Plot-Chunk-Next')
    if (next === null) break
    const n = Number(next)
    if (n !== pos + part.size || n > i.bytes! || (n === pos && i.bytes !== 0))
      problem('転送位置が一致しません。')
    pos = n
  } while (pos < i.bytes!)
  const blob = new Blob(parts)
  if (blob.size !== i.bytes || (await digest(blob)) !== i.hash) problem('ファイルの内容が一致しません。')
  return blob
}
export function download(blob: Blob, name: string) {
  const el = document.createElement('a')
  el.href = URL.createObjectURL(blob)
  el.download = name
  el.click()
  setTimeout(() => URL.revokeObjectURL(el.href), 60000)
}
async function upload(p: Pending) {
  const { hash, bytes } = p.data
  if (!hash || bytes === undefined) return
  const stored = await db.files.get(hash)
  if (!stored) return
  const send = (pos: number, body?: Blob) =>
    api<{ next: number; done: boolean; chunkSize?: number }>(
      'blobs/' + hash + '?size=' + bytes + '&pos=' + pos,
      {
        method: 'PUT',
        body,
      },
    )
  await db.pending.update(p.seq!, { progress: 0 })
  let status = await send(-1)
  await db.pending.update(p.seq!, { progress: status.next })
  const chunkSize = status.chunkSize ?? CHUNK
  while (!status.done) {
    const pos =
      status.next === bytes && bytes
        ? chunkSize === CHUNK
          ? 0
          : Math.floor((bytes - 1) / chunkSize) * chunkSize
        : status.next
    const index = Math.floor(pos / CHUNK) * CHUNK
    const chunk = await db.parts.get([hash, index])
    if (bytes && !chunk) problem('端末にファイル本体がありません。')
    const parts = chunk ? [chunk.bytes] : []
    if (index !== pos && index + CHUNK < bytes) {
      const extra = await db.parts.get([hash, index + CHUNK])
      if (extra) parts.push(extra.bytes)
    }
    status = await send(pos, new Blob(parts).slice(pos - index, pos - index + chunkSize))
    if (!status.done && status.next <= pos) problem('転送が止まりました。再試行してください。')
    await db.pending.update(p.seq!, { progress: status.next })
  }
}
async function apply(changes: Change[], advance: boolean) {
  await db.transaction('rw', db.records, db.pending, db.files, db.parts, db.meta, async () => {
    for (const { item, op } of changes) {
      if (((await db.records.get(item.id))?.version ?? 0) < item.version) await db.records.put(item)
      if (item.purged) {
        const pending = await db.pending.where('data.id').equals(item.id).toArray()
        await db.pending.bulkDelete(pending.map((p) => p.seq!))
        continue
      }
      const local = await db.pending.where({ op }).first()
      if (local) {
        await db.pending.delete(local.seq!)
        if (item.hash) {
          await db.files.delete(item.hash)
          await db.parts.where('hash').equals(item.hash).delete()
        }
      }
    }
    if (advance && changes.length)
      await db.meta.put({
        key: 'cursor',
        value: Math.max((await db.meta.get('cursor'))?.value || 0, changes.at(-1)!.cursor),
      })
  })
}
export async function purgeTrash(items: Entry[]) {
  if (!isOwner()) problem('所有者のみ完全削除できます。')
  await sync(true)
  if (syncState.busy)
    await new Promise<void>((resolve) => {
      const unwatch = watch(() => {
        if (!syncState.busy) {
          unwatch()
          resolve()
        }
      })
    })
  const result = await post<Change[]>(
    'trash/purge',
    items.map(({ id, version }) => ({ id, version })),
  )
  await apply(result, false)
  await sync()
}
async function pull() {
  let batch: Change[]
  do {
    batch = await api<Change[]>('changes?after=' + ((await db.meta.get('cursor'))?.value ?? 0))
    await apply(batch, true)
  } while (batch.length === 50)
}
export async function resolveConflict(item: Entry, method: 'copy' | 'server' | 'mine') {
  await db.transaction('rw', db.pending, db.records, async () => {
    const queue = await db.pending.where('data.id').equals(item.id).toArray()
    const remote = await db.records.get(item.id)
    if (!queue.some((p) => p.conflict) || !remote || queue.at(-1)?.base !== item.version - 1)
      problem('競合の状態が変わりました。')
    await db.pending.bulkDelete(queue.map((x) => x.seq!))
    if (method !== 'server') {
      const data = content(item)
      if (method === 'copy') {
        data.id = uid()
        data.name = data.name.slice(0, 247) + '（端末のコピー）'
        data.deleted = false
      }
      await db.pending.add({
        data,
        base: method === 'copy' ? 0 : remote.version,
        op: uid(),
        time: Date.now(),
      })
    }
  })
  void sync()
}
async function cycle(retry: boolean) {
  if (!navigator.onLine) {
    report('オフライン')
    return
  }
  try {
    await pull()
    if (editable() && (await db.pending.count())) {
      const blocked = new Set<string>()
      for (const p of await db.pending.toArray()) {
        const id = p.data.id
        if (
          blocked.has(id) ||
          p.conflict ||
          (p.error && !retry) ||
          [p.data.project, p.data.parent, p.data.ref, p.data.board].some((k) => k && blocked.has(k))
        ) {
          blocked.add(id)
          continue
        }
        try {
          if (p.error) await db.pending.update(p.seq!, { error: undefined })
          if (p.data.kind === 'file') await upload(p)
          const change = await post<Change>('changes', { op: p.op, base: p.base, data: p.data })
          await apply([change], false)
        } catch (e) {
          const conflict = e instanceof Problem && e.status === 409
          await db.pending.update(p.seq!, { error: message(e), conflict })
          blocked.add(id)
          if (e instanceof Problem && [401, 412, 429, 507].includes(e.status)) break
        }
      }
      await pull()
    }
    await db.meta.put({ key: 'last', value: Date.now() })
    report('')
  } catch (e) {
    report(message(e))
  }
}
let again = false,
  force = false
export async function sync(retry = false) {
  force ||= retry
  if (syncState.busy) {
    again = true
    return
  }
  syncState.busy = true
  report(syncState.error)
  try {
    do {
      again = false
      const attempt = force
      force = false
      if (navigator.locks) await navigator.locks.request(db.name, () => cycle(attempt))
      else await cycle(attempt)
    } while (again)
  } finally {
    syncState.busy = false
    report(syncState.error)
  }
}
