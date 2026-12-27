import { unzipSync, zipSync } from 'fflate'
import { z } from 'zod'
import { content, digest, folderPathValid, schema, uid, type Item, type Entry } from '../shared/model'
import { problem, download, readFile, store } from './data'

const limit = 96 * 1024 * 1024
const manifest = z.object({ format: z.literal(1), items: z.array(schema).max(20000) })
export async function exportArchive(rows: Entry[]) {
  const files: Record<string, Uint8Array> = {}
  let total = 0
  const json = JSON.stringify({
    format: 1,
    items: rows.map((i) => {
      const { assignee, ...rest } = content(i)
      return rest
    }),
  })
  files['projects.json'] = new TextEncoder().encode(json)
  total += files['projects.json'].length
  for (const row of rows) {
    if (row.kind !== 'file' || !row.hash || files[row.hash]) continue
    total += row.bytes!
    if (total > limit)
      problem('96 MiB を超えています。ローカル環境ではサーバーのバックアップを使ってください。')
    files[row.hash!] = new Uint8Array(await (await readFile(row)).arrayBuffer())
  }
  download(
    new Blob([new Uint8Array(zipSync(files, { level: 0 }))], { type: 'application/zip' }),
    'Plot-' + new Date().toISOString().slice(0, 10) + '.zip',
  )
}
export async function restoreArchive(file: File) {
  if (file.size > limit + 5000000) problem('バックアップのサイズが上限を超えています。')
  let total = 0
  const archive = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter: (f) => {
      total += f.originalSize
      if (f.compression !== 0 || total > limit || !/^([a-f0-9]{64}|projects\.json)$/.test(f.name))
        problem('この形式のバックアップは読み込めません。')
      return true
    },
  })
  const { items } = manifest.parse(JSON.parse(new TextDecoder().decode(archive['projects.json'])))
  const ids = new Map(items.map((i) => [i.id, uid()]))
  if (ids.size !== items.length) problem('項目が重複しています。')
  const source = new Map(items.map((i) => [i.id, i]))
  if (items.some((i) => !folderPathValid(i, source, true)))
    problem('バックアップのフォルダ構成が正しくありません。')
  const files = new Map<string, Blob>(),
    sorted: Item[] = [],
    visited = new Set<string>(),
    todo = new Map(items.map((i) => [i.id, i]))
  function visit(i: Item, depth = 0) {
    if (depth > 20 || visited.has(i.id)) problem('参照が循環しています。')
    if (!todo.has(i.id)) return
    visited.add(i.id)
    for (const id of [i.project, i.parent, i.ref, i.board])
      if (id) {
        if (!ids.has(id)) problem('バックアップに参照先がありません。')
        if (todo.has(id)) visit(todo.get(id)!, depth + 1)
      }
    visited.delete(i.id)
    todo.delete(i.id)
    sorted.push({
      ...i,
      id: ids.get(i.id)!,
      project: i.project && ids.get(i.project),
      parent: i.parent && ids.get(i.parent),
      ref: i.ref && ids.get(i.ref),
      board: i.board && ids.get(i.board),
    })
  }
  for (const i of items) {
    visit(i)
    if (i.kind !== 'file' || !i.hash || files.has(i.hash)) continue
    const bytes = archive[i.hash!]
    if (!bytes || bytes.length !== i.bytes) problem('ファイル本体が不完全です。')
    const blob = new Blob([new Uint8Array(bytes)], { type: i.mime })
    if ((await digest(blob)) !== i.hash) problem('ファイルの内容が一致しません。')
    files.set(i.hash!, blob)
  }
  const live = sorted.map((i) => ({ ...i, deleted: false }))
  await store(
    [
      ...live,
      ...sorted
        .reverse()
        .filter((i) => i.deleted)
        .map((i) => ({ ...i, version: 1 })),
    ],
    [...files].map(([hash, blob]) => ({ hash, blob })),
  )
  return items.length
}
