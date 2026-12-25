import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import worker from '../server/worker.ts'

test('ブラウザーとiOSの入口をログインせず取得できる', async () => {
  const html = readFileSync('index.html', 'utf8')
  const paths = ['/favicon.ico', '/assets/brand/plot-favicon.svg', '/apple-touch-icon.png']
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
    assert.ok(html.includes('href="' + path + '"'))
    const result = await worker.fetch(new Request('https://example.org' + path), env)
    assert.equal(result.status, 200)
    const data = Buffer.from(await result.arrayBuffer())
    assert.ok(data.length > 100)
    if (path.endsWith('.png')) {
      assert.equal(data.readUInt32BE(0), 0x89504e47)
      assert.deepEqual([data.readUInt32BE(16), data.readUInt32BE(20)], [180, 180])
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
