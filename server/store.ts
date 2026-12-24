import type { IntegrationKeys } from './integrations.ts'
import type { Change, Entry, Edit, Session } from '../shared/model.ts'
import { HTTPException } from 'hono/http-exception'
import type { ContentfulStatusCode } from 'hono/utils/http-status'

export interface Database {
  prepare(sql: string): {
    bind(...args: (string | number | null)[]): {
      first<T>(): Promise<T | null>
      all<T>(): Promise<{ results: T[] }>
      run(): Promise<{ meta: { changes: number } }>
    }
  }
}
export interface Storage {
  offset(hash: string, size: number): Promise<number>
  write(
    hash: string,
    bytes: number,
    pos: number,
    chunk: Uint8Array,
  ): Promise<{ next: number; location?: string }>
  read(location: string): Promise<Response>
}
export type Keys = IntegrationKeys & {
  WORKSPACE?: string
  PLOT_GAS_KEY_HASH?: string
  GITHUB_TOKEN?: string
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
  if ((old?.version ?? 0) !== base || (old && old.kind !== data.kind)) fail(409, '別の変更があります。')
  if (
    old?.kind === 'note' &&
    (old.noteFormat !== data.noteFormat ||
      old.noteBoard !== data.noteBoard ||
      old.project !== data.project)
  )
    fail(422, 'メモの形式や所属先は変更できません。')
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
    const nextInfo = await blobInfo(c, data.hash!)
    const oldInfo = old?.hash && old.hash !== data.hash ? await blobInfo(c, old.hash) : null
    if (nextInfo?.location.startsWith('gas:') || oldInfo?.location.startsWith('gas:'))
      fail(403, 'このファイルは所有者のみ変更できます。')
  }

  if (!data.deleted) {
    if (data.project) {
      const project = await get(c, data.project)
      if (!project || project.kind !== 'project' || project.deleted)
        fail(422, 'プロジェクトを復元してください。')
    }
    if (data.noteBoard) {
      const board = await get(c, data.noteBoard)
      if (
        !board ||
        board.kind !== 'note' ||
        board.noteFormat !== 'board' ||
        board.project !== data.project ||
        board.deleted
      )
        fail(422, 'ボードを確認してください。')
    }
    if (data.ref) {
      const ref = await get(c, data.ref)
      if (
        !ref ||
        ref.project !== data.project ||
        ref.deleted ||
        (data.shape === 'image' && ref.kind !== 'file')
      )
        fail(422, '参照先を確認してください。')
    }
    let parent = data.parent
    for (let depth = 0; parent; depth++) {
      if (depth >= 16 || parent === data.id) fail(422, 'フォルダの階層を確認してください。')
      const folder = await get(c, parent)
      if (!folder || folder.kind !== 'folder' || folder.project !== data.project || folder.deleted)
        fail(422, '移動先のフォルダを確認してください。')
      parent = folder.parent
    }
    if (
      old?.kind === 'folder' &&
      old.project !== data.project &&
      (await sql(c, 'SELECT 1 FROM items WHERE workspace=? AND parent=? LIMIT 1', old.id).first())
    )
      fail(422, '中身があるフォルダは別のプロジェクトへ移せません。')
  }
  if (data.kind === 'file' && (await blobInfo(c, data.hash!))?.bytes !== data.bytes)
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
