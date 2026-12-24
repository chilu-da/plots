import { test } from 'node:test'
import assert from 'node:assert/strict'
import { schema, uid } from '../shared/model.ts'
test('プロジェクト外観は旧データ互換で、アイコン名とHEXを検証する', () => {
  const project = { id: uid(), kind: 'project', name: '既存' }
  assert.equal(schema.safeParse(project).success, true)
  assert.equal(
    schema.safeParse({ ...project, projectIcon: 'Rocket', projectColor: '#AABBCC' }).success,
    true,
  )
  assert.equal(schema.safeParse({ ...project, projectColor: 'red' }).success, false)
  assert.equal(schema.safeParse({ ...project, projectIcon: '<svg>' }).success, false)
  assert.equal(schema.safeParse({ ...project, kind: 'task', projectColor: '#AABBCC' }).success, false)
})
