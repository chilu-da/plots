import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CompactEncrypt } from 'jose'
import { api } from '../server/api.ts'
import { database } from '../server/disk.ts'
import { commit, type Context } from '../server/store.ts'
import { invalidatePublicCache } from '../server/public-cache.ts'
import { uid, type Item } from '../shared/model.ts'
const base = 'http://localhost'
async function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'plot-github-cache-'))
  const { db, raw } = database(dir)
  const original = globalThis.fetch
  t.after(() => {
    invalidatePublicCache()
    globalThis.fetch = original
    raw.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const key = Buffer.alloc(32, 7)
  const s: Context = {
    db,
    workspace: 'local',
    actor: 'owner-a',
    role: 'owner',
    keys: {
      INTEGRATION_KEY: key.toString('base64url'),
      GITHUB_LOGIN_CLIENT_ID: 'fake-client',
      GITHUB_LOGIN_CLIENT_SECRET: 'fake-secret',
    },
  }
  async function credential(token = 'public-a') {
    const secret = await new CompactEncrypt(
      new TextEncoder().encode(
        JSON.stringify({
          workspace: s.workspace,
          provider: 'github',
          value: { token, publicGithub: true },
        }),
      ),
    )
      .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
      .encrypt(key)
    raw
      .prepare('INSERT OR REPLACE INTO credentials VALUES(?,?,?,?)')
      .run(s.workspace, 'github', secret, 1)
  }
  await credential()
  const project: Item = { kind: 'project', id: uid(), name: 'Synthetic workspace' }
  const connection: Item = {
    kind: 'connection',
    id: uid(),
    project: project.id,
    provider: 'github',
    target: 'test/public',
    name: 'Test repo',
  }
  await commit(s, { data: project, base: 0, op: uid() })
  await commit(s, { data: connection, base: 0, op: uid() })
  const app = api(async () => s)
  const request = (path: string, data?: unknown) =>
    app.request(path, {
      method: data === undefined ? 'GET' : 'POST',
      body: data === undefined ? undefined : JSON.stringify(data),
      headers: { origin: base, 'x-projects': '1' },
    })
  return {
    s,
    raw,
    credential,
    request,
    connection,
    list: (kind: string) => request('/api/services/' + connection.id, { kind }),
  }
}
test('選択したGitHub一覧だけ読み、有効なETagのみ現在の認可後に再利用する', async (t) => {
  const f = await fixture(t)
  const hits: { path: string; etag: string | null }[] = []
  let visible = true,
    listDenied = false,
    candidateDenied = false
  const root = '/repos/test/public'
  const head = { sha: 'a'.repeat(40), ref: 'branch' }
  const pull = { number: 4, title: 'Test', state: 'open', head, base: { ref: 'main' } }
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://api.github.com')
    const etag = new Headers(init?.headers).get('If-None-Match')
    hits.push({ path: url.pathname, etag })
    if (url.pathname === root) return Response.json({ private: !visible })
    if (url.pathname === '/user/repos') {
      if (candidateDenied) return new Response(null, { status: 401 })
      if (etag) return new Response(null, { status: 304 })
      return Response.json(
        [
          { full_name: 'test/public', private: false },
          { full_name: 'test/private', private: true },
        ],
        { headers: { etag: '"candidate-1"' } },
      )
    }
    if (url.pathname === root + '/pulls') {
      if (listDenied) return new Response(null, { status: 403 })
      if (etag) return new Response(null, { status: 304 })
      return Response.json([pull], { headers: { etag: '"pull-1"' } })
    }
    if (url.pathname === root + '/issues') return Response.json([], { headers: { etag: '"issue-1"' } })
    if (url.pathname === root + '/branches')
      return Response.json([{ name: 'main', commit: head }], { headers: { etag: '"branch-1"' } })
    if (url.pathname === root + '/commits')
      return Response.json(
        [{ sha: head.sha, commit: { message: 'commit', author: { date: '2026-12-25' } } }],
        { headers: { etag: '"commit-1"' } },
      )
    if (url.pathname === root + '/pulls/4') return Response.json(pull)
    if (url.pathname.endsWith('/check-runs')) return Response.json({ check_runs: [] })
    if (url.pathname.endsWith('/reviews')) return Response.json([])
    throw Error('unexpected synthetic URL ' + url.pathname)
  }
  const first = await f.list('PR')
  assert.equal(first.status, 200)
  const firstRows = await first.json()
  assert.deepEqual(hits, [
    { path: root, etag: null },
    { path: root + '/pulls', etag: null },
  ])
  hits.length = 0
  assert.deepEqual(await (await f.list('PR')).json(), firstRows)
  assert.deepEqual(hits, [
    { path: root, etag: null },
    { path: root + '/pulls', etag: '"pull-1"' },
  ])
  for (const [kind, path] of [
    ['Issue', '/issues'],
    ['ブランチ', '/branches'],
    ['コミット', '/commits'],
  ]) {
    hits.length = 0
    assert.equal((await f.list(kind)).status, 200)
    assert.deepEqual(
      hits.map((h) => h.path),
      [root, root + path],
    )
    assert.equal(hits[1].etag, null)
  }
  hits.length = 0
  const detail = '/api/services/' + f.connection.id + '/detail?kind=PR&ref=4'
  assert.equal((await f.request(detail)).status, 200)
  assert.equal(
    hits.filter((h) => h.path.endsWith('/reviews') || h.path.endsWith('/check-runs')).length,
    2,
  )
  assert.ok(hits.every((h) => h.etag === null))
  hits.length = 0
  const candidate = '/api/resources/github'
  const expected = ['test/public']
  assert.deepEqual(
    (await (await f.request(candidate)).json()).items.map((x: { target: string }) => x.target),
    expected,
  )
  assert.deepEqual(
    (await (await f.request(candidate)).json()).items.map((x: { target: string }) => x.target),
    expected,
  )
  assert.deepEqual(
    hits.map((h) => h.etag),
    [null, '"candidate-1"'],
  )
  candidateDenied = true
  assert.equal((await f.request(candidate)).status, 403)
  candidateDenied = false
  assert.equal((await f.request(candidate)).status, 200)
  assert.equal(hits.at(-1)?.etag, null)
  // Proven visibility loss invalidates other public listings in this workspace too.
  assert.equal((await f.list('PR')).status, 200)
  visible = false
  assert.equal((await f.list('PR')).status, 403)
  visible = true
  assert.equal((await f.list('PR')).status, 200)
  assert.equal(hits.at(-1)?.etag, null)
  listDenied = true
  assert.equal((await f.list('PR')).status, 403)
  listDenied = false
  assert.equal((await f.list('PR')).status, 200)
  assert.equal(hits.at(-1)?.etag, null)
  // A non-HTTP authorization change bypasses any stale ETag.
  f.s.actor = 'owner-b'
  assert.equal((await f.list('PR')).status, 200)
  assert.equal(hits.at(-1)?.etag, null)
  f.s.role = 'viewer'
  assert.equal((await f.list('PR')).status, 403)
  f.s.role = 'owner'
  assert.equal((await f.list('PR')).status, 200)
  assert.equal(hits.at(-1)?.etag, null)
  f.raw.exec('UPDATE replica SET generation=lower(hex(randomblob(16))) WHERE id=1')
  assert.equal((await f.list('PR')).status, 200)
  assert.equal(hits.at(-1)?.etag, null)
  await f.credential('public-b')
  assert.equal((await f.list('PR')).status, 200)
  assert.equal(hits.at(-1)?.etag, null)
  await commit(f.s, { data: { ...f.connection, name: 'Changed' }, base: 1, op: uid() })
  assert.equal((await f.list('PR')).status, 200)
  assert.equal(hits.at(-1)?.etag, null)
  f.s.keys.ALLOWED_TARGETS = 'github:test/public'
  assert.equal((await f.list('PR')).status, 200)
  assert.equal(hits.at(-1)?.etag, null)
  f.s.keys.ALLOWED_TARGETS = 'github:test/other'
  assert.equal((await f.list('PR')).status, 403)
  f.s.keys.ALLOWED_TARGETS = 'github:test/public'
  assert.equal((await f.list('PR')).status, 200)
  assert.equal(hits.at(-1)?.etag, null)
  assert.equal((await f.request('/api/integrations/github', { action: 'disconnect' })).status, 200)
  assert.equal((await f.request(candidate)).status, 409)
  // Explicit private/legacy credential path never sends a conditional validator.
  f.s.keys.GITHUB_TOKEN = 'legacy-synthetic'
  for (let i = 0; i < 2; i++) {
    assert.equal((await f.list('PR')).status, 200)
    assert.equal(hits.at(-1)?.etag, null)
  }
})
test('同時に再検証中でも権限喪失や資格情報変更を検出したら旧一覧を返さない', async (t) => {
  const f = await fixture(t)
  const etags: (string | null)[] = []
  let visible = true,
    hold = false,
    rotate = false
  let entered = () => {},
    release = () => {}
  let waitFor = Promise.resolve()
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input))
    if (url.pathname === '/repos/test/public') return Response.json({ private: !visible })
    assert.equal(url.pathname, '/repos/test/public/pulls')
    const etag = new Headers(init?.headers).get('If-None-Match')
    etags.push(etag)
    if (hold) {
      entered()
      await waitFor
    }
    if (rotate) await f.credential('rotated')
    return etag
      ? new Response(null, { status: 304 })
      : Response.json([], { headers: { etag: '"test-1"' } })
  }
  assert.equal((await f.list('PR')).status, 200)
  hold = true
  waitFor = new Promise<void>((resolve) => {
    release = resolve
  })
  const began = new Promise<void>((resolve) => {
    entered = resolve
  })
  const waiting = f.list('PR')
  await began
  visible = false
  assert.equal((await f.list('PR')).status, 403)
  release()
  assert.equal((await waiting).status, 409)
  hold = false
  visible = true
  assert.equal((await f.list('PR')).status, 200)
  assert.equal(etags.at(-1), null)
  rotate = true
  assert.equal((await f.list('PR')).status, 409)
  rotate = false
  assert.equal((await f.list('PR')).status, 200)
  assert.equal(etags.at(-1), null)
})
