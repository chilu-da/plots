import { enabled as gasEnabled, gasState, gasStorage, completeCacheSQL, markGasEntry } from './gas.ts'
import { listResources, selectedDriveFile } from './resources.ts'
import { Hono, type Context as HonoContext } from 'hono'
import { gigafileMetadata } from './gigafile.ts'
import { bodyLimit } from 'hono/body-limit'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'
import { CHUNK, editSchema, idSchema, hashSchema, maxBytes, type Session } from '../shared/model.ts'
import { blobInfo, changes, commit, fail, owner, purge, sql, writable, type Context } from './store.ts'
import { inspect, execute, inspectDetail } from './services.ts'
import { figmaTree, figmaComponents, figmaImage } from './figma-preview.ts'
import { listFigmaWorks, selectedFigmaFile } from './figma-picker.ts'
import { drivePreview } from './drive-preview.ts'
import { accountRoutes, type AuthContext } from './accounts.ts'
import { connectedDrive, connectionStatus, integrationRoutes } from './integrations.ts'

export function api<E extends object>(
  auth: (req: Request, env: E) => Promise<Context>,
  afterSession?: (c: HonoContext<AuthContext<E>>) => Promise<void>,
) {
  const app = new Hono<AuthContext<E>>()
  app.onError((e, c) => {
    if (e instanceof HTTPException) return c.json({ error: e.message }, e.status)
    if (e instanceof z.ZodError || e instanceof SyntaxError)
      return c.json({ error: '入力内容と形式を確認してください。' }, 400)
    return c.json(
      {
        error:
          'サーバーに接続できないか、利用上限に達しました。未送信の変更は同期画面で確認してください。',
      },
      503,
    )
  })
  app.use('*', async (c, next) => {
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Referrer-Policy', 'no-referrer')
    c.header('Cache-Control', 'private, no-store')
    const documentWorker = [
      '/assets/document/pdf.worker.min.mjs',
      '/assets/document/ocr/worker.min.js',
    ].includes(c.req.path)
    c.header(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'" +
        (documentWorker ? " 'wasm-unsafe-eval'" : '') +
        "; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    )
    const origin = c.req.header('origin')
    if (origin && origin !== new URL(c.req.url).origin) fail(403, '送信元が一致しません。')
    if (!['GET', 'HEAD'].includes(c.req.method) && (!origin || c.req.header('x-projects') !== '1'))
      fail(403, '送信元を確認できません。')
    const session = await auth(c.req.raw, c.env)
    const expected = c.req.header('x-projects-scope')
    if (expected) {
      const replica = await session.db
        .prepare('SELECT generation FROM replica WHERE id=?')
        .bind(1)
        .first<{ generation: string }>()
      if (
        expected !==
        encodeURIComponent(JSON.stringify([replica?.generation, session.workspace, session.actor]))
      )
        fail(412, 'アカウントまたは保存先が変更されました。ページを再読み込みしてください。')
    }
    c.set('session', session)
    await next()
  })
  app.use(
    '*',
    bodyLimit({ maxSize: CHUNK, onError: () => fail(413, '送信サイズが上限を超えています。') }),
  )
  app.get('/api/session', async (c) => {
    const s = c.var.session,
      k = s.keys
    const providers = await connectionStatus(s)
    const gas = providers.find((p) => p.provider === 'drive' && p.mode === 'gas' && p.connected)
    const status = providers.filter((p) => p.connected && p.ready).map((p) => p.provider)
    const connections = status.flatMap((p) => (p === 'cloudflare' ? ['pages', 'worker'] : [p]))
    const replica = await s.db
      .prepare('SELECT generation FROM replica WHERE id=?')
      .bind(1)
      .first<{ generation: string }>()
    if (!replica) fail(503, 'データベースの初期設定が必要です。')
    await afterSession?.(c)
    return c.json({
      generation: replica.generation,
      workspace: s.workspace,
      user: s.actor,
      role: s.role,
      storage: s.local ? 'local' : gas ? 'gas' : status.includes('drive') ? 'drive' : 'none',
      connections,
      actions: k.ALLOW_ACTIONS === 'yes' && s.role === 'owner',
    } satisfies Session)
  })
  app.get('/api/changes', async (c) =>
    c.json(
      await changes(
        c.var.session,
        z.coerce
          .number()
          .int()
          .nonnegative()
          .parse(c.req.query('after') || 0),
      ),
    ),
  )
  app.post('/api/files/gigafile', async (c) => {
    writable(c.var.session)
    const { url } = z.strictObject({ url: z.string().max(2000) }).parse(await c.req.json())
    return c.json(await gigafileMetadata(url))
  })
  app.post('/api/changes', async (c) => {
    const s = c.var.session
    const change = await commit(s, editSchema.parse(await c.req.json()))
    if (change.item.kind === 'file' && change.item.hash && !change.item.deleted)
      await markGasEntry(s, change.item.id, change.item.hash!)
    return c.json(change)
  })
  app.post('/api/trash/purge', async (c) => {
    const items = z
      .array(z.strictObject({ id: idSchema, version: z.int().positive() }))
      .min(1)
      .max(5000)
      .parse(await c.req.json())
    return c.json(await purge(c.var.session, items))
  })
  app.get('/api/files/:id/versions', async (c) => {
    const id = idSchema.parse(c.req.param('id'))
    const before = z.coerce
      .number()
      .int()
      .positive()
      .parse(c.req.query('before') || Number.MAX_SAFE_INTEGER)
    const { results } = await sql(
      c.var.session,
      `SELECT data,version,modified FROM changes WHERE workspace=? AND entity=? AND version<? AND json_extract(data,'$.kind')='file' ORDER BY version DESC LIMIT 30`,
      id,
      before,
    ).all<{ data: string; version: number; modified: number }>()
    return c.json(
      results.map((r) => ({ ...JSON.parse(r.data), version: r.version, modified: r.modified })),
    )
  })
  app.get('/api/audit', async (c) => {
    const s = c.var.session
    owner(s)
    return c.json(
      (
        await sql(
          s,
          `SELECT action,outcome,target,stamp FROM actions WHERE workspace=? UNION ALL SELECT CASE WHEN json_extract(data,'$.deleted')=1 THEN 'ゴミ箱に移動' WHEN version=1 THEN '作成' ELSE '変更' END,'確定',entity,modified FROM changes WHERE workspace=? ORDER BY stamp DESC LIMIT 100`,
          s.workspace,
        ).all()
      ).results,
    )
  })
  app.get('/api/blobs/:hash', async (c) => {
    const s = c.var.session,
      info = await blobInfo(s, hashSchema.parse(c.req.param('hash')))
    // A previously stored OAuth blob may have the same content as a GAS import.
    // Keep its old location intact, but prefer the verified cache for the bridge owner.
    const cached =
      info &&
      s.primaryOwner &&
      !s.personal &&
      !s.local &&
      s.workspace === s.keys.WORKSPACE &&
      (await sql(
        s,
        'SELECT 1 FROM gas_cache WHERE workspace=? AND hash=? AND ' + completeCacheSQL,
        c.req.param('hash'),
      ).first())
    if (cached) s.storage = gasStorage(s)
    else if (info?.location.startsWith('gas:')) {
      if (!s.primaryOwner || s.personal || s.local || s.workspace !== s.keys.WORKSPACE)
        fail(404, 'ファイルを取得できません。')
      s.storage = gasStorage(s)
    } else s.storage ??= await connectedDrive(s)
    if (!info || !s.storage) fail(404, 'ファイルを取得できません。')
    const pos =
      s.storage.chunkSize && c.req.query('pos') !== undefined
        ? z.coerce.number().int().min(0).max(maxBytes).parse(c.req.query('pos'))
        : undefined
    const file = await s.storage.read(cached ? 'gas:' + c.req.param('hash') : info.location, pos)
    const next = file.headers.get('X-Plot-Chunk-Next')
    if (!file.ok || !file.body) fail(502, '保存先からファイルを取得できません。')
    return new Response(file.body, {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(next !== null && pos !== undefined ? Number(next) - pos : info.bytes),
        ...(next !== null ? { 'X-Plot-Chunk-Next': next } : {}),
        'Content-Disposition': 'attachment',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    })
  })
  app.put('/api/blobs/:hash', async (c) => {
    const s = c.var.session
    writable(s)
    s.storage ??= await connectedDrive(s)
    if (!s.storage) {
      const state = await gasState(s)
      if (state && !state.paused) s.storage = gasStorage(s)
    }
    if (!s.storage) fail(503, 'Google Drive が未接続です。ファイルはこの端末で送信を待っています。')
    const hash = hashSchema.parse(c.req.param('hash'))
    const { size, pos } = z
      .object({
        size: z.coerce.number().int().min(0).max(maxBytes),
        pos: z.coerce.number().int().min(-1).max(maxBytes),
      })
      .parse(c.req.query())
    const stored = await blobInfo(s, hash)
    if (stored) {
      if (stored.bytes !== size) fail(409, 'ファイルのサイズが一致しません。')
      return c.json({ next: size, done: true })
    }
    if (pos === -1)
      return c.json({
        next: await s.storage.offset(hash, size),
        done: false,
        chunkSize: s.storage.chunkSize ?? CHUNK,
      })
    const chunk = new Uint8Array(await c.req.arrayBuffer())
    if (
      pos > size ||
      chunk.length !== Math.min(s.storage.chunkSize ?? CHUNK, size - pos) ||
      (!chunk.length && size)
    )
      fail(400, '転送サイズが一致しません。')
    const { next, location } = await s.storage.write(hash, size, pos, chunk)
    if (location && next === size)
      await sql(
        s,
        'INSERT OR IGNORE INTO blobs(workspace,hash,bytes,location) VALUES (?,?,?,?)',
        hash,
        size,
        location,
      ).run()
    return c.json({ next, done: !!location && next === size })
  })
  app.post('/api/gas-preference', async (c) => {
    const s = c.var.session
    if (!gasEnabled(s)) fail(403, '所有者のみ操作できます。')
    const { paused } = z.object({ paused: z.boolean() }).parse(await c.req.json())
    const row = await s.db
      .prepare('UPDATE gas_state SET paused=? WHERE workspace=? AND key_id=?')
      .bind(+paused, s.workspace, s.keys.PLOT_GAS_KEY_HASH!)
      .run()
    if (!row.meta.changes) fail(409, '初回接続が必要です。')
    return c.json({ ok: true })
  })
  app.get('/api/drive-picker/config', async (c) => {
    const s = c.var.session
    owner(s)
    const k = s.keys
    return c.json(
      !s.local && k.DRIVE_PICKER_API_KEY && k.DRIVE_PROJECT_NUMBER && k.DRIVE_CLIENT_ID
        ? {
            apiKey: k.DRIVE_PICKER_API_KEY,
            project: k.DRIVE_PROJECT_NUMBER,
            clientId: k.DRIVE_CLIENT_ID,
          }
        : null,
    )
  })
  app.get('/api/drive-picker/file/:id', async (c) =>
    c.json(await selectedDriveFile(c.var.session, c.req.param('id'))),
  )
  app.get('/api/figma-picker/file/:key', async (c) =>
    c.json(await selectedFigmaFile(c.var.session, c.req.param('key'), c.req.raw.signal)),
  )
  app.get('/api/resources/:provider', async (c) =>
    c.req.param('provider') === 'figma' && c.req.query('view') === 'works'
      ? c.json(await listFigmaWorks(c.var.session, c.req.query('cursor'), c.req.raw.signal))
      : c.json(
          await listResources(
            c.var.session,
            c.req.param('provider'),
            c.req.query('cursor'),
            c.req.query('folder'),
          ),
        ),
  )
  app.get('/api/services/:id/figma-tree', async (c) =>
    c.json(await figmaTree(c.var.session, c.req.param('id'), c.req.query('file'))),
  )
  app.get('/api/services/:id/figma-components', async (c) =>
    c.json(
      await figmaComponents(c.var.session, c.req.param('id'), c.req.query('file'), c.req.raw.signal),
    ),
  )
  app.get('/api/services/:id/drive-preview', async (c) => drivePreview(c.var.session, c.req.param('id')))
  app.get('/api/files/:id/drive-preview', async (c) =>
    drivePreview(c.var.session, c.req.param('id'), true),
  )
  app.get('/api/services/:id/figma-image', async (c) =>
    figmaImage(c.var.session, c.req.param('id'), c.req.query('file'), c.req.query('node')),
  )
  app.get('/api/services/:id/detail', async (c) =>
    c.json(
      await inspectDetail(c.var.session, c.req.param('id'), c.req.query('kind'), c.req.query('ref')),
    ),
  )
  app.post('/api/services/:id', async (c) => {
    const raw = await c.req.text()
    const body = z
      .object({ kind: z.enum(['PR', 'Issue', 'ブランチ', 'コミット']).optional() })
      .parse(raw ? JSON.parse(raw) : {})
    return c.json(await inspect(c.var.session, c.req.param('id'), body.kind))
  })
  app.post('/api/services/:id/execute', async (c) =>
    c.json(await execute(c.var.session, c.req.param('id'), await c.req.json())),
  )
  accountRoutes(app)
  integrationRoutes(app)
  return app
}
