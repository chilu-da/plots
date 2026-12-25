import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry } from '../shared/model'
import { sortTasks, taskSortFromString } from '../src/task-sort.ts'

const base = { kind: 'task', version: 1, modified: 0 } as const
const rows: Entry[] = [
  {
    ...base,
    id: 'c',
    name: '作業10',
    state: '完了',
    priority: '高',
    due: '2027-02-03',
    assignee: '担当10',
  },
  {
    ...base,
    id: 'a',
    name: '作業2',
    state: '未着手',
    priority: '低',
    due: '2026-12-31',
    assignee: '担当2',
  },
  {
    ...base,
    id: 'b',
    name: '作業3',
    state: '進行中',
    priority: '中',
    due: '2027-01-01',
    assignee: '担当3',
  },
  {
    ...base,
    id: 'd',
    name: '作業3',
    state: '進行中',
    priority: '中',
    due: '2027-01-01',
    assignee: '担当3',
  },
  { ...base, id: 'e', name: '作業11', state: '保留', assignee: '  ' },
  { ...base, id: 'f', name: '作業12' },
]
const ids = (items: Entry[]) => items.map((i) => i.id).join('')
test('初期順維持、数値の自然順、同値の安定性', () => {
  assert.equal(sortTasks(rows), rows)
  assert.equal(ids(sortTasks(rows, { key: 'name', direction: 'ascending' })), 'abdcef')
  assert.equal(ids(sortTasks(rows, { key: 'name', direction: 'descending' })), 'fecbda')
  assert.equal(ids(rows), 'cabdef')
})
test('期日・状態・優先度・担当者を比較し、空欄は両方向で末尾にする', () => {
  for (const key of ['priority', 'due', 'assignee'] as const) {
    assert.equal(ids(sortTasks(rows, { key, direction: 'ascending' })), 'abdcef')
    assert.equal(ids(sortTasks(rows, { key, direction: 'descending' })), 'cbdaef')
  }
  assert.equal(ids(sortTasks(rows, { key: 'state', direction: 'ascending' })), 'abdecf')
  assert.equal(ids(sortTasks(rows, { key: 'state', direction: 'descending' })), 'cebdaf')
})
test('保存されたソート指定を検証して、不明な値は初期順に戻す', () => {
  assert.deepEqual(taskSortFromString('state:ascending'), { key: 'state', direction: 'ascending' })
  for (const value of ['', 'foo:ascending', 'due:foo', 'due:ascending:unexpected']) {
    assert.equal(taskSortFromString(value), undefined)
  }
})
