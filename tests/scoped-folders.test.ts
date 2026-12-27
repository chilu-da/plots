import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { api } from '../server/api.ts'
import { collaboration } from '../server/collaboration.ts'
import { database, disk, snapshot } from '../server/disk.ts'
import { changes, commit, fail, get, purge, type Context, type Database } from '../server/store.ts'
import {
  content,
  folderScopeOf,
  folderScopeFor,
  folderPathValid,
  folderSubtreeFits,
  schema,
  uid,
  visible,
  type Entry,
  type FolderScope,
  type Item,
} from '../shared/model.ts'

const project = (): Item => ({ kind: 'project', id: uid(), name: 'Project' })
const folder = (folderScope?: FolderScope, project?: string, parent?: string): Item => ({
  kind: 'folder',
  id: uid(),
  name: 'Folder',
  ...(folderScope === undefined ? {} : { folderScope }),
  ...(project ? { project } : {}),
  ...(parent ? { parent } : {}),
})
const task = (project?: string, parent?: string): Item => ({
  kind: 'task',
  id: uid(),
  name: 'Task',
  project,
  parent,
  state: '進行中',
  priority: '高',
  assignee: '制作',
  due: '2027-01-03',
  tags: ['test'],
})
const note = (project: string, parent?: string, noteFormat: Item['noteFormat'] = 'plain'): Item => ({
  kind: 'note',
  id: uid(),
  name: 'Note',
  project,
  parent,
  noteFormat,
  ...(noteFormat === 'board' ? {} : { noteContent: 'contents' }),
})
const file = (project?: string, parent?: string): Item => ({
  kind: 'file',
  id: uid(),
  name: 'File',
  project,
  parent,
  provider: 'drive',
  target: 'drive-test',
  url: 'https://drive.google.com/open?id=drive-test',
})
const edit = (data: Item, base = 0) => ({ op: uid(), data, base })

function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'plot-scoped-folder-'))
  const { db, raw } = database(root)
  t.after(() => {
    raw.close()
    rmSync(root, { recursive: true, force: true })
  })
  const owner: Context = {
    db,
    workspace: 'local',
    actor: 'owner',
    role: 'owner',
    storage: disk(root),
    local: true,
    keys: {},
  }
  const app = api(async () => owner)
  const request = (data: Item, base = 0) =>
    app.request('/api/changes', {
      method: 'POST',
      body: JSON.stringify(edit(data, base)),
      headers: { origin: 'http://localhost', 'x-projects': '1', 'content-type': 'application/json' },
    })
  return { owner, db, raw, root, request }
}

test('folder scope schema defaults to files and excludes canvas shapes, tombstones and nonfolders', () => {
  const p = project()
  const legacy = folder(undefined, p.id)
  assert.equal(schema.parse(legacy).folderScope, undefined)
  assert.equal(folderScopeOf(legacy), 'file')
  assert.equal(folderScopeFor(file(p.id)), 'file')
  assert.equal(folderScopeFor(task()), 'task')
  assert.equal(folderScopeFor(note(p.id)), 'note')
  assert.equal(folderScopeFor(note(p.id, uid(), 'board')), 'note')
  const shape: Item = {
    kind: 'note',
    id: uid(),
    project: p.id,
    name: 'Shape',
    shape: 'sticky',
    x: 0,
    y: 0,
    h: 48,
    w: 48,
    board: uid(),
  }
  assert.equal(schema.safeParse(shape).success, true)
  assert.equal(folderScopeFor(shape), undefined)
  assert.equal(schema.safeParse({ ...shape, parent: uid() }).success, false)
  assert.equal(schema.safeParse({ ...note(p.id, uid()), board: shape.board }).success, false)
  for (const item of [p, task(), file(p.id), note(p.id)]) {
    assert.equal(schema.safeParse({ ...item, folderScope: 'note' }).success, false)
  }
  const tomb: Item = { id: uid(), kind: 'folder', name: '削除済み', deleted: true, purged: true }
  assert.equal(schema.safeParse(tomb).success, true)
  assert.equal(folderScopeFor(tomb), undefined)
  assert.equal(schema.safeParse({ ...tomb, folderScope: 'note' }).success, false)
  assert.equal(schema.safeParse(folder('note')).success, false)
  assert.equal(schema.safeParse(folder('task')).success, true)
  assert.equal(schema.safeParse({ ...legacy, folderScope: 'bogus' }).success, false)
})

test('SQLite materialization supports nested file, note and task scopes and global task folders; sync retains metadata', async (t) => {
  const { owner, raw, root } = setup(t)
  const p = project(),
    files = folder(undefined, p.id),
    notes = folder('note', p.id),
    tasks = folder('task', p.id)
  const sub = folder('note', p.id, notes.id),
    board = note(p.id, sub.id, 'board')
  const tf = folder('task', p.id, tasks.id),
    n = note(p.id, sub.id),
    work = task(p.id, tf.id)
  const global = folder('task'),
    globalTask = task(undefined, global.id)
  const linked = file(p.id, files.id)
  const list = [p, files, notes, tasks, sub, board, tf, n, work, global, globalTask, linked]
  for (const data of list) await commit(owner, edit(schema.parse(data)))
  assert.equal(
    raw.prepare('SELECT parent FROM items WHERE workspace=? AND entity=?').get(owner.workspace, n.id)
      ?.parent,
    sub.id,
  )
  const boardShape: Item = {
    kind: 'note',
    name: 'Canvas child',
    id: uid(),
    project: p.id,
    board: board.id,
    shape: 'sticky',
    x: 0,
    y: 0,
    h: 48,
    w: 48,
  }
  await commit(owner, edit(schema.parse(boardShape)))
  const moved = await commit(owner, edit({ ...work, parent: tasks.id }, 1))
  assert.deepEqual(content(moved.item), { ...work, parent: tasks.id })
  const rootTask = await commit(owner, edit({ ...work, parent: undefined }, 2))
  assert.equal(rootTask.item.parent, undefined)
  assert.equal(rootTask.item.assignee, work.assignee)
  assert.equal(rootTask.item.state, work.state)
  const history = (await changes(owner, 0)).filter((c) => c.item.id === work.id)
  assert.deepEqual(
    history.map((c) => c.item.parent),
    [tf.id, tasks.id, undefined],
  )
  assert.deepEqual(
    history.map((c) => c.item.version),
    [1, 2, 3],
  )
  const restored = join(root, 'restored')
  await snapshot(root, restored)
  const copy = database(restored)
  try {
    const replay = { ...owner, db: copy.db }
    assert.equal((await get(replay, notes.id))?.folderScope, 'note')
    assert.equal((await get(replay, files.id))?.folderScope, undefined)
    assert.equal((await get(replay, boardShape.id))?.board, board.id)
    assert.equal((await get(replay, work.id))?.assignee, '制作')
  } finally {
    copy.raw.close()
  }
})

test('API rejects cross-scope, wrong project/workspace, shape parent and immutable folder scope', async (t) => {
  const { owner, raw, request } = setup(t)
  const p = project(),
    q = project(),
    nf = folder('note', p.id),
    tf = folder('task', p.id)
  const ff = folder(undefined, p.id),
    qf = folder('note', q.id),
    gf = folder('task')
  for (const i of [p, q, nf, tf, ff, qf, gf]) await commit(owner, edit(i))
  for (const data of [
    note(p.id, tf.id),
    note(p.id, ff.id),
    file(p.id, nf.id),
    task(p.id, nf.id),
    folder('note', p.id, tf.id),
    task(p.id, gf.id),
    task(undefined, tf.id),
    note(p.id, qf.id),
    note(p.id, p.id),
    note(p.id, uid()),
  ]) {
    assert.equal((await request(data)).status, 422)
    assert.equal(await get(owner, data.id), null)
    // Deleted edits must not be an ancestry validation bypass.
    assert.equal((await request({ ...data, deleted: true })).status, 422)
  }
  raw.exec("INSERT INTO workspaces VALUES('other','other')")
  const other = { ...owner, workspace: 'other' }
  const op = project(),
    of = folder('note', op.id)
  await commit(other, edit(op))
  await commit(other, edit(of))
  assert.equal((await request(note(p.id, of.id))).status, 422)
  assert.equal((await request({ ...ff, folderScope: 'note' }, 1)).status, 422)
  assert.equal((await request({ ...nf, folderScope: 'task', deleted: true }, 1)).status, 422)
  assert.equal((await request({ ...nf, folderScope: undefined }, 1)).status, 422)
  assert.equal((await request({ ...ff, folderScope: 'file' }, 1)).status, 200)
  assert.equal((await request({ ...ff, folderScope: undefined }, 2)).status, 200)
  assert.equal((await request({ ...task(p.id, tf.id), folderScope: 'task' })).status, 400)
  assert.equal(
    (
      await request({
        ...note(p.id, nf.id),
        noteFormat: undefined,
        shape: 'sticky',
        x: 0,
        y: 0,
        h: 48,
        w: 48,
      })
    ).status,
    400,
  )
  assert.equal((await request(folder('note'))).status, 400)
  await assert.rejects(commit({ ...owner, role: 'viewer' }, edit(folder('task', p.id))), { status: 403 })
})

test('cycle, descendant depth and moving a nonempty folder to another project are rejected', async (t) => {
  const { owner, request } = setup(t)
  const p = project(),
    q = project(),
    root = folder('task', p.id),
    child = folder('task', p.id, root.id)
  for (const i of [p, q, root, child]) await commit(owner, edit(i))
  assert.equal((await request({ ...root, parent: child.id }, 1)).status, 422)
  assert.equal((await request({ ...root, project: q.id }, 1)).status, 422)
  assert.equal((await request({ ...root, project: q.id, deleted: true }, 1)).status, 422)
  // 16 ancestors accepted; 17 rejected, including moving a subtree.
  let top = folder('task', p.id)
  await commit(owner, edit(top))
  for (let i = 1; i < 16; i++) {
    top = folder('task', p.id, top.id)
    await commit(owner, edit(top))
  }
  const leaf = task(p.id, top.id)
  assert.equal((await request(leaf)).status, 200)
  assert.equal((await request(folder('task', p.id, leaf.parent!))).status, 200)
  const deepest = folder('task', p.id, top.id)
  assert.equal((await request(deepest)).status, 200)
  assert.equal((await request(task(p.id, deepest.id))).status, 422)
  assert.equal((await request({ ...root, parent: top.id }, 1)).status, 422)
  assert.equal((await request({ ...root, parent: child.id, deleted: true }, 1)).status, 422)
  assert.equal((await get(owner, root.id))?.parent, undefined)
})

test('folder deletion hides its descendants, restoration preserves them and owner purge retains only content-free tombstones', async (t) => {
  const { owner, request } = setup(t)
  const p = project(),
    nf = folder('note', p.id),
    sub = folder('note', p.id, nf.id),
    n = note(p.id, sub.id),
    tf = folder('task', p.id),
    work = task(p.id, tf.id),
    legacy = folder(undefined, p.id)
  const all = [p, nf, sub, n, tf, work, legacy]
  for (const i of all) await commit(owner, edit(i))
  const view = async () =>
    new Map((await Promise.all(all.map((i) => get(owner, i.id)))).map((i) => [i!.id, i!]))
  assert.equal((await request({ ...nf, deleted: true }, 1)).status, 200)
  let list = await view()
  assert.equal(visible(list.get(n.id)!, list), false)
  assert.equal(visible(list.get(work.id)!, list), true)
  assert.equal((await request(note(p.id, sub.id))).status, 422)
  assert.equal((await request({ ...n, deleted: true }, 1)).status, 200)
  assert.equal((await request({ ...nf, deleted: false }, 2)).status, 200)
  assert.equal((await request({ ...n, deleted: false }, 2)).status, 200)
  list = await view()
  assert.equal(visible(list.get(n.id)!, list), true)
  assert.equal((await request({ ...nf, deleted: true }, 3)).status, 200)
  await assert.rejects(purge({ ...owner, role: 'editor' }, [{ id: nf.id, version: 4 }]), { status: 403 })
  const result = await purge(owner, [{ id: nf.id, version: 4 }])
  assert.deepEqual(result.map((x) => x.item.id).sort(), [nf.id, sub.id, n.id].sort())
  for (const i of [nf, sub, n]) {
    const tomb = (await get(owner, i.id))!
    assert.equal(schema.safeParse(content(tomb)).success, true)
    assert.deepEqual(
      Object.keys(content(tomb)).sort(),
      ['id', 'kind', 'name', 'deleted', 'purged'].sort(),
    )
    await assert.rejects(commit(owner, edit(i, tomb.version)), { status: 409 })
  }
  for (const i of [tf, work, legacy]) assert.equal((await get(owner, i.id))!.purged, undefined)
  list = await view()
  assert.equal(visible(list.get(work.id)!, list), true)
  // Read-side isolation even if an invalid parent appears in stale local data.
  const malformed = { ...work, parent: nf.id }
  assert.equal(visible(malformed, list), false)
})

test('shared editor can edit in same-scope folders only, viewer cannot, and file upload refuses note folder', async (t) => {
  const { owner, db, raw } = setup(t)
  raw.exec("INSERT INTO workspaces VALUES('other','other')")
  const visitor = { ...owner, workspace: 'other', actor: 'visitor' }
  const app = collaboration(
    async (req) => {
      const id = req.headers.get('x-test-user')
      if (id === 'owner') return owner
      if (id === 'visitor') return visitor
      return fail(401, 'login')
    },
    () => ({ db, keys: {}, storage: owner.storage, local: true }),
  )
  const request = (url: string, user: string, method = 'GET', data?: unknown) =>
    app.request(url, {
      method,
      headers: {
        origin: 'http://localhost',
        'x-projects': '1',
        'x-test-user': user,
        'content-type': 'application/json',
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    })
  const p = project(),
    q = project(),
    nf = folder('note', p.id),
    tf = folder('task', p.id),
    secret = folder('note', q.id)
  for (const i of [p, q, nf, tf, secret]) await commit(owner, edit(i))
  const link = async (role: 'editor' | 'viewer') => {
    const r = await request('/project/' + p.id + '/links', 'owner', 'POST', { role, invite: true })
    assert.equal(r.status, 200)
    return '/link/' + (await r.json()).token
  }
  const writer = await link('editor'),
    reader = await link('viewer')
  const document = note(p.id, nf.id),
    todo = task(p.id, tf.id)
  assert.equal((await request(reader + '/edit', 'visitor', 'POST', edit(document))).status, 403)
  assert.equal((await request(writer + '/edit', 'visitor', 'POST', edit(document))).status, 200)
  assert.equal((await request(writer + '/edit', 'visitor', 'POST', edit(todo))).status, 200)
  assert.equal((await request(writer + '/edit', 'visitor', 'POST', edit(note(p.id, tf.id)))).status, 422)
  assert.equal(
    (await request(writer + '/edit', 'visitor', 'POST', edit(note(p.id, secret.id)))).status,
    422,
  )
  assert.equal(
    (await request(writer + '/edit', 'visitor', 'POST', edit({ ...nf, folderScope: 'task' }, 1))).status,
    422,
  )
  assert.equal(
    (
      await request(
        writer + '/edit',
        'visitor',
        'POST',
        edit({ ...todo, project: q.id, parent: undefined }, 1),
      )
    ).status,
    403,
  )
  const upload: Item = {
    kind: 'file',
    id: uid(),
    name: 'file',
    project: p.id,
    parent: nf.id,
    bytes: 1,
    hash: 'a'.repeat(64),
  }
  assert.equal((await request(writer + '/uploads', 'visitor', 'POST', edit(upload))).status, 404)
  let state = (await (await request(reader + '/state', 'visitor')).json()) as { items: Entry[] }
  assert.equal(
    state.items.some((i) => i.id === document.id),
    true,
  )
  assert.equal(
    state.items.some((i) => i.id === secret.id),
    false,
  )
  assert.equal(
    (await request(writer + '/edit', 'visitor', 'POST', edit({ ...nf, deleted: true }, 1))).status,
    200,
  )
  state = (await (await request(reader + '/state', 'visitor')).json()) as { items: Entry[] }
  assert.equal(
    state.items.some((i) => i.id === document.id),
    false,
  )
  assert.equal(
    state.items.some((i) => i.id === todo.id),
    true,
  )
})

test('offline/archive placement rejects cross-scope or corrupt trees before queueing and permits historical deleted ancestors', () => {
  const p = project(),
    other = project()
  const notes = folder('note', p.id),
    tasks = folder('task', p.id)
  const sub = folder('note', p.id, notes.id)
  const old = folder(undefined, p.id)
  const list = new Map([p, other, notes, tasks, sub, old].map((i) => [i.id, i]))
  assert.equal(folderPathValid(note(p.id, sub.id), list), true)
  assert.equal(folderPathValid(file(p.id, old.id), list), true)
  assert.equal(folderPathValid(task(p.id, tasks.id), list), true)
  assert.equal(folderPathValid(note(p.id, tasks.id), list), false)
  assert.equal(folderPathValid(note(other.id, sub.id), list, true), false)
  assert.equal(folderPathValid(note(p.id, uid()), list, true), false)
  list.set(notes.id, { ...notes, deleted: true })
  assert.equal(folderPathValid(note(p.id, sub.id), list), false)
  assert.equal(folderPathValid(note(p.id, sub.id), list, true), true)
  list.set(notes.id, { ...notes, parent: sub.id })
  assert.equal(folderPathValid(note(p.id, sub.id), list, true), false)
})

test('D1 binding materializes nested scoped collections with the unchanged migrations and purges only owned descendants', async (t) => {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: 'scoped-folder',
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
    const statements = readFileSync('migrations/' + file, 'utf8')
      .trim()
      .split(/;\s*\n(?=CREATE )/)
    await db.batch(statements.map((s) => db.prepare(s)))
  }
  await db.prepare("INSERT INTO workspaces VALUES ('scoped','Scoped')").run()
  const ctx: Context = {
    db: db as unknown as Database,
    workspace: 'scoped',
    actor: 'fixture',
    role: 'owner',
    keys: {},
  }
  const p = project(),
    tf = folder('task', p.id),
    taskSub = folder('task', p.id, tf.id),
    todo = task(p.id, taskSub.id)
  const nf = folder('note', p.id),
    doc = note(p.id, nf.id),
    old = folder(undefined, p.id)
  for (const i of [p, tf, taskSub, todo, nf, doc, old]) await commit(ctx, edit(schema.parse(i)))
  assert.equal((await get(ctx, todo.id))?.parent, taskSub.id)
  assert.equal((await get(ctx, old.id))?.folderScope, undefined)
  await assert.rejects(commit(ctx, edit({ ...todo, parent: nf.id }, 1)), { status: 422 })
  await assert.rejects(commit(ctx, edit({ ...tf, parent: taskSub.id }, 1)), { status: 422 })
  // Exercise subtree-depth query with a parent change under D1's actual binding.
  const dest = folder('task', p.id)
  await commit(ctx, edit(dest))
  await commit(ctx, edit({ ...tf, parent: dest.id }, 1))
  assert.equal((await get(ctx, tf.id))?.parent, dest.id)
  await commit(ctx, edit({ ...nf, deleted: true }, 1))
  const result = await purge(ctx, [{ id: nf.id, version: 2 }])
  assert.deepEqual(result.map((x) => x.item.id).sort(), [nf.id, doc.id].sort())
  assert.equal((await get(ctx, todo.id))?.purged, undefined)
  assert.equal((await get(ctx, old.id))?.purged, undefined)
})

test('offline subtree depth check rejects overflow while a valid move retains descendants', () => {
  const p = project(),
    root = folder('task', p.id),
    sub = folder('task', p.id, root.id),
    todo = task(p.id, sub.id)
  const dest = folder('task', p.id)
  const map = new Map([p, root, sub, todo, dest].map((i) => [i.id, i]))
  assert.equal(folderSubtreeFits({ ...root, parent: dest.id }, map), true)
  let deep = dest
  for (let i = 1; i < 15; i++) {
    deep = folder('task', p.id, deep.id)
    map.set(deep.id, deep)
  }
  assert.equal(folderPathValid({ ...root, parent: deep.id }, map), true)
  assert.equal(folderSubtreeFits({ ...root, parent: deep.id }, map), false)
  assert.equal(folderSubtreeFits({ ...root, parent: sub.id }, map), false)
})

test('purging a scoped folder never follows an unrelated legacy ref; genuine canvas references still follow their assets', async (t) => {
  const { owner, raw, request } = setup(t)
  const p = project(),
    nf = folder('note', p.id),
    board = note(p.id, undefined, 'board'),
    child = note(p.id, nf.id)
  const todo = task(p.id),
    legacy = task(p.id),
    linked = file(p.id)
  const shape = (ref: string, shape: Item['shape'] = 'reference'): Item => ({
    id: uid(),
    kind: 'note',
    name: 'reference',
    project: p.id,
    board: board.id,
    shape,
    ref,
    x: 0,
    y: 0,
    w: 48,
    h: 48,
  })
  for (const i of [p, nf, board, child, todo, linked]) await commit(owner, edit(i))
  const newInvalidTask = { ...task(p.id), ref: nf.id }
  const newInvalidFolder = { ...folder('task', p.id), ref: nf.id }
  for (const i of [
    newInvalidTask,
    newInvalidFolder,
    shape(nf.id),
    shape(nf.id, 'image'),
    shape(todo.id, 'sticky'),
  ])
    assert.equal((await request(i)).status, 422)
  assert.equal((await request({ ...newInvalidTask, deleted: true })).status, 422)
  // A legacy row that predates this protection may be edited without changing
  // its link, but purging the note folder cannot destroy its task.
  raw
    .prepare(
      'INSERT INTO changes(workspace,op,entity,version,data,modified,actor) VALUES(?,?,?,?,?,?,?)',
    )
    .run(
      owner.workspace,
      uid(),
      legacy.id,
      1,
      JSON.stringify({ ...legacy, ref: nf.id }),
      Date.now(),
      owner.actor,
    )
  assert.equal((await request({ ...legacy, ref: nf.id, name: 'legacy kept' }, 1)).status, 200)
  const reference = shape(todo.id),
    image = shape(linked.id, 'image')
  await commit(owner, edit(reference))
  await commit(owner, edit(image))
  await commit(owner, edit({ ...nf, deleted: true }, 1))
  const removed = await purge(owner, [{ id: nf.id, version: 2 }])
  assert.deepEqual(removed.map((c) => c.item.id).sort(), [nf.id, child.id].sort())
  assert.equal((await get(owner, legacy.id))?.purged, undefined)
  for (const i of [todo, linked]) await commit(owner, edit({ ...i, deleted: true }, 1))
  const removed2 = await purge(owner, [
    { id: todo.id, version: 2 },
    { id: linked.id, version: 2 },
  ])
  assert.deepEqual(
    removed2.map((c) => c.item.id).sort(),
    [todo.id, linked.id, reference.id, image.id].sort(),
  )
  assert.equal((await get(owner, board.id))?.purged, undefined)
})
