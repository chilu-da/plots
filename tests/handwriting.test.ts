import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync, unzipSync } from 'fflate'
import {
  parseDrawing,
  maxPoints,
  handwritingLimit,
  type DrawingDocument,
} from '../shared/handwriting.ts'
import { noteLines } from '../shared/collaboration.ts'
import { schema, uid, content, type Item } from '../shared/model.ts'
import { database } from '../server/disk.ts'
import { commit, get, type Context, type Database } from '../server/store.ts'
const doc: DrawingDocument = {
  version: 1,
  items: [
    {
      type: 'pen',
      id: uid(),
      points: [
        [50, 60],
        [68, 89],
        [80, 91],
      ],
      width: 4,
      color: 'ink',
    },
    { type: 'rectangle', id: uid(), a: [40, 50], b: [120, 150], color: 'blue', width: 6 },
    {
      type: 'text',
      id: uid(),
      at: [100, 75],
      value: '確認事項 <script>not html</script>',
      size: 44,
      color: 'ink',
    },
  ],
}
test('drawing document validates safe structured objects and rejects arbitrary markup/overflows/duplicate ids', () => {
  const valid = JSON.stringify(doc)
  assert.deepEqual(parseDrawing(valid), doc)
  assert.deepEqual(parseDrawing(''), { version: 1, items: [] })
  for (const invalid of [
    '<svg onload="alert(1)">',
    JSON.stringify({ ...doc, items: [{ ...doc.items[0], svg: '<svg>' }] }),
    JSON.stringify({ ...doc, items: [doc.items[0], doc.items[0]] }),
    JSON.stringify({ ...doc, items: [{ ...doc.items[0], points: Array(maxPoints + 1).fill([1, 1]) }] }),
    JSON.stringify({ ...doc, items: [{ ...doc.items[0], points: [[10000, 0]] }] }),
    ' '.repeat(handwritingLimit + 1),
  ])
    assert.equal(parseDrawing(invalid), null)
})
test('stored and restored note keeps exact drawing and text, viewer cannot edit, and textual formats remain valid', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'plot-handwriting-test-'))
  const { db, raw } = database(dir)
  t.after(() => {
    raw.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const s: Context = { db, workspace: 'local', actor: 'owner', role: 'owner', keys: {} }
  const project: Item = { id: uid(), kind: 'project', name: 'Drawing project' }
  const drawing: Item = {
    id: uid(),
    project: project.id,
    kind: 'note',
    name: '手書き',
    noteFormat: 'handwriting',
    noteContent: JSON.stringify(doc),
  }
  await commit(s, { op: uid(), base: 0, data: project })
  await commit(s, { op: uid(), base: 0, data: drawing })
  assert.equal((await get(s, drawing.id))?.noteContent, drawing.noteContent)
  assert.deepEqual(noteLines(drawing), [])
  await assert.rejects(
    commit({ ...s, role: 'viewer' }, { op: uid(), base: 1, data: { ...drawing, noteContent: '' } }),
    { status: 403 },
  )
  const updated = JSON.stringify({
    ...doc,
    items: [...doc.items, { type: 'line', id: uid(), a: [0, 0], b: [100, 100], width: 6, color: 'ink' }],
  })
  await commit(
    { ...s, role: 'editor' },
    { op: uid(), base: 1, data: { ...drawing, noteContent: updated } },
  )
  const backup = zipSync(
    {
      'projects.json': new TextEncoder().encode(
        JSON.stringify({ format: 1, items: [project, content((await get(s, drawing.id))!)] }),
      ),
    },
    { level: 0 },
  )
  const archived = JSON.parse(new TextDecoder().decode(unzipSync(backup)['projects.json']))
  const p = schema.parse(archived.items[0]),
    d = schema.parse(archived.items[1])
  const other = { ...p, id: uid() }
  await commit(s, { op: uid(), base: 0, data: other })
  const restored = { ...d, id: uid(), project: other.id }
  await commit(s, { op: uid(), base: 0, data: restored })
  assert.equal((await get(s, restored.id))?.noteContent, updated)
  for (const f of ['standard', 'plain', 'rich', 'markdown', 'board'] as const)
    assert.equal(
      schema.safeParse({
        ...drawing,
        id: uid(),
        noteFormat: f,
        noteContent: f === 'board' ? '' : '既存',
      }).success,
      true,
    )
  assert.equal(schema.safeParse({ ...drawing, noteContent: '<svg/>' }).success, false)
})

test('D1 stores and retrieves the same bounded vector note without schema migration', async (t) => {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: 'plot',
          modules: true,
          script: 'export default {fetch(){return new Response()}}',
          d1Databases: ['DB'],
          compatibilityDate: '2026-08-01',
        },
      ],
    }),
  )
  t.after(() => mf.dispose())
  const db = await mf.getD1Database('DB')
  for (const file of readdirSync('migrations').sort()) {
    await db.batch(
      readFileSync('migrations/' + file, 'utf8')
        .trim()
        .split(/;\s*\n(?=CREATE )/)
        .map((s) => db.prepare(s)),
    )
  }
  await db.prepare("INSERT INTO workspaces VALUES ('test','テスト')").run()
  const c: Context = {
    db: db as unknown as Database,
    workspace: 'test',
    actor: 'owner',
    role: 'owner',
    keys: {},
  }
  const p: Item = { kind: 'project', id: uid(), name: 'Project' }
  const i: Item = {
    kind: 'note',
    id: uid(),
    project: p.id,
    name: '手書き',
    noteFormat: 'handwriting',
    noteContent: JSON.stringify(doc),
  }
  await commit(c, { op: uid(), base: 0, data: p })
  await commit(c, { op: uid(), base: 0, data: i })
  assert.equal((await get(c, i.id))?.noteContent, i.noteContent)
  await assert.rejects(
    commit({ ...c, role: 'viewer' }, { op: uid(), base: 1, data: { ...i, noteContent: '' } }),
    { status: 403 },
  )
})
