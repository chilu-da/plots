import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import worker from '../server/worker.ts'

test('ブラウザーとiOSの入口をログインせず取得できる', async () => {
  const html = readFileSync('index.html', 'utf8')
  const paths = [
    '/favicon.ico',
    '/apple-touch-icon.png',
    '/assets/brand/plot-tab-dark-v3.png',
    '/assets/brand/plot-tab-light-v3.png',
    '/assets/brand/plot-touch-light-v3.png',
    '/assets/brand/plot-favicon-v3.js',
  ]
  assert.match(
    html,
    /rel="icon" type="image\/png" sizes="64x64" href="\/assets\/brand\/plot-tab-dark-v3\.png"/,
  )
  assert.equal((html.match(/rel="icon"/g) || []).length, 1)
  assert.ok(html.includes('href="/apple-touch-icon.png?v=3"'))
  const fetched: string[] = []
  const env = {
    ASSETS: {
      fetch: (request: Request) => {
        const p = new URL(request.url).pathname
        fetched.push(p)
        return Promise.resolve(new Response(readFileSync('public' + p)))
      },
    },
  } as Parameters<typeof worker.fetch>[1]
  for (const path of paths) {
    const result = await worker.fetch(new Request('https://example.org' + path), env)
    assert.equal(result.status, 200)
    const data = Buffer.from(await result.arrayBuffer())
    assert.ok(data.length > 100)
    if (path.endsWith('.png')) {
      assert.equal(data.readUInt32BE(0), 0x89504e47)
      const dimensions = path.includes('plot-tab-') ? [64, 64] : [180, 180]
      assert.deepEqual([data.readUInt32BE(16), data.readUInt32BE(20)], dimensions)
    } else if (path.endsWith('.ico')) {
      assert.deepEqual([...data.subarray(0, 4)], [0, 0, 1, 0])
      assert.deepEqual(
        Array.from({ length: data.readUInt16LE(4) }, (_, i) => data[6 + i * 16]),
        [16, 32, 48],
      )
    }
  }
  assert.deepEqual(fetched, paths)
})
