import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  containsText,
  isTextDocument,
  maxTextBytes,
  searchableText,
  textMatches,
} from '../src/text-search.ts'

const file = {
  kind: 'file' as const,
  name: '文書.MD',
  mime: 'application/octet-stream',
  hash: 'hash',
  bytes: 20,
}
test('TXT and Markdown are recognized by extension even when the MIME type is generic', () => {
  assert.equal(searchableText(file), true)
  assert.equal(searchableText({ ...file, name: '文書.txt', mime: '' }), true)
  assert.equal(searchableText({ ...file, name: 'document', mime: 'text/markdown; charset=utf-8' }), true)
  assert.equal(searchableText({ ...file, name: '画像.png' }), true)
  assert.equal(searchableText({ ...file, name: '画像.jpeg' }), true)
  assert.equal(searchableText({ ...file, name: 'PDF.PDF' }), true)
  assert.equal(searchableText({ ...file, name: '画像.gif' }), false)
  assert.equal(isTextDocument({ ...file, hash: undefined }), false)
  assert.equal(searchableText({ ...file, bytes: maxTextBytes }), true)
  assert.equal(searchableText({ ...file, bytes: maxTextBytes + 1 }), false)
})
test('body search finds Japanese, normalized full-width characters and literal special characters', () => {
  assert.equal(containsText('本文：ＡＢＣ / 一致。', ' abc '), true)
  assert.equal(containsText('更新：情報 [A+B]', '[a+b]'), true)
  assert.equal(containsText('本文：一致。', '不一致'), false)
  assert.equal(containsText('some text', ' '), false)
})
test('highlight offsets refer to the original unchanged document', () => {
  const text = '前：ＡＢＣ abc CAFÉ cafe\u0301。'
  const matches = textMatches(text, 'abc')
  assert.deepEqual(
    matches.map((m) => text.slice(m.start, m.end)),
    ['ＡＢＣ', 'abc'],
  )
  assert.deepEqual(
    textMatches(text, 'café').map((m) => text.slice(m.start, m.end)),
    ['CAFÉ', 'cafe\u0301'],
  )
  assert.deepEqual(textMatches('aﬃb', 'ffi'), [{ start: 1, end: 2 }])
  assert.deepEqual(textMatches('abc', 'absent'), [])
})
