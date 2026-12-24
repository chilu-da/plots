import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gigafileURL, linkedGigafileFile } from '../shared/gigafile.ts'
import { schema, uid } from '../shared/model.ts'
import { gigafileMetadata } from '../server/gigafile.ts'

const url = 'https://123.gigafile.nu/1227-0123456789abcdef'
test('ギガファイル便の共有URLだけを登録し、実ファイルを必要としない', () => {
  assert.equal(gigafileURL(' ' + url + '/?tracking=1#top '), url)
  for (const invalid of [
    'https://gigafile.nu/',
    'https://abc.gigafile.nu/1227-0123456789abcdef',
    'https://123.gigafile.nu.evil.test/1227-0123456789abcdef',
    'https://123.gigafile.nu:8443/1227-0123456789abcdef',
    'https://user@123.gigafile.nu/1227-0123456789abcdef',
    'https://123.gigafile.nu/download.php?file=123',
    'http://123.gigafile.nu/1227-0123456789abcdef',
    'https://127.0.0.1/1227-0123456789abcdef',
  ])
    assert.equal(gigafileURL(invalid), undefined, invalid)
  const item = { id: uid(), kind: 'file', name: '資料.zip', url }
  assert.equal(linkedGigafileFile(item), true)
  assert.equal(schema.safeParse(item).success, true)
  assert.equal(schema.safeParse({ ...item, bytes: 0 }).success, false)
  assert.equal(schema.safeParse({ ...item, mime: 'text/plain' }).success, false)
  assert.equal(schema.safeParse({ ...item, url: 'https://example.com/' }).success, false)
})
test('共有ページのHTMLだけを取得し、ファイル名を安全に表示する', async () => {
  let requests = 0
  const result = await gigafileMetadata(url, async (input, init) => {
    requests++
    assert.equal(input, url)
    assert.equal(init?.redirect, 'manual')
    assert.equal(new Headers(init?.headers).get('accept'), 'text/html')
    return new Response('<span id="dl">資料&amp;メモ.zip</span>', {
      headers: { 'content-type': 'text/html; charset=utf-8' },
    })
  })
  assert.deepEqual(result, { url, name: '資料&メモ.zip' })
  assert.equal(requests, 1)
  await assert.rejects(
    gigafileMetadata('https://example.com/', async () => {
      throw Error('must not fetch')
    }),
    { status: 400 },
  )
  await assert.rejects(
    gigafileMetadata(url, async () => new Response(null, { status: 410 })),
    { status: 404 },
  )
  const fallback = await gigafileMetadata(url, async () => new Response(null, { status: 302 }))
  assert.equal(fallback.url, url)
  assert.ok(fallback.name)
})
