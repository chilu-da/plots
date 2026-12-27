import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry } from '../shared/model.ts'
import {
  folderAncestors,
  folderLocation,
  folderMoveTargets,
  folderSuffix,
  inFolder,
} from '../src/folder-tree.ts'
const entry = (id: string, kind: Entry['kind'], values: Partial<Entry> = {}): Entry => ({
  id,
  kind,
  name: id,
  version: 1,
  modified: 0,
  ...values,
})
const a = entry('a', 'project'),
  b = entry('b', 'project')
const file = entry('file', 'folder', { project: a.id })
const n = entry('notes', 'folder', { project: a.id, folderScope: 'note' })
const n2 = entry('nested', 'folder', { project: a.id, folderScope: 'note', parent: n.id })
const other = entry('other-notes', 'folder', { project: b.id, folderScope: 'note' })
const deleted = entry('deleted', 'folder', { project: a.id, folderScope: 'note', deleted: true })
const note = entry('note', 'note', { project: a.id, parent: n2.id, noteFormat: 'standard' })
const rootNote = entry('root-note', 'note', { project: a.id, noteFormat: 'markdown' })
const t = entry('tasks', 'folder', { project: a.id, folderScope: 'task' })
const task = entry('task', 'task', { project: a.id, parent: t.id })
const inbox = entry('inbox-tasks', 'folder', { folderScope: 'task' })
const inboxTask = entry('inbox-task', 'task', { parent: inbox.id })
const canvas = entry('shape', 'note', { project: a.id })
const map = new Map(
  [a, b, file, n, n2, other, deleted, note, rootNote, t, task, inbox, inboxTask, canvas].map((x) => [
    x.id,
    x,
  ]),
)
const ids = (items: Entry[]) => items.map((i) => i.id)
test('folder routes preserve existing file URLs and distinguish note detail from note folders', () => {
  assert.equal(folderSuffix('file', 'id'), '/files/id')
  assert.equal(folderSuffix('note', 'id'), '/notes/folder/id')
  assert.equal(folderSuffix('task', 'id'), '/tasks/id')
})
test('root lists contain immediate children; recursive search finds descendants of the same scope and project', () => {
  assert.equal(inFolder(rootNote, undefined, map), true)
  assert.equal(inFolder(note, undefined, map), false)
  assert.equal(inFolder(note, undefined, map, true), true)
  assert.equal(inFolder(note, n, map), false)
  assert.equal(inFolder(note, n, map, true), true)
  assert.equal(inFolder(note, n2, map), true)
  assert.equal(inFolder(note, t, map, true), false)
  assert.equal(inFolder(note, other, map, true), false)
  assert.equal(inFolder(n, n, map, true), false)
  assert.equal(inFolder(task, t, map), true)
  assert.equal(inFolder(inboxTask, inbox, map), true)
})
test('move options are same project/scope, not self, descendants, deleted, foreign or legacy shapes', () => {
  assert.deepEqual(ids(folderMoveTargets(n, map)), [])
  assert.deepEqual(ids(folderMoveTargets(n2, map)), ['notes'])
  assert.deepEqual(ids(folderMoveTargets(note, map)), ['notes', 'nested'])
  assert.deepEqual(ids(folderMoveTargets(task, map)), ['tasks'])
  assert.deepEqual(ids(folderMoveTargets(inboxTask, map)), ['inbox-tasks'])
  assert.deepEqual(ids(folderMoveTargets(canvas, map)), [])
  assert.deepEqual(ids(folderMoveTargets(file, map)), [])
})
test('breadcrumbs and search result location preserve project and nested context', () => {
  assert.deepEqual(ids(folderAncestors(note, map)), ['notes', 'nested'])
  assert.equal(folderLocation(note, map, true), 'a / notes / nested')
  assert.equal(folderLocation(note, map, false), 'notes / nested')
  assert.equal(folderLocation(inboxTask, map, true), '受信箱 / inbox-tasks')
  assert.equal(folderLocation(rootNote, map, false), '')
  const malformed = entry('bad', 'task', { project: a.id, parent: n.id })
  assert.deepEqual(folderAncestors(malformed, map), [])
  const cycle = entry('cycle', 'folder', { project: a.id, folderScope: 'task', parent: 'cycle' })
  assert.deepEqual(folderAncestors(cycle, new Map([...map, [cycle.id, cycle]])), [])
})

test('移動先から17層を超える候補を、移動項目と配下の深さの両方で除外する', () => {
  const chain = Array.from({ length: 17 }, (_, index) =>
    entry('depth-' + index, 'folder', {
      project: a.id,
      folderScope: 'task',
      parent: index ? 'depth-' + (index - 1) : undefined,
    }),
  )
  const branch = entry('branch', 'folder', { project: a.id, folderScope: 'task' })
  const child = entry('child', 'task', { project: a.id, parent: branch.id })
  const m = new Map([
    ...map,
    ...chain.map((i) => [i.id, i] as const),
    [branch.id, branch],
    [child.id, child],
  ])
  const taskTargets = ids(folderMoveTargets(task, m))
  assert.ok(taskTargets.includes('depth-15'))
  assert.ok(!taskTargets.includes('depth-16'))
  const folderTargets = ids(folderMoveTargets(branch, m))
  assert.ok(folderTargets.includes('depth-14'))
  assert.ok(!folderTargets.includes('depth-15'))
  assert.ok(!folderTargets.includes('depth-16'))
})
