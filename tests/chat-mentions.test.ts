import { test } from 'node:test'
import assert from 'node:assert/strict'
import { insertReference, mentionQuery, rebaseReferences } from '../src/chat-mentions.ts'

test('入力位置の@を検出して、人名や項目名の表示とIDを保持する', () => {
  const p = { kind: 'person', id: 'person1', name: '田中 太郎' } as const
  const item = { kind: 'item', id: 'note1', name: '議事 メモ' } as const
  const first = insertReference('確認＠田', [], mentionQuery('確認＠田', 4, [])!, p)
  assert.equal(first.body, '確認@田中 太郎 ')
  assert.equal(first.refs[0].id, 'person1')
  assert.equal(mentionQuery(first.body, first.caret, first.refs), undefined)
  const next = first.body + '@議事'
  const second = insertReference(next, first.refs, mentionQuery(next, next.length, first.refs)!, item)
  assert.equal(second.body, '確認@田中 太郎 @議事 メモ ')
  assert.deepEqual(
    second.refs.map((r) => r.id),
    ['person1', 'note1'],
  )
  const prefix = '先頭 '
  const shifted = rebaseReferences(second.body, prefix + second.body, second.refs)
  assert.equal(shifted[0].start, first.refs[0].start + prefix.length)
  assert.deepEqual(
    rebaseReferences(second.body, second.body.replace('@田中 太郎 ', ''), second.refs).map((r) => r.id),
    ['note1'],
  )
  assert.deepEqual(
    rebaseReferences(second.body, second.body.replace('議事', '別名'), second.refs).map((r) => r.id),
    ['person1'],
  )
})
