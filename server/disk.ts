import { DatabaseSync, backup } from 'node:sqlite'
import { join, resolve } from 'node:path'
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  copyFileSync,
  statSync,
  writeFileSync,
  appendFileSync,
  unlinkSync,
} from 'node:fs'
import { Readable } from 'node:stream'
import { createHash, randomUUID } from 'node:crypto'
import { fail, type Database, type Storage } from './store.ts'
import { hashSchema } from '../shared/model.ts'

export const home = resolve(process.env.PROJECTS_DATA || '.data')
export function database(root: string) {
  mkdirSync(join(root, 'files'), { recursive: true, mode: 0o700 })
  const raw = new DatabaseSync(join(root, 'projects.sqlite'))
  raw.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=4000; PRAGMA foreign_keys=ON')
  raw.exec('CREATE TABLE IF NOT EXISTS migrations(name TEXT PRIMARY KEY)')
  const dir = new URL('../migrations/', import.meta.url)
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    if (raw.prepare('SELECT 1 FROM migrations WHERE name=?').get(file)) continue
    raw.exec('BEGIN IMMEDIATE')
    try {
      raw.exec(readFileSync(new URL(file, dir), 'utf8'))
      raw.prepare('INSERT INTO migrations VALUES (?)').run(file)
      raw.exec('COMMIT')
    } catch (e) {
      raw.exec('ROLLBACK')
      throw e
    }
  }
  raw.exec(
    "INSERT OR IGNORE INTO workspaces VALUES ('local','個人'); INSERT OR IGNORE INTO memberships VALUES ('local','local','owner')",
  )
  const bound = new WeakMap<object, () => unknown[]>()
  const db: Database = {
    async batch<T>(statements: ReturnType<ReturnType<Database['prepare']>['bind']>[]) {
      raw.exec('BEGIN IMMEDIATE')
      try {
        const results = statements.map((statement) => ({ results: bound.get(statement)!() as T[] }))
        raw.exec('COMMIT')
        return results
      } catch (e) {
        raw.exec('ROLLBACK')
        throw e
      }
    },
    prepare(statement) {
      const handle = raw.prepare(statement)
      return {
        bind(...args) {
          const statement = {
            async first<T>() {
              return (handle.get(...args) as T) ?? null
            },
            async all<T>() {
              return { results: handle.all(...args) as T[] }
            },
            async run() {
              return { meta: { changes: Number(handle.run(...args).changes) } }
            },
          }
          bound.set(statement, () => handle.all(...args))
          return statement
        },
      }
    },
  }
  return { db, raw }
}
async function checksum(path: string) {
  const h = createHash('sha256')
  for await (const chunk of createReadStream(path)) h.update(chunk)
  return h.digest('hex')
}
export function disk(root: string): Storage {
  const path = (hash: string) => join(root, 'files', hashSchema.parse(hash))
  const active = new Set<string>()
  return {
    async offset(hash) {
      const part = path(hash) + '.part'
      return existsSync(part) ? statSync(part).size : 0
    },
    async write(hash, size, pos, chunk) {
      const dest = path(hash),
        part = dest + '.part'
      if (active.has(hash)) fail(503, '同じファイルを転送中です。')
      active.add(hash)
      try {
        if (existsSync(dest) && statSync(dest).size === size && (await checksum(dest)) === hash)
          return { next: size, location: hash }
        const next = existsSync(part) ? statSync(part).size : 0
        if (next !== pos && next !== size) return { next }
        if (next < size || !existsSync(part)) appendFileSync(part, chunk, { mode: 0o600 })
        const actual = statSync(part).size
        if (actual < size) return { next: actual }
        if (actual !== size || (await checksum(part)) !== hash) {
          unlinkSync(part)
          fail(422, 'ファイルの検証に失敗しました。もう一度転送してください。')
        }
        renameSync(part, dest)
        return { next: size, location: hash }
      } finally {
        active.delete(hash)
      }
    },
    async read(hash) {
      return new Response(Readable.toWeb(createReadStream(path(hash))) as ReadableStream)
    },
  }
}
// Write into a separate directory and publish only complete, verified snapshots.
export async function snapshot(source: string, destination: string) {
  if (existsSync(destination)) throw Error('保存先が既に存在します。別の場所を指定してください。')
  const staging = destination + '.partial-' + randomUUID()
  mkdirSync(join(staging, 'files'), { recursive: true, mode: 0o700 })
  const src = new DatabaseSync(join(source, 'projects.sqlite'), { readOnly: true })
  const file = join(staging, 'projects.sqlite')
  try {
    await backup(src, file)
  } finally {
    src.close()
  }
  const db = new DatabaseSync(file)
  try {
    if (
      db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok' ||
      db.prepare('PRAGMA foreign_key_check').get()
    )
      throw Error('データベースが破損しています。')
    // A restored database must not inherit a later browser sync cursor.
    db.exec('UPDATE replica SET generation=lower(hex(randomblob(16))) WHERE id=1')
    for (const row of db.prepare('SELECT hash,bytes FROM blobs').all()) {
      const hash = hashSchema.parse(row.hash)
      const target = join(staging, 'files', hash)
      copyFileSync(join(source, 'files', hash), target)
      if (statSync(target).size !== row.bytes || (await checksum(target)) !== hash)
        throw Error('ファイルが一致しません。')
    }
  } finally {
    db.close()
  }
  writeFileSync(join(staging, 'snapshot.json'), JSON.stringify({ time: Date.now(), format: 1 }))
  renameSync(staging, destination)
}
export async function daily() {
  const dest = join(
    resolve(process.env.PROJECTS_BACKUPS || '.backups'),
    new Date().toISOString().slice(0, 10),
  )
  if (!existsSync(dest)) await snapshot(home, dest)
}
