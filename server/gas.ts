import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'
import { content, hashSchema, idSchema } from '../shared/model.ts'
import { commit, fail, get, sql, type Context, type Database, type Storage } from './store.ts'

export const GAS_LIMIT = 512 * 1024
const quota = 32 * 1024 * 1024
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
  let out = ''
  for (let i = 0; i < v.length; i += 8192) out += String.fromCharCode(...v.subarray(i, i + 8192))
  return btoa(out)
}
const decode = (v: string) => Uint8Array.from(atob(v), (x) => x.charCodeAt(0))
const hex = (v: ArrayBuffer) =>
  Array.from(new Uint8Array(v), (x) => x.toString(16).padStart(2, '0')).join('')
export const checksum = async (v: Uint8Array<ArrayBuffer>) =>
  hex(await crypto.subtle.digest('SHA-256', v))
async function putCache(s: Context, hash: string, v: Uint8Array<ArrayBuffer>) {
  if (v.length > GAS_LIMIT) fail(413, 'Apps Script で同期できるファイルは512 KiBまでです。')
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
    fail(507, '同期用の保存容量（32 MiB）に達しました。')
}
export const gasStorage = (s: Context): Storage => ({
  async offset(_hash, size) {
    if (size > GAS_LIMIT) fail(413, 'Apps Script で同期できるファイルは512 KiBまでです。')
    return 0
  },
  async write(hash, size, pos, chunk) {
    if (pos !== 0 || chunk.length !== size) fail(400, 'ファイルを先頭から送信してください。')
    await putCache(s, hash, new Uint8Array(chunk))
    return { next: size, location: 'gas:' + hash }
  },
  async read(location) {
    const hash = hashSchema.parse(location.slice(4))
    const row = await sql(s, 'SELECT payload FROM gas_cache WHERE workspace=? AND hash=?', hash).first<{
      payload: string
    }>()
    return row ? new Response(decode(row.payload)) : new Response(null, { status: 404 })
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
    if (op === 'bytes') return c.json({ payload: row.payload })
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
  if (op === 'inbound') {
    const { driveId: id, entity, hash: base } = job.parse(b),
      newHash = hashSchema.parse(b.newHash)
    const latest = await sql(
      s,
      'SELECT entity,hash FROM gas_heads WHERE workspace=? AND drive_id=?',
      id,
    ).first<{ entity: string; hash: string }>()
    if (!latest || latest.entity !== entity || !(await eligible(s, entity)))
      fail(404, '同期対象ではありません。')
    if (latest.hash === newHash) return c.json({ ok: true })
    if (latest.hash !== base) fail(409, '同期元の版が一致しません。')
    const e = await get(s, entity)
    if (!e || e.kind !== 'file' || e.deleted || (e.hash !== base && e.hash !== newHash))
      fail(409, '双方で変更されています。別の版は上書きしません。')
    let v: Uint8Array<ArrayBuffer>
    try {
      v = decode(payload.parse(b.payload))
    } catch {
      fail(400, 'ファイルの形式が正しくありません。')
    }
    await putCache(s, newHash, v)
    if (e.hash !== newHash) {
      await sql(
        s,
        'INSERT OR IGNORE INTO blobs(workspace,hash,bytes,location) VALUES(?,?,?,?)',
        newHash,
        v.length,
        'gas:' + newHash,
      ).run()
      await commit(s, {
        op: crypto.randomUUID(),
        base: e.version,
        data: { ...content(e), hash: newHash, bytes: v.length },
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
    return c.json({ ok: true })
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
