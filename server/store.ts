import type { IntegrationKeys } from './integrations.ts'
import {
  folderScopeFor,
  folderScopeOf,
  type Change,
  type Entry,
  type Edit,
  type Session,
} from '../shared/model.ts'
import { HTTPException } from 'hono/http-exception'
import type { ContentfulStatusCode } from 'hono/utils/http-status'

type Statement = {
  first<T>(): Promise<T | null>
  all<T>(): Promise<{ results: T[] }>
  run(): Promise<{ meta: { changes: number } }>
}
export interface Database {
  prepare(sql: string): { bind(...args: (string | number | null)[]): Statement }
  batch<T>(statements: Statement[]): Promise<{ results: T[] }[]>
}
export interface Storage {
  chunkSize?: number
  offset(hash: string, size: number): Promise<number>
  write(
    hash: string,
    bytes: number,
    pos: number,
    chunk: Uint8Array,
  ): Promise<{ next: number; location?: string }>
  read(location: string, pos?: number): Promise<Response>
}
export type Keys = IntegrationKeys & {
  WORKSPACE?: string
  PLOT_GAS_KEY_HASH?: string
  GITHUB_TOKEN?: string
  GITHUB_OWNER_ID?: string
  CF_API_TOKEN?: string
  CF_ACCOUNT?: string
  FIGMA_TOKEN?: string
  ALLOW_ACTIONS?: string
  ALLOWED_TARGETS?: string
}
export type Context = {
  db: Database
  workspace: string
  actor: string
  email?: string
  authProvider?: 'github' | 'access' | 'google' | 'email'
  primaryOwner?: boolean
  personal?: boolean
  role: Session['role']
  storage?: Storage
  local?: boolean
  keys: Keys
}
export function fail(status: ContentfulStatusCode, message: string): never {
  throw new HTTPException(status, { message })
}
export function writable(c: Context) {
  if (c.role === 'viewer') fail(403, '閲覧権限では変更できません。')
}
export function owner(c: Context) {
  if (c.role !== 'owner') fail(403, '所有者のみ操作できます。')
}
export const sql = (c: Context, s: string, ...args: (string | number | null)[]) =>
  c.db.prepare(s).bind(c.workspace, ...args)
type Row = { data: string; version: number; modified: number; cursor: number; op: string }
function entry(row: Row): Entry {
  return { ...JSON.parse(row.data), version: row.version, modified: row.modified }
}
function change(row: Row): Change {
  return { cursor: row.cursor, op: row.op, item: entry(row) }
}
export async function get(c: Context, id: string) {
  const row = await sql(
    c,
    'SELECT data,version,modified FROM items WHERE workspace=? AND entity=?',
    id,
  ).first<Row>()
  return row ? entry(row) : null
}
export async function changes(c: Context, after: number) {
  const { results } = await sql(
    c,
    'SELECT cursor,op,version,modified,data FROM changes WHERE workspace=? AND cursor>? ORDER BY cursor LIMIT 50',
    after,
  ).all<Row>()
  return results.map(change)
}
export const blobInfo = (c: Context, hash: string) =>
  sql(c, 'SELECT location,bytes FROM blobs WHERE workspace=? AND hash=?', hash).first<{
    bytes: number
    location: string
  }>()
export async function commit(c: Context, { op, base, data }: Edit) {
  writable(c)
  if (data.purged) fail(403, '完全削除はゴミ箱から操作してください。')
  const encoded = JSON.stringify(data)
  async function replay() {
    const existing = await sql(c, 'SELECT * FROM changes WHERE workspace=? AND op=?', op).first<Row>()
    if (!existing) return
    if (existing.data !== encoded || existing.version !== base + 1)
      fail(409, '同じ操作番号で別の変更が届きました。')
    return change(existing)
  }
  const existing = await replay()
  if (existing) return existing
  const head = await sql(c, 'SELECT COALESCE(MAX(cursor),0) AS n FROM changes WHERE workspace=?').first<{
    n: number
  }>()
  const old = await get(c, data.id)
  if (old?.purged) fail(409, 'この項目は完全削除されています。')
  if (data.deleted) {
    for (const id of [data.parent, data.project, data.board, data.ref]) {
      if (id && (await get(c, id))?.purged) fail(409, '参照先は完全削除されています。')
    }
  }
  if ((old?.version ?? 0) !== base || (old && old.kind !== data.kind)) fail(409, '別の変更があります。')
  if (old?.kind === 'folder' && folderScopeOf(old) !== folderScopeOf(data))
    fail(422, 'フォルダの種類は変更できません。')
  if (data.kind === 'connection') owner(c)
  if (data.kind === 'file' && !c.primaryOwner && !c.local) {
    // Files may be shared workspace metadata, but a member cannot supply or alter
    // the owner's private bridge file, even if its content hash is already known.
    if (
      old &&
      !c.personal &&
      c.keys.WORKSPACE === c.workspace &&
      (await sql(c, 'SELECT 1 FROM gas_entries WHERE workspace=? AND entity=?', data.id).first())
    )
      fail(403, 'このファイルは所有者のみ変更できます。')
    const nextInfo = data.hash ? await blobInfo(c, data.hash) : null
    const oldInfo = old?.hash && old.hash !== data.hash ? await blobInfo(c, old.hash) : null
    if (nextInfo?.location.startsWith('gas:') || oldInfo?.location.startsWith('gas:'))
      fail(403, 'このファイルは所有者のみ変更できます。')
  }

  // A deletion may preserve an existing reference to a deleted ancestor. It
  // must not create or relocate an item across invalid relationships.
  const keepDeletedRelationships = !!(
    data.deleted &&
    old &&
    old.parent === data.parent &&
    old.project === data.project &&
    old.board === data.board &&
    old.ref === data.ref
  )
  if (!keepDeletedRelationships) {
    if (data.project) {
      const project = await get(c, data.project)
      if (!project || project.kind !== 'project' || project.deleted)
        fail(422, 'プロジェクトを復元してください。')
      if (data.kind === 'task' && data.assigneeMentions?.length) {
        const previous = new Set(
          old?.project === data.project ? old.assigneeMentions?.map((r) => r.id) : [],
        )
        const newIds = [...new Set(data.assigneeMentions.map((r) => r.id))].filter(
          (id) => id !== data.project && !previous.has(id),
        )
        if (newIds.length) {
          const { results } = await sql(
            c,
            'SELECT id FROM project_members WHERE workspace=? AND project=?',
            data.project,
          ).all<{ id: string }>()
          const members = new Set(results.map((r) => r.id))
          if (newIds.some((id) => !members.has(id)))
            fail(422, 'プロジェクトのメンバーを選択してください。')
        }
      }
    }
    if (data.board) {
      const board = await get(c, data.board)
      if (
        !board ||
        board.deleted ||
        board.kind !== 'note' ||
        board.noteFormat !== 'board' ||
        board.project !== data.project ||
        board.id === data.id
      )
        fail(422, 'ボードを確認してください。')
    }
    if (data.ref) {
      const ref = await get(c, data.ref)
      // Existing unusual legacy references remain readable and can be removed;
      // only genuine canvas image/reference links may be created or retargeted.
      const sameReference =
        old &&
        old.ref === data.ref &&
        old.project === data.project &&
        old.shape === data.shape &&
        old.noteFormat === data.noteFormat &&
        old.board === data.board
      if (
        !ref ||
        ref.project !== data.project ||
        ref.deleted ||
        (data.shape === 'image' && ref.kind !== 'file') ||
        (!sameReference &&
          (data.kind !== 'note' ||
            !!data.noteFormat ||
            !['image', 'reference'].includes(data.shape ?? '') ||
            (data.shape === 'reference' && !['task', 'file', 'connection'].includes(ref.kind))))
      )
        fail(422, '参照先を確認してください。')
    }
    let parent = data.parent
    const scope = folderScopeFor(data)
    const seen = new Set([data.id])
    let depth = 0
    for (; parent; depth++) {
      if (depth >= 16 || seen.has(parent)) fail(422, 'フォルダの階層を確認してください。')
      seen.add(parent)
      const folder = await get(c, parent)
      if (
        !scope ||
        !folder ||
        folderScopeOf(folder) !== scope ||
        folder.project !== data.project ||
        folder.deleted
      )
        fail(422, '移動先のフォルダを確認してください。')
      parent = folder.parent
    }
    if (
      old?.kind === 'folder' &&
      old.parent !== data.parent &&
      depth > 0 &&
      (await sql(
        c,
        `WITH RECURSIVE scope(workspace,root) AS (VALUES (?,?)),
        descendants(id,depth) AS (
          SELECT root,0 FROM scope
          UNION
          SELECT i.entity,d.depth+1 FROM items i JOIN descendants d ON i.parent=d.id
          JOIN scope ON i.workspace=scope.workspace WHERE d.depth<=16
        )
        SELECT 1 FROM descendants WHERE depth>? LIMIT 1`,
        data.id,
        16 - depth,
      ).first())
    )
      fail(422, 'フォルダの階層を確認してください。')
    if (
      old?.kind === 'folder' &&
      old.project !== data.project &&
      (await sql(c, 'SELECT 1 FROM items WHERE workspace=? AND parent=? LIMIT 1', old.id).first())
    )
      fail(422, '中身があるフォルダは別のプロジェクトへ移せません。')
  }
  if (data.kind === 'file' && data.hash && (await blobInfo(c, data.hash))?.bytes !== data.bytes)
    fail(422, 'ファイル本体の確認が必要です。')
  // Guard all reads, including ancestry, against concurrent changes in this workspace.
  const row = await sql(
    c,
    `INSERT INTO changes(workspace,op,entity,version,data,modified,actor)
 SELECT ?,?,?,?,?,?,? WHERE (SELECT COALESCE(MAX(cursor),0) FROM changes WHERE workspace=?)=?
 ON CONFLICT DO NOTHING RETURNING cursor,op,version,data,modified`,
    op,
    data.id,
    base + 1,
    encoded,
    Date.now(),
    c.actor,
    c.workspace,
    head!.n,
  ).first<Row>()
  if (row) return change(row)
  const duplicate = await replay()
  if (duplicate) return duplicate
  if (((await get(c, data.id))?.version ?? 0) !== base) fail(409, '別の変更があります。')
  fail(503, '同時に変更がありました。再試行してください。')
}

// Keep only a content-free tombstone, so offline devices cannot restore an erased item.
// A single transaction validates all requested versions, follows owned descendants,
// and removes historical content and collaboration records.
export async function purge(c: Context, selections: { id: string; version: number }[]) {
  owner(c)
  const tombstones = "SELECT entity FROM items WHERE workspace=? AND json_extract(data,'$.purged')=1"
  const insert = sql(
    c,
    `
    WITH RECURSIVE scope(workspace, selection) AS (VALUES (?,?)),
    picked(id, version) AS (
      SELECT json_extract(value,'$.id'), json_extract(value,'$.version')
      FROM scope, json_each(selection)
    ),
    descendants(id) AS (
      SELECT picked.id FROM picked
      UNION
      SELECT i.entity FROM items i JOIN descendants d
        ON (i.parent=d.id OR i.project=d.id OR json_extract(i.data,'$.board')=d.id OR (
          i.kind='note' AND json_extract(i.data,'$.noteFormat') IS NULL
          AND json_extract(i.data,'$.ref')=d.id
          AND EXISTS (
            SELECT 1 FROM items r WHERE r.workspace=i.workspace AND r.entity=d.id AND r.project IS i.project
            AND ((json_extract(i.data,'$.shape')='image' AND r.kind='file')
              OR (json_extract(i.data,'$.shape')='reference' AND r.kind IN ('task','file','connection')))
          )
        ))
      JOIN scope ON i.workspace=scope.workspace
      WHERE COALESCE(json_extract(i.data,'$.purged'),0)=0
    )
    INSERT INTO changes(workspace,op,entity,version,data,modified,actor)
    SELECT i.workspace, lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-8'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6))),
      i.entity, i.version+1,
      json_object('id',i.entity,'kind',i.kind,'name','削除済み','deleted',json('true'),'purged',json('true')), ?, ?
    FROM items i JOIN descendants d ON d.id=i.entity JOIN scope ON i.workspace=scope.workspace
    WHERE NOT EXISTS (
      SELECT 1 FROM picked p LEFT JOIN items r ON r.workspace=scope.workspace AND r.entity=p.id
      WHERE r.entity IS NULL OR r.version<>p.version OR COALESCE(json_extract(r.data,'$.deleted'),0)<>1
        OR COALESCE(json_extract(r.data,'$.purged'),0)=1
    )
    RETURNING cursor,op,version,data,modified
  `,
    JSON.stringify(selections),
    Date.now(),
    c.actor,
  )
  const cleanup = [
    sql(
      c,
      `DELETE FROM changes WHERE workspace=? AND entity IN (${tombstones}) AND COALESCE(json_extract(data,'$.purged'),0)=0`,
      c.workspace,
    ),
    ...['project_messages', 'project_links', 'project_members'].map((table) =>
      sql(c, `DELETE FROM ${table} WHERE workspace=? AND project IN (${tombstones})`, c.workspace),
    ),
  ]
  const [result] = await c.db.batch<Row>([insert, ...cleanup])
  if (!result.results.length) fail(409, '項目が変更されています。ゴミ箱を開き直してください。')
  return result.results.map(change)
}
