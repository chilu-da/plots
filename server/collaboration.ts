import { Hono } from 'hono'
import { linkedGigafileFile } from '../shared/gigafile.ts'
import { gigafileMetadata } from './gigafile.ts'
import { HTTPException } from 'hono/http-exception'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { bytesToHex } from '@noble/hashes/utils.js'
import {
  CHUNK,
  digest,
  editSchema,
  folderScopeOf,
  idSchema,
  uid,
  visible,
  type Edit,
  type Entry,
} from '../shared/model.ts'
import {
  noteLines,
  commentSchema,
  roleSchema,
  type Attachment,
  type Member,
  type ProjectMessage,
} from '../shared/collaboration.ts'
import { blobInfo, commit, fail, get, sql, type Context } from './store.ts'
import { connectedDrive } from './integrations.ts'
import { iconBytes, profileIcon } from './profile-icons.ts'
import { gasState, gasStorage, markGasEntry, ResumableSHA } from './gas.ts'

type Link = { id: string; workspace: string; project: string; role: Member['role']; invite: number }
type Access = {
  s: Context
  project: Entry
  actor?: Context
  role: Context['role']
  invite?: Link
  member?: Member
}
const hash = async (value: string) => digest(new Blob([value]))
const key = () => uid() + uid()
const limit = 8 * 1024 * 1024
function unavailable(): never {
  return fail(404, '共有先が見つからないか、共有が終了しました。')
}
const canWrite = (a: Access) => {
  if (!a.actor || a.role === 'viewer') fail(403, '編集権限が必要です。')
}
const canManage = (a: Access) => {
  if (a.role !== 'owner') fail(403, '所有者のみ操作できます。')
}
async function displayName(s: Context) {
  const row = await sql(
    s,
    'SELECT name FROM profile_names WHERE workspace=? AND subject=?',
    s.actor,
  ).first<{ name: string }>()
  return row?.name || (s.email ? s.email.split('@')[0] : 'メンバー')
}
async function entries(a: Access) {
  const { results } = await sql(
    a.s,
    "SELECT data,version,modified FROM items WHERE workspace=? AND (entity=? OR project=?) AND kind!='connection'",
    a.project.id,
    a.project.id,
  ).all<{ data: string; version: number; modified: number }>()
  const items: Entry[] = results.map((r) => ({
    ...JSON.parse(r.data),
    version: r.version,
    modified: r.modified,
  }))
  const map = new Map(items.map((i) => [i.id, i]))
  return items.filter((i) => visible(i, map))
}
async function item(a: Access, id: string) {
  const found = (await entries(a)).find((i) => i.id === id)
  if (!found) unavailable()
  return found
}
function ownerSubject(a: Access) {
  if (a.s.workspace.startsWith('personal-')) return a.s.workspace
  if (a.s.keys.GITHUB_OWNER_ID) return 'github:' + a.s.keys.GITHUB_OWNER_ID
  if (a.actor?.workspace === a.s.workspace && a.actor.role === 'owner') return a.actor.actor
  if (a.s.local) return 'local'
  return ''
}
async function listMembers(a: Access) {
  return (
    await sql(
      a.s,
      'SELECT m.id,COALESCE((SELECT n.name FROM profile_names n WHERE n.subject=m.subject ORDER BY (n.workspace=n.subject) DESC,n.workspace LIMIT 1),m.name) AS name,m.role,p.version AS iconVersion FROM project_members m LEFT JOIN profile_icons p ON p.subject=m.subject WHERE m.workspace=? AND m.project=? ORDER BY m.name,m.id',
      a.project.id,
    ).all<Member>()
  ).results
}
type MessageRow = {
  cursor: number
  id: string
  name: string
  body: string
  created: number
  details: string
  iconVersion?: string
  mine?: number
}
const message = (r: MessageRow): ProjectMessage => {
  const { details, mine, ...rest } = r
  return { ...rest, ...JSON.parse(details), mine: !!mine }
}
async function findMessage(a: Access, id: string) {
  const row = await a.s.db
    .prepare(
      'SELECT m.cursor,m.id,COALESCE((SELECT n.name FROM profile_names n WHERE n.subject=m.actor ORDER BY (n.workspace=n.subject) DESC,n.workspace LIMIT 1),m.name) AS name,m.body,m.created,m.details,p.version AS iconVersion,(m.actor=?) AS mine FROM project_messages m LEFT JOIN profile_icons p ON p.subject=m.actor WHERE m.workspace=? AND m.project=? AND m.id=?',
    )
    .bind(a.actor?.actor || '', a.s.workspace, a.project.id, id)
    .first<MessageRow>()
  if (!row) unavailable()
  return message(row)
}
// A mutation receives a fresh AUTOINCREMENT cursor, delivering it to clients
// that already pulled the old message. Keep the original display order.
async function mutateMessage(a: Access, id: string, expected: number, body?: string) {
  canWrite(a)
  const current = await findMessage(a, id)
  if (!current.mine) fail(403, '自分のメッセージのみ変更できます。')
  if (current.deleted) unavailable()
  if (current.cursor !== expected) fail(409, 'メッセージが変更されています。開き直してください。')
  if (body !== undefined && !body && !current.attachment && !current.quoteImage)
    fail(400, 'メッセージを入力してください。')
  const { cursor, id: _id, name, created, iconVersion, mine, body: previous, ...metadata } = current
  const details =
    body === undefined
      ? { order: current.order ?? cursor, mentions: [], deleted: true }
      : { ...metadata, order: current.order ?? cursor, edited: Date.now() }
  // INSERT ... ON CONFLICT allocates a fresh sequence value even though the
  // stable message ID already exists. The conditional SELECT checks concurrency.
  const result = await a.s.db
    .prepare(
      `
    INSERT INTO project_messages(workspace,id,project,actor,name,body,created,details)
    SELECT workspace,id,project,actor,name,?,created,? FROM project_messages
    WHERE workspace=? AND project=? AND id=? AND actor=? AND cursor=?
    ON CONFLICT(id) DO UPDATE SET cursor=excluded.cursor,body=excluded.body,details=excluded.details
  `,
    )
    .bind(body ?? '', JSON.stringify(details), a.s.workspace, a.project.id, id, a.actor!.actor, expected)
    .run()
  if (!result.meta.changes) fail(409, 'メッセージが変更されています。開き直してください。')
  return findMessage(a, id)
}
async function storage(a: Access, location?: string) {
  if (location?.startsWith('gas:')) return gasStorage(a.s)
  const stored = a.s.storage ?? (await connectedDrive(a.s))
  if (stored) return stored
  if (!location) {
    const state = await gasState({ ...a.s, role: 'owner' })
    if (state && !state.paused) return gasStorage(a.s)
  }
  fail(503, 'ファイル保存先が未接続です。')
}
async function upload(a: Access, file: File): Promise<Attachment> {
  if (file.size > limit) fail(413, '添付ファイルは8 MBまでです。')
  const h = await digest(file)
  if (!(await blobInfo(a.s, h))) {
    const st = await storage(a)
    const chunkSize = st.chunkSize ?? CHUNK
    let pos = await st.offset(h, file.size)
    if (pos === file.size && file.size) pos = Math.floor((pos - 1) / chunkSize) * chunkSize
    let location: string | undefined
    do {
      const result = await st.write(
        h,
        file.size,
        pos,
        new Uint8Array(await file.slice(pos, pos + chunkSize).arrayBuffer()),
      )
      if (result.next <= pos && file.size) fail(503, '転送を再試行してください。')
      pos = result.next
      location = result.location
    } while (pos < file.size)
    if (!location) fail(503, '転送を完了できませんでした。')
    await sql(
      a.s,
      'INSERT OR IGNORE INTO blobs(workspace,hash,bytes,location) VALUES(?,?,?,?)',
      h,
      file.size,
      location,
    ).run()
  }
  return { hash: h, name: file.name.slice(0, 255), bytes: file.size, mime: file.type.slice(0, 150) }
}
// Each upload has its own expiring proof of possession. Knowing the hash of a
// file in another project is not enough to attach or download that file.
type UploadProof = {
  project: string
  actor: string
  edit: Edit
  chunkSize: number
  next: number
  words: number[]
}
const uploadKey = (op: string) => 'shared-upload:' + op
const uploadLifetime = 60 * 60 * 1000
async function validateFileUpload(a: Access, edit: Edit) {
  const d = edit.data
  if (
    d.kind !== 'file' ||
    d.project !== a.project.id ||
    !d.hash ||
    d.bytes === undefined ||
    d.deleted ||
    d.purged ||
    d.provider ||
    d.target ||
    d.url ||
    d.id === a.project.id ||
    d.ref ||
    d.board
  )
    fail(403, '共有範囲外のファイルは追加できません。')
  const old = await get(a.s, d.id)
  if (old) {
    await item(a, old.id)
    if (old.kind !== 'file' || !old.hash || old.version !== edit.base || old.parent !== d.parent)
      fail(409, 'ファイルが変更されています。')
  } else if (edit.base !== 0) fail(409, 'ファイルが変更されています。')
  if (d.parent) {
    const folder = await item(a, d.parent)
    if (folderScopeOf(folder) !== 'file' || folder.project !== a.project.id) unavailable()
  }
}
export function collaboration<E extends object>(
  auth: (req: Request, env: E) => Promise<Context>,
  base: (env: E) => Pick<Context, 'db' | 'keys' | 'storage' | 'local'>,
) {
  const app = new Hono<{ Bindings: E; Variables: { access: Access; actor?: Context } }>()
  app.onError((e, c) =>
    e instanceof HTTPException
      ? c.json({ error: e.message }, e.status)
      : e instanceof z.ZodError || e instanceof SyntaxError
        ? c.json({ error: '入力内容を確認してください。' }, 400)
        : c.json({ error: '共同作業のデータに接続できません。' }, 503),
  )
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    c.header('Referrer-Policy', 'no-referrer')
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Content-Security-Policy', "default-src 'none'; sandbox")
    const origin = c.req.header('origin')
    if (origin && origin !== new URL(c.req.url).origin) fail(403, '送信元が一致しません。')
    if (!['GET', 'HEAD'].includes(c.req.method) && (!origin || c.req.header('x-projects') !== '1'))
      fail(403, '送信元を確認できません。')
    let actor: Context | undefined
    try {
      actor = await auth(c.req.raw, c.env)
    } catch (e) {
      if (!(e instanceof HTTPException) || ![401, 403].includes(e.status)) throw e
    }
    c.set('actor', actor)
    await next()
  })
  app.use(
    '*',
    bodyLimit({ maxSize: limit + 65536, onError: () => fail(413, '送信サイズが上限を超えています。') }),
  )
  app.get('/joined', async (c) => {
    const actor = c.var.actor
    if (!actor) fail(401, 'ログインしてください。')
    const { results } = await actor.db
      .prepare(
        "SELECT m.id,m.role,json_extract(i.data,'$.name') AS name FROM project_members m JOIN items i ON i.workspace=m.workspace AND i.entity=m.project WHERE m.subject=? AND COALESCE(json_extract(i.data,'$.deleted'),0)=0 ORDER BY name",
      )
      .bind(actor.actor)
      .all<Member>()
    return c.json(results)
  })
  app.use('/:mode/:id/*', async (c, next) => {
    const actor = c.var.actor
    const mode = c.req.param('mode'),
      id = c.req.param('id')
    const { db, keys, storage, local } = base(c.env)
    if (
      'SITE_ORIGIN' in keys &&
      typeof keys.SITE_ORIGIN === 'string' &&
      keys.SITE_ORIGIN !== new URL(c.req.url).origin
    )
      fail(403, '利用環境を確認してください。')
    let workspace: string,
      projectId: string,
      role: Context['role'],
      invite: Link | undefined,
      member: Member | undefined
    if (mode === 'project') {
      if (!actor) fail(401, 'ログインしてください。')
      workspace = actor.workspace
      projectId = idSchema.parse(id)
      role = actor.role
    } else if (mode === 'link') {
      if (!/^[0-9a-f-]{72}$/.test(id)) unavailable()
      const link = await db
        .prepare('SELECT id,workspace,project,role,invite FROM project_links WHERE token_hash=?')
        .bind(await hash(id))
        .first<Link>()
      if (!link) unavailable()
      workspace = link.workspace
      projectId = link.project
      role = actor ? link.role : 'viewer'
      if (link.invite) invite = link
    } else if (mode === 'member') {
      if (!actor) fail(401, 'ログインしてください。')
      const m = await db
        .prepare('SELECT id,workspace,project,name,role FROM project_members WHERE id=? AND subject=?')
        .bind(idSchema.parse(id), actor.actor)
        .first<Member & { workspace: string; project: string }>()
      if (!m) unavailable()
      workspace = m.workspace
      projectId = m.project
      role = m.role
      member = m
    } else unavailable()
    const same = actor?.workspace === workspace
    if (same && actor.role === 'owner') role = 'owner'
    // Only storage helpers use primaryOwner; shared edits use a separate restricted context.
    const s: Context = {
      ...(same ? actor : undefined),
      db,
      keys,
      storage: storage ?? (same ? actor?.storage : undefined),
      local: local ?? (same ? actor?.local : undefined),
      workspace,
      actor: actor?.actor ?? 'guest',
      role,
      primaryOwner: workspace === keys.WORKSPACE,
      personal: workspace !== keys.WORKSPACE,
    }
    const project = await get(s, projectId)
    if (!project || project.kind !== 'project' || project.deleted) unavailable()
    c.set('access', { s, project, actor, role, invite, member })
    await next()
  })
  app.get('/:mode/:id/assignees', async (c) => {
    const a = c.var.access
    canWrite(a)
    const ownerName =
      (
        await sql(
          a.s,
          'SELECT name FROM profile_names WHERE workspace=? AND subject=?',
          ownerSubject(a),
        ).first<{ name: string }>()
      )?.name || '所有者'
    return c.json([
      { id: a.project.id, name: ownerName },
      ...(await listMembers(a)).map(({ id, name }) => ({ id, name })),
    ])
  })
  app.get('/:mode/:id/state', async (c) => {
    const a = c.var.access
    return c.json({
      project: a.project,
      role: a.role,
      signedIn: !!a.actor,
      invite: !!a.invite,
      items: await entries(a),
      members: await listMembers(a),
      ownerIconVersion: (await profileIcon(a.s, ownerSubject(a)))?.version,
      ownerName:
        (
          await sql(
            a.s,
            'SELECT name FROM profile_names WHERE workspace=? AND subject=?',
            ownerSubject(a),
          ).first<{ name: string }>()
        )?.name || '所有者',
    })
  })
  app.get('/:mode/:id/icon/:version', async (c) => {
    const a = c.var.access
    const version = idSchema.parse(c.req.param('version'))
    // Only identities in this shared project may be queried; never expose subject IDs.
    const row = await a.s.db
      .prepare(
        'SELECT data FROM profile_icons p WHERE p.version=? AND (p.subject=? OR EXISTS(SELECT 1 FROM project_members m WHERE m.workspace=? AND m.project=? AND m.subject=p.subject) OR EXISTS(SELECT 1 FROM project_messages m WHERE m.workspace=? AND m.project=? AND m.actor=p.subject))',
      )
      .bind(version, ownerSubject(a), a.s.workspace, a.project.id, a.s.workspace, a.project.id)
      .first<{ data: string }>()
    if (!row) unavailable()
    return new Response(iconBytes(row.data), {
      headers: {
        'Content-Type': 'image/png',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      },
    })
  })
  app.get('/:mode/:id/links', async (c) => {
    const a = c.var.access
    canManage(a)
    return c.json(
      (
        await sql(
          a.s,
          'SELECT id,role,invite,created FROM project_links WHERE workspace=? AND project=? ORDER BY created DESC',
          a.project.id,
        ).all()
      ).results,
    )
  })
  app.post('/:mode/:id/links', async (c) => {
    const a = c.var.access
    canManage(a)
    const { role, invite } = z
      .object({ role: roleSchema, invite: z.boolean() })
      .parse(await c.req.json())
    const token = key(),
      id = uid()
    await sql(
      a.s,
      'INSERT INTO project_links(workspace,id,token_hash,project,role,invite,created) VALUES(?,?,?,?,?,?,?)',
      id,
      await hash(token),
      a.project.id,
      role,
      +invite,
      Date.now(),
    ).run()
    return c.json({ token, id })
  })
  app.delete('/:mode/:id/links/:link', async (c) => {
    const a = c.var.access
    canManage(a)
    await sql(
      a.s,
      'DELETE FROM project_links WHERE workspace=? AND project=? AND id=?',
      a.project.id,
      idSchema.parse(c.req.param('link')),
    ).run()
    return c.json({ ok: true })
  })
  app.post('/:mode/:id/join', async (c) => {
    const a = c.var.access
    if (!a.actor || !a.invite) fail(403, '招待リンクとログインが必要です。')
    if (a.role === 'owner') fail(409, 'すでに所有者です。')
    const id = uid()
    await sql(
      a.s,
      'INSERT OR IGNORE INTO project_members(workspace,id,project,subject,name,role) VALUES(?,?,?,?,?,?)',
      id,
      a.project.id,
      a.actor.actor,
      await displayName(a.actor),
      a.invite.role,
    ).run()
    const m = await sql(
      a.s,
      'SELECT id FROM project_members WHERE workspace=? AND project=? AND subject=?',
      a.project.id,
      a.actor.actor,
    ).first<{ id: string }>()
    return c.json(m)
  })
  app.patch('/:mode/:id/members/:member', async (c) => {
    const a = c.var.access
    canManage(a)
    const { role } = z.object({ role: roleSchema }).parse(await c.req.json())
    await a.s.db
      .prepare('UPDATE project_members SET role=? WHERE workspace=? AND project=? AND id=?')
      .bind(role, a.s.workspace, a.project.id, idSchema.parse(c.req.param('member')))
      .run()
    return c.json({ ok: true })
  })
  app.delete('/:mode/:id/members/:member', async (c) => {
    const a = c.var.access
    canManage(a)
    await sql(
      a.s,
      'DELETE FROM project_members WHERE workspace=? AND project=? AND id=?',
      a.project.id,
      idSchema.parse(c.req.param('member')),
    ).run()
    return c.json({ ok: true })
  })
  app.post('/:mode/:id/uploads', async (c) => {
    const a = c.var.access
    canWrite(a)
    const edit = editSchema.parse(await c.req.json())
    await validateFileUpload(a, edit)
    const { hash, bytes } = edit.data
    const stored = await blobInfo(a.s, hash!)
    if (stored && stored.bytes !== bytes) fail(409, 'ファイルのサイズが一致しません。')
    const st = await storage(a)
    if (!stored) await st.offset(hash!, bytes!)
    const proof: UploadProof = {
      project: a.project.id,
      actor: a.actor!.actor,
      edit,
      chunkSize: st.chunkSize ?? CHUNK,
      next: 0,
      words: new ResumableSHA().snapshot(),
    }
    await sql(
      a.s,
      "DELETE FROM remote_cache WHERE workspace=? AND target LIKE 'shared-upload:%' AND expires<=?",
      Date.now(),
    ).run()
    const result = await sql(
      a.s,
      'INSERT OR IGNORE INTO remote_cache(workspace,target,expires,data) VALUES(?,?,?,?)',
      uploadKey(edit.op),
      Date.now() + uploadLifetime,
      JSON.stringify(proof),
    ).run()
    if (!result.meta.changes) fail(409, '転送をやり直してください。')
    return c.json({ chunkSize: proof.chunkSize })
  })
  app.put('/:mode/:id/uploads/:op', async (c) => {
    const a = c.var.access
    canWrite(a)
    const op = idSchema.parse(c.req.param('op'))
    const row = await sql(
      a.s,
      'SELECT data FROM remote_cache WHERE workspace=? AND target=? AND expires>?',
      uploadKey(op),
      Date.now(),
    ).first<{ data: string }>()
    if (!row) fail(404, '転送期限が切れました。再試行してください。')
    const proof: UploadProof = JSON.parse(row.data)
    if (proof.actor !== a.actor!.actor || proof.project !== a.project.id) unavailable()
    const { edit, chunkSize } = proof
    const { hash, bytes } = edit.data
    const size = bytes!
    const pos = z.coerce.number().int().nonnegative().parse(c.req.query('pos'))
    const chunk = new Uint8Array(await c.req.arrayBuffer())
    if (pos !== proof.next || pos > size || chunk.length !== Math.min(chunkSize, size - pos))
      fail(400, '転送位置またはサイズが一致しません。')
    const next = pos + chunk.length
    const sha = new ResumableSHA()
    sha.restore(proof)
    sha.update(chunk)
    if (next === size && bytesToHex(sha.digest()) !== hash) fail(422, 'ファイルの内容が一致しません。')
    const stored = await blobInfo(a.s, hash!)
    if (stored && stored.bytes !== size) fail(409, 'ファイルのサイズが一致しません。')
    if (!stored) {
      const st = await storage(a)
      if ((st.chunkSize ?? CHUNK) !== chunkSize)
        fail(409, '保存先が変更されました。再試行してください。')
      const offset = await st.offset(hash!, size)
      if (offset < pos) fail(409, '転送をやり直してください。')
      if (offset < next || (next === size && !(await blobInfo(a.s, hash!)))) {
        const start = offset >= next ? pos : offset
        const result = await st.write(hash!, size, start, chunk.subarray(start - pos))
        if (result.next < next || (next === size && !result.location))
          fail(503, '転送を再試行してください。')
        if (result.location && result.next === size)
          await sql(
            a.s,
            'INSERT OR IGNORE INTO blobs(workspace,hash,bytes,location) VALUES(?,?,?,?)',
            hash!,
            size,
            result.location,
          ).run()
      }
    }
    if (next === size) {
      await validateFileUpload(a, edit)
      const target = { ...a.s, primaryOwner: a.s.workspace === a.s.keys.WORKSPACE }
      const change = await commit(target, edit)
      await markGasEntry({ ...target, role: 'owner' }, edit.data.id, hash!)
      await sql(
        a.s,
        'DELETE FROM remote_cache WHERE workspace=? AND target=? AND data=?',
        uploadKey(op),
        row.data,
      ).run()
      return c.json({ next, done: true, change })
    }
    proof.next = next
    proof.words = sha.snapshot()
    const updated = await a.s.db
      .prepare('UPDATE remote_cache SET data=?,expires=? WHERE workspace=? AND target=? AND data=?')
      .bind(JSON.stringify(proof), Date.now() + uploadLifetime, a.s.workspace, uploadKey(op), row.data)
      .run()
    if (!updated.meta.changes) fail(409, '転送が競合しました。再試行してください。')
    return c.json({ next, done: false })
  })
  app.post('/:mode/:id/gigafile', async (c) => {
    canWrite(c.var.access)
    const { url } = z.strictObject({ url: z.string().max(2000) }).parse(await c.req.json())
    return c.json(await gigafileMetadata(url))
  })
  app.post('/:mode/:id/edit', async (c) => {
    const a = c.var.access
    canWrite(a)
    const edit = editSchema.parse(await c.req.json()),
      d = edit.data
    const old = await get(a.s, d.id)
    if (old) await item(a, old.id)
    if (
      d.kind === 'connection' ||
      (d.kind === 'project' ? d.id !== a.project.id || d.deleted : d.project !== a.project.id)
    )
      fail(403, '共有範囲外の変更はできません。')
    if (
      d.kind === 'file' &&
      ((!old && !linkedGigafileFile(d)) ||
        (old &&
          (old.hash !== d.hash ||
            old.bytes !== d.bytes ||
            old.target !== d.target ||
            old.url !== d.url)))
    )
      fail(403, 'ファイル本体の差し替えはできません。')
    return c.json(
      await commit(
        { ...a.s, primaryOwner: d.kind === 'file' && a.s.workspace === a.s.keys.WORKSPACE },
        edit,
      ),
    )
  })
  app.get('/:mode/:id/messages', async (c) => {
    const a = c.var.access
    const after = z.coerce
      .number()
      .int()
      .nonnegative()
      .parse(c.req.query('after') || 0)
    const { results } = await a.s.db
      .prepare(
        'SELECT m.cursor,m.id,COALESCE((SELECT n.name FROM profile_names n WHERE n.subject=m.actor ORDER BY (n.workspace=n.subject) DESC,n.workspace LIMIT 1),m.name) AS name,m.body,m.created,m.details,p.version AS iconVersion,(m.actor=?) AS mine FROM project_messages m LEFT JOIN profile_icons p ON p.subject=m.actor WHERE m.workspace=? AND m.project=? AND m.cursor>? ORDER BY m.cursor LIMIT 100',
      )
      .bind(a.actor?.actor || '', a.s.workspace, a.project.id, after)
      .all<MessageRow>()
    return c.json(results.map(message))
  })
  app.patch('/:mode/:id/messages/:message', async (c) => {
    const a = c.var.access
    canWrite(a)
    const input = z
      .strictObject({ body: z.string().trim().max(4000), cursor: z.int().positive() })
      .parse(await c.req.json())
    return c.json(
      await mutateMessage(a, idSchema.parse(c.req.param('message')), input.cursor, input.body),
    )
  })
  app.delete('/:mode/:id/messages/:message', async (c) => {
    const a = c.var.access
    canWrite(a)
    const input = z.strictObject({ cursor: z.int().positive() }).parse(await c.req.json())
    return c.json(await mutateMessage(a, idSchema.parse(c.req.param('message')), input.cursor))
  })
  app.post('/:mode/:id/messages', async (c) => {
    const a = c.var.access
    canWrite(a)
    const form = await c.req.formData()
    const input = commentSchema.parse(JSON.parse(String(form.get('comment'))))
    const file = form.get('file')
    if (!input.body && !(file instanceof File) && !input.quoteImage)
      fail(400, 'メッセージまたは添付を入力してください。')
    let targetVersion: number | undefined
    if (input.target) {
      const target = await item(a, input.target)
      targetVersion = target.version
      if (input.from && (target.kind !== 'note' || input.to! > noteLines(target).length))
        fail(422, 'メモの行範囲を確認してください。')
    }
    if (input.reply && (await findMessage(a, input.reply)).deleted) unavailable()
    if (input.quoteImage) {
      const quote = await findMessage(a, input.quoteImage)
      if (!quote.attachment?.mime.match(/^image\/(png|jpeg|gif|webp)$/))
        fail(422, '引用する画像を確認してください。')
    }
    const members = await listMembers(a)
    if (input.mentions.some((id) => id !== a.project.id && !members.some((m) => m.id === id)))
      fail(422, 'メンション先を確認してください。')
    const attachment = file instanceof File ? await upload(a, file) : undefined
    if (attachment) {
      const id = uid()
      const storageContext = {
        ...a.s,
        primaryOwner: a.s.workspace === a.s.keys.WORKSPACE,
        role: 'owner' as const,
      }
      await commit(storageContext, {
        op: uid(),
        base: 0,
        data: {
          id,
          kind: 'file',
          project: a.project.id,
          name: attachment.name || '添付ファイル',
          bytes: attachment.bytes,
          hash: attachment.hash,
          mime: attachment.mime,
        },
      })
      await markGasEntry(storageContext, id, attachment.hash)
    }
    const { body, ...details } = input
    const id = uid()
    await sql(
      a.s,
      'INSERT INTO project_messages(workspace,id,project,actor,name,body,created,details) VALUES(?,?,?,?,?,?,?,?)',
      id,
      a.project.id,
      a.actor!.actor,
      await displayName(a.actor!),
      body,
      Date.now(),
      JSON.stringify({ ...details, attachment, targetVersion }),
    ).run()
    return c.json(await findMessage(a, id))
  })
  app.get('/:mode/:id/attachment/:message', async (c) => {
    const a = c.var.access
    const m = await findMessage(a, idSchema.parse(c.req.param('message')))
    if (!m.attachment) unavailable()
    const info = await blobInfo(a.s, m.attachment.hash)
    if (!info) unavailable()
    const res = await (await storage(a, info.location)).read(info.location)
    if (!res.ok || !res.body) fail(502, 'ファイルを取得できません。')
    return new Response(res.body, {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': 'attachment',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      },
    })
  })
  app.get('/:mode/:id/file/:file', async (c) => {
    const a = c.var.access,
      f = await item(a, idSchema.parse(c.req.param('file')))
    if (f.kind !== 'file' || !f.hash) unavailable()
    const info = await blobInfo(a.s, f.hash!)
    if (!info) unavailable()
    const res = await (await storage(a, info.location)).read(info.location)
    if (!res.ok || !res.body) fail(502, 'ファイルを取得できません。')
    return new Response(res.body, {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': 'attachment',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      },
    })
  })
  return app
}
