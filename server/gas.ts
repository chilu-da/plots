import { _SHA256 } from '@noble/hashes/sha2.js'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'
import { content, hashSchema, idSchema } from '../shared/model.ts'
import { commit, fail, get, sql, type Context, type Database, type Storage } from './store.ts'

export const GAS_CHUNK = 512 * 1024
export const GAS_LIMIT = 256 * 1024 * 1024
const quota = GAS_LIMIT
type State = { folder: string; paused: number; success: number; checked: number }
type Env = { DB: Database; WORKSPACE?: string; SITE_ORIGIN?: string; PLOT_GAS_KEY_HASH?: string }
const driveId = z.string().regex(/^[a-zA-Z0-9_-]{10,180}$/)
export const enabled = (s: Context) =>
  !!s.primaryOwner &&
  !s.personal &&
  !s.local &&
  s.role === 'owner' &&
  s.keys.WORKSPACE === s.workspace &&
  hashSchema.safeParse(s.keys.PLOT_GAS_KEY_HASH).success
export async function gasState(s: Context) {
  if (!enabled(s)) return null
  return sql(
    s,
    'SELECT folder,paused,success,checked FROM gas_state WHERE workspace=? AND key_id=?',
    s.keys.PLOT_GAS_KEY_HASH!,
  ).first<State>()
}
// A shared-workspace editor can reference an existing content hash. Do not infer consent
// to export a particular file from a matching hash alone: mark the owner's actual edit.
export async function markGasEntry(s: Context, entity: string, hash: string) {
  if (!enabled(s)) return
  const state = await gasState(s)
  if (!state || state.paused) return
  await sql(
    s,
    `INSERT OR IGNORE INTO gas_entries(workspace,entity) SELECT ?,? WHERE EXISTS(
 SELECT 1 FROM blobs WHERE workspace=? AND hash=? AND location=?)`,
    entity,
    s.workspace,
    hash,
    'gas:' + hash,
  ).run()
}
const visibleSQL = `NOT EXISTS (
 WITH RECURSIVE ancestors(id, depth) AS (
 SELECT COALESCE(i.parent,i.project),0 UNION ALL
 SELECT COALESCE(p.parent,p.project),a.depth+1 FROM ancestors a JOIN items p ON p.entity=a.id AND p.workspace=i.workspace WHERE a.depth<18
 )
 SELECT 1 FROM ancestors a JOIN items p ON p.entity=a.id AND p.workspace=i.workspace WHERE json_extract(p.data,'$.deleted')=1)`
export async function eligible(s: Context, id: string) {
  return !!(await sql(
    s,
    `SELECT 1 FROM gas_entries g JOIN items i ON i.workspace=g.workspace AND i.entity=g.entity
 WHERE g.workspace=? AND g.entity=? AND COALESCE(json_extract(i.data,'$.deleted'),0)=0 AND ` +
      visibleSQL,
    id,
  ).first())
}
const encode = (v: Uint8Array) => {
  if ('toBase64' in v) return (v as Uint8Array & { toBase64(): string }).toBase64()
  let out = ''
  for (let i = 0; i < v.length; i += 8192) out += String.fromCharCode(...v.subarray(i, i + 8192))
  return btoa(out)
}
const decode = (v: string): Uint8Array<ArrayBuffer> => {
  const ctor = Uint8Array as typeof Uint8Array & { fromBase64?: (s: string) => Uint8Array<ArrayBuffer> }
  return ctor.fromBase64 ? ctor.fromBase64(v) : Uint8Array.from(atob(v), (x) => x.charCodeAt(0))
}
const hex = (v: ArrayBuffer) =>
  Array.from(new Uint8Array(v), (x) => x.toString(16).padStart(2, '0')).join('')
export const checksum = async (v: Uint8Array<ArrayBuffer>) =>
  hex(await crypto.subtle.digest('SHA-256', v))
async function putCache(s: Context, hash: string, v: Uint8Array<ArrayBuffer>) {
  if (v.length > GAS_CHUNK) fail(413, '分割転送が必要です。')
  if ((await checksum(v)) !== hash) fail(422, 'ファイルの内容が一致しません。')
  const payload = encode(v)
  const row = await sql(
    s,
    `INSERT OR IGNORE INTO gas_cache(workspace,hash,bytes,payload)
 SELECT ?,?,?,? WHERE (SELECT COALESCE(SUM(bytes),0) FROM gas_cache WHERE workspace=?) + ? <= ?`,
    hash,
    v.length,
    payload,
    s.workspace,
    v.length,
    quota,
  ).run()
  if (
    !row.meta.changes &&
    !(await sql(s, 'SELECT 1 FROM gas_cache WHERE workspace=? AND hash=?', hash).first())
  )
    fail(507, '同期用の保存容量（256 MiB）に達しました。')
}
// The existing table limits each row to 512 KiB raw. Manifest rows use zero
// ownership bytes; chunk keys cannot collide with a content hash.
type Manifest = { size: number; next: number; words: number[]; stamp: number }
type Cache = { bytes: number; payload: string }
export class ResumableSHA extends _SHA256 {
  restore(m: Pick<Manifest, 'next' | 'words'>) {
    this.S.set(m.words)
    this.length = m.next
  }
  snapshot() {
    return Array.from(this.get())
  }
}
const cache = (s: Context, hash: string) =>
  sql(s, 'SELECT bytes,payload FROM gas_cache WHERE workspace=? AND hash=?', hash).first<Cache>()
const manifest = (r: Cache | null): Manifest | null =>
  r?.payload.startsWith('{') ? JSON.parse(r.payload) : null
export const completeCacheSQL =
  "(CASE WHEN substr(payload,1,1)='{' THEN json_extract(payload,'$.next')=json_extract(payload,'$.size') ELSE 1 END)"
const validateSize = (size: number) => {
  if (!Number.isSafeInteger(size) || size < 0 || size > GAS_LIMIT)
    fail(413, 'Apps Script で同期できるファイルは256 MiBまでです。')
}
async function gasOffset(s: Context, hash: string, size: number) {
  validateSize(size)
  const row = await cache(s, hash),
    m = manifest(row)
  if (row && (m ? m.size : row.bytes) !== size) fail(409, 'ファイルのサイズが一致しません。')
  return m?.next ?? (row ? size : 0)
}
async function gasWrite(s: Context, hash: string, size: number, pos: number, chunk: Uint8Array) {
  validateSize(size)
  if (pos < 0 || pos % GAS_CHUNK !== 0 || pos > size || chunk.length !== Math.min(GAS_CHUNK, size - pos))
    fail(400, '転送サイズが一致しません。')
  if (size <= GAS_CHUNK) {
    await putCache(s, hash, new Uint8Array(chunk))
    return { next: size, location: 'gas:' + hash }
  }
  let row = await cache(s, hash),
    m = manifest(row)
  if (row && (!m || m.size !== size)) fail(409, 'ファイルのサイズが一致しません。')
  if (!m) {
    const initial: Manifest = { size, next: 0, words: new ResumableSHA().snapshot(), stamp: Date.now() }
    await sql(
      s,
      'INSERT OR IGNORE INTO gas_cache(workspace,hash,bytes,payload) VALUES(?,?,0,?)',
      hash,
      JSON.stringify(initial),
    ).run()
    row = await cache(s, hash)
    m = manifest(row)
  }
  if (!row || !m || m.size !== size) fail(409, '転送情報が一致しません。')
  if (m.next !== pos) return { next: m.next, location: m.next === size ? 'gas:' + hash : undefined }
  const sha = new ResumableSHA()
  sha.restore(m)
  sha.update(chunk)
  const next = pos + chunk.length
  if (next === size && hex(sha.digest().buffer) !== hash) {
    // Discard only this exact incomplete session; don't touch a concurrent commit.
    await sql(
      s,
      'DELETE FROM gas_cache WHERE workspace=? AND (hash=? OR hash LIKE ?) AND EXISTS(SELECT 1 FROM gas_cache WHERE workspace=? AND hash=? AND payload=?)',
      hash,
      hash + ':%',
      s.workspace,
      hash,
      row.payload,
    ).run()
    fail(422, 'ファイルの内容が一致しません。先頭から再試行してください。')
  }
  const updated = JSON.stringify({
    size,
    next,
    words: next === size ? [] : sha.snapshot(),
    stamp: Date.now(),
  })
  // A single SQLite statement commits both rows or neither. The source predicate
  // prevents stale requests from overwriting a different hash state.
  const result = await sql(
    s,
    `INSERT INTO gas_cache(workspace,hash,bytes,payload)
    SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM gas_cache WHERE workspace=? AND hash=? AND payload=?)
    AND (SELECT COALESCE(SUM(bytes),0) FROM gas_cache WHERE workspace=?) + ? <= ?
    UNION ALL SELECT ?,?,0,? WHERE EXISTS(SELECT 1 FROM gas_cache WHERE workspace=? AND hash=? AND payload=?)
    AND (SELECT COALESCE(SUM(bytes),0) FROM gas_cache WHERE workspace=?) + ? <= ?
    ON CONFLICT(workspace,hash) DO UPDATE SET bytes=excluded.bytes,payload=excluded.payload`,
    hash + ':' + pos,
    chunk.length,
    encode(chunk),
    s.workspace,
    hash,
    row.payload,
    s.workspace,
    chunk.length,
    quota,
    s.workspace,
    hash,
    updated,
    s.workspace,
    hash,
    row.payload,
    s.workspace,
    chunk.length,
    quota,
  ).run()
  if (!result.meta.changes) {
    const current = await gasOffset(s, hash, size)
    if (current === pos) fail(507, '同期用の保存容量（256 MiB）に達しました。')
    return { next: current, location: current === size ? 'gas:' + hash : undefined }
  }
  return { next, location: next === size ? 'gas:' + hash : undefined }
}
async function cacheChunk(s: Context, hash: string, pos: number) {
  const row = await cache(s, hash),
    m = manifest(row)
  if (!row || (m && m.next !== m.size)) fail(404, '同期対象ではありません。')
  const size = m?.size ?? row.bytes
  if (pos < 0 || pos % GAS_CHUNK !== 0 || (pos >= size && pos !== 0))
    fail(400, '転送位置が一致しません。')
  const part = m ? await cache(s, hash + ':' + pos) : row
  if (!part) fail(502, 'ファイルの分割データがありません。')
  return { payload: part.payload, next: pos + part.bytes, size }
}
export const gasStorage = (s: Context): Storage => ({
  chunkSize: GAS_CHUNK,
  offset: (hash, size) => gasOffset(s, hash, size),
  write: (hash, size, pos, chunk) => gasWrite(s, hash, size, pos, chunk),
  async read(location, pos) {
    const hash = hashSchema.parse(location.slice(4))
    const row = await cache(s, hash),
      m = manifest(row)
    if (!row || (m && m.next !== m.size)) return new Response(null, { status: 404 })
    if (pos !== undefined) {
      const part = await cacheChunk(s, hash, pos)
      return new Response(decode(part.payload), { headers: { 'X-Plot-Chunk-Next': String(part.next) } })
    }
    if (!m) return new Response(decode(row.payload))
    let offset = 0
    return new Response(
      new ReadableStream<Uint8Array>({
        async pull(controller) {
          if (offset === m.size) {
            controller.close()
            return
          }
          try {
            const part = await cache(s, hash + ':' + offset)
            if (!part) throw new Error('Missing chunk')
            controller.enqueue(decode(part.payload))
            offset += part.bytes
          } catch (e) {
            controller.error(e)
          }
        },
      }),
    )
  },
})
export const gasApi = new Hono<{ Bindings: Env; Variables: { scope: Context } }>()
gasApi.onError((e, c) =>
  e instanceof HTTPException
    ? c.json({ error: e.message }, e.status)
    : c.json(
        { error: '同期できませんでした。' },
        e instanceof z.ZodError || e instanceof SyntaxError ? 400 : 503,
      ),
)
gasApi.use('*', bodyLimit({ maxSize: 720000, onError: () => fail(413, 'ファイルが大きすぎます。') }))
gasApi.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store')
  c.header('X-Content-Type-Options', 'nosniff')
  const env = c.env
  if (
    !env.WORKSPACE ||
    !env.SITE_ORIGIN ||
    new URL(c.req.url).origin !== env.SITE_ORIGIN ||
    !hashSchema.safeParse(env.PLOT_GAS_KEY_HASH).success
  )
    fail(404, '未設定です。')
  const bearer = /^Bearer ([\w-]{43})$/.exec(c.req.header('Authorization') || '')
  if (!bearer || (await checksum(new TextEncoder().encode(bearer[1]))) !== env.PLOT_GAS_KEY_HASH)
    fail(401, '認証が必要です。')
  if (
    c.req.header('origin') ||
    c.req.method !== 'POST' ||
    !c.req.header('content-type')?.startsWith('application/json')
  )
    fail(400, 'リクエストを確認してください。')
  c.set('scope', {
    workspace: env.WORKSPACE,
    db: env.DB,
    actor: 'gas:drive',
    role: 'owner',
    primaryOwner: true,
    keys: env,
  })
  await next()
})
const payload = z
  .string()
  .max(699052)
  .regex(/^[A-Za-z0-9+/]*={0,2}$/)
const job = z.object({ entity: idSchema, hash: hashSchema, driveId, folder: driveId })
gasApi.post('/:operation', async (c) => {
  const op = c.req.param('operation'),
    s = c.var.scope,
    b = await c.req.json()
  const folder = driveId.parse(b.folder)
  if (op === 'hello') {
    await sql(
      s,
      `INSERT INTO gas_state(workspace,folder,key_id,checked) VALUES(?,?,?,?)
    ON CONFLICT(workspace) DO UPDATE SET key_id=excluded.key_id,checked=excluded.checked
    WHERE gas_state.folder=excluded.folder AND gas_state.paused=0`,
      folder,
      s.keys.PLOT_GAS_KEY_HASH!,
      Date.now(),
    ).run()
  }
  const state = await gasState(s)
  if (!state || state.paused || state.folder !== folder) fail(403, '同期は停止しています。')
  if (op === 'hello') return c.json({ ok: true })
  if (op === 'finish') {
    if (b.scheduled !== true) return c.json({ ok: true })
    await s.db
      .prepare('UPDATE gas_state SET success=? WHERE workspace=? AND folder=? AND paused=0')
      .bind(Date.now(), s.workspace, folder)
      .run()
    return c.json({ ok: true })
  }
  if (op === 'pull') {
    const after = b.after ? idSchema.parse(b.after) : ''
    const rows = await sql(
      s,
      `SELECT i.entity,i.data FROM items i JOIN gas_entries e ON e.workspace=i.workspace AND e.entity=i.entity JOIN gas_cache g ON g.workspace=i.workspace AND g.hash=json_extract(i.data,'$.hash')
    WHERE i.workspace=? AND i.entity>? AND i.kind='file' AND COALESCE(json_extract(i.data,'$.deleted'),0)=0
    AND ${visibleSQL} AND NOT EXISTS(SELECT 1 FROM gas_heads l WHERE l.workspace=i.workspace AND l.entity=i.entity AND l.hash=g.hash)
    ORDER BY i.entity LIMIT 8`,
      after,
    ).all<{ entity: string; data: string }>()
    return c.json({
      items: rows.results.map((x) => {
        const i = JSON.parse(x.data)
        return { entity: x.entity, hash: i.hash, name: i.name, bytes: i.bytes }
      }),
    })
  }
  if (op === 'bytes' || op === 'ack') {
    const entity = idSchema.parse(b.entity),
      hash = hashSchema.parse(b.hash),
      entry = await get(s, entity)
    if (
      !entry ||
      entry.deleted ||
      entry.kind !== 'file' ||
      entry.hash !== hash ||
      !(await eligible(s, entity))
    )
      fail(409, 'ファイルが変更されました。')
    const row = await sql(s, 'SELECT payload FROM gas_cache WHERE workspace=? AND hash=?', hash).first<{
      payload: string
    }>()
    if (!row) fail(404, '同期対象ではありません。')
    if (op === 'bytes') {
      if (b.pos === undefined && manifest({ bytes: 0, payload: row.payload }))
        fail(409, 'Apps Script を更新してください。')
      if (b.pos === undefined) return c.json({ payload: row.payload })
      return c.json(await cacheChunk(s, hash, z.number().int().min(0).max(GAS_LIMIT).parse(b.pos)))
    }
    const link = job.parse(b)
    await sql(
      s,
      `INSERT OR IGNORE INTO gas_heads(workspace,drive_id,entity,hash)
      SELECT ?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM gas_heads WHERE workspace=? AND entity=? AND hash=?)`,
      link.driveId,
      entity,
      hash,
      s.workspace,
      entity,
      hash,
    ).run()
    const found = await sql(
      s,
      'SELECT entity,hash FROM gas_heads WHERE workspace=? AND drive_id=?',
      link.driveId,
    ).first<{ entity: string; hash: string }>()
    if (found?.entity !== entity || found?.hash !== hash) fail(409, '別のファイルが登録されています。')
    await sql(
      s,
      'INSERT OR IGNORE INTO gas_links(workspace,entity,hash,drive_id,name,stamp) VALUES(?,?,?,?,?,?)',
      entity,
      hash,
      link.driveId,
      entry.name,
      Date.now(),
    ).run()
    return c.json({ ok: true })
  }
  if (op === 'inbound' || op === 'inbound-offset' || op === 'inbound-chunk') {
    const { driveId: id, entity, hash: base } = job.parse(b),
      newHash = hashSchema.parse(b.newHash)
    const latest = await sql(
      s,
      'SELECT entity,hash FROM gas_heads WHERE workspace=? AND drive_id=?',
      id,
    ).first<{ entity: string; hash: string }>()
    if (!latest || latest.entity !== entity || !(await eligible(s, entity)))
      fail(404, '同期対象ではありません。')
    if (latest.hash === newHash) return c.json({ ok: true, done: true, next: b.size })
    if (latest.hash !== base) fail(409, '同期元の版が一致しません。')
    const e = await get(s, entity)
    if (!e || e.kind !== 'file' || e.deleted || (e.hash !== base && e.hash !== newHash))
      fail(409, '双方で変更されています。別の版は上書きしません。')
    let size: number
    if (op === 'inbound-offset') {
      size = z.number().int().min(0).max(GAS_LIMIT).parse(b.size)
      return c.json({ next: await gasOffset(s, newHash, size), done: false })
    }
    let v: Uint8Array<ArrayBuffer>
    try {
      v = decode(payload.parse(b.payload))
    } catch {
      fail(400, 'ファイルの形式が正しくありません。')
    }
    if (op === 'inbound-chunk') {
      size = z.number().int().min(0).max(GAS_LIMIT).parse(b.size)
      const pos = z.number().int().min(0).max(GAS_LIMIT).parse(b.pos)
      const result = await gasWrite(s, newHash, size, pos, v)
      if (!result.location) return c.json({ next: result.next, done: false })
    } else {
      size = v.length
      await putCache(s, newHash, v)
    }
    if (e.hash !== newHash) {
      await sql(
        s,
        'INSERT OR IGNORE INTO blobs(workspace,hash,bytes,location) VALUES(?,?,?,?)',
        newHash,
        size,
        'gas:' + newHash,
      ).run()
      await commit(s, {
        op: crypto.randomUUID(),
        base: e.version,
        data: { ...content(e), hash: newHash, bytes: size },
      })
    }
    await sql(
      s,
      'INSERT OR IGNORE INTO gas_links(workspace,entity,hash,drive_id,name,stamp) VALUES(?,?,?,?,?,?)',
      entity,
      newHash,
      id,
      e.name,
      Date.now(),
    ).run()
    const changed = await s.db
      .prepare('UPDATE gas_heads SET hash=? WHERE workspace=? AND drive_id=? AND entity=? AND hash=?')
      .bind(newHash, s.workspace, id, entity, base)
      .run()
    if (!changed.meta.changes) fail(409, '別の同期が反映されています。')
    return c.json({ ok: true, done: true, next: size })
  }
  if (op === 'mapped') {
    const after = b.after ? driveId.parse(b.after) : ''
    const rows = await sql(
      s,
      `SELECT l.drive_id AS driveId,l.entity,l.hash FROM gas_heads l JOIN items i ON i.workspace=l.workspace AND i.entity=l.entity
      WHERE l.workspace=? AND l.drive_id>? AND COALESCE(json_extract(i.data,'$.deleted'),0)=0 AND ${visibleSQL} ORDER BY l.drive_id LIMIT 8`,
      after,
    ).all()
    return c.json({ items: rows.results })
  }
  fail(404, '操作が見つかりません。')
})
