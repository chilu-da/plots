import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { api } from '../server/api.ts'
import { database } from '../server/disk.ts'
import { commit, type Context } from '../server/store.ts'
import { uid, type Item } from '../shared/model.ts'
import { CompactEncrypt } from 'jose'
import { invalidatePublicCache } from '../server/public-cache.ts'
const base = 'http://localhost'
function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'plot-provider-'))
  const { db, raw } = database(dir)
  const original = globalThis.fetch
  t.after(() => {
    globalThis.fetch = original
    raw.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const key = Buffer.alloc(32, 9)
  const s: Context = {
    db,
    workspace: 'local',
    actor: 'admin-test',
    role: 'owner',
    keys: {
      INTEGRATION_KEY: key.toString('base64url'),
      GITHUB_LOGIN_CLIENT_ID: 'public-client',
      GITHUB_LOGIN_CLIENT_SECRET: 'test-secret',
      DRIVE_CLIENT_ID: 'test-drive',
      DRIVE_CLIENT_SECRET: 'never-to-client',
      DRIVE_TIER: 'standard',
      FIGMA_CLIENT_ID: 'test-figma',
      FIGMA_CLIENT_SECRET: 'test-only',
    },
  }
  const app = api(async () => s)
  const req = (path: string, data?: unknown) =>
    app.request(path, {
      method: data === undefined ? 'GET' : 'POST',
      body: data === undefined ? undefined : JSON.stringify(data),
      headers: { origin: base, 'x-projects': '1' },
    })
  async function credential(provider: string, value: unknown) {
    const secret = await new CompactEncrypt(
      new TextEncoder().encode(JSON.stringify({ workspace: s.workspace, provider, value })),
    )
      .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
      .encrypt(key)
    raw
      .prepare('INSERT OR REPLACE INTO credentials VALUES(?,?,?,?)')
      .run(s.workspace, provider, secret, 1)
  }
  async function target(provider: Item['provider'], target: string) {
    const project: Item = { kind: 'project', id: uid(), name: 'テスト' }
    await commit(s, { data: project, base: 0, op: uid() })
    const entry: Item = {
      kind: 'connection',
      id: uid(),
      project: project.id,
      provider,
      target,
      name: '接続A',
    }
    await commit(s, { data: entry, base: 0, op: uid() })
    return entry.id
  }
  return { s, raw, req, credential, target }
}
test('GitHubの個人OAuthはWorkspaceの所有者が別途許可。privateと書込を拒否し、ログインとは混同しない', async (t) => {
  const { s, req, target, raw } = setup(t)
  s.personal = true
  s.keys.ALLOW_ACTIONS = 'yes'
  const start = await req('/api/integrations/github', { action: 'connect' })
  assert.equal(start.status, 200)
  const url = new URL((await start.json()).url),
    state = url.searchParams.get('state')!
  assert.equal(url.searchParams.get('scope'), 'read:user')
  assert.equal(url.searchParams.get('redirect_uri'), base + '/auth/github/callback')
  assert.match(state, /^resource-/)
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
  let writes = 0
  globalThis.fetch = async (input, init) => {
    const u = new URL(String(input))
    if (u.host === 'github.com') {
      assert.equal(u.pathname, '/login/oauth/access_token')
      assert.ok(init?.body?.toString().includes('code_verifier='))
      return Response.json({ access_token: 'resource-test' })
    }
    assert.equal(u.host, 'api.github.com')
    if (init?.method && init.method !== 'GET') writes++
    if (u.pathname === '/user/repos')
      return Response.json([
        { full_name: 'hello/open', private: false },
        { full_name: 'hello/hidden', private: true },
      ])
    if (u.pathname === '/repos/hello/hidden') return Response.json({ private: true })
    if (u.pathname === '/repos/hello/open') return Response.json({ private: false })
    if (u.pathname === '/repos/hello/open/commits/' + 'c'.repeat(40))
      return Response.json({
        sha: 'c'.repeat(40),
        commit: { message: '変更\n\n詳細', author: { name: 'dev' } },
        files: [{ filename: 'src/app.ts' }],
      })
    throw Error(u.href)
  }
  const callback = '/api/integrations/github/callback?state=' + state + '&code=code'
  s.actor = 'other-owner'
  assert.match((await req(callback)).headers.get('location')!, /failed/)
  s.actor = 'admin-test'
  assert.match((await req(callback)).headers.get('location')!, /connected/)
  assert.match((await req(callback)).headers.get('location')!, /failed/)
  const sealed = raw.prepare('SELECT secret FROM credentials').get()?.secret
  assert.ok(!String(sealed).includes('resource-test'))
  assert.deepEqual(
    (await (await req('/api/resources/github')).json()).items.map((i: { target: string }) => i.target),
    ['hello/open'],
  )
  const hidden = await target('github', 'hello/hidden'),
    pub = await target('github', 'hello/open'),
    sha = 'c'.repeat(40)
  assert.equal((await req('/api/services/' + hidden + '/detail?kind=コミット&ref=' + sha)).status, 403)
  assert.equal(
    (
      await req('/api/services/' + pub + '/execute', {
        op: uid(),
        version: 1,
        action: 'merge',
        id: '1',
        sha,
        base: 'main',
        checks: 'none',
        confirmed: true,
      })
    ).status,
    403,
  )
  assert.equal(writes, 0)
  const detail = await (await req('/api/services/' + pub + '/detail?kind=コミット&ref=' + sha)).json()
  assert.deepEqual(detail.files, ['src/app.ts'])
  assert.equal(detail.body, '詳細')
  s.role = 'viewer'
  assert.equal((await req('/api/resources/github')).status, 403)
  s.role = 'owner'
  s.workspace = 'other'
  assert.equal((await req('/api/resources/github')).status, 409)
})
test('Figmaの公開OAuthは許可済みプロジェクトだけ。privateのチームモードはAPIで実名一覧', async (t) => {
  const { s, req, credential } = setup(t)
  s.keys.FIGMA_PROJECT_IDS = '125,126'
  await credential('figma', { token: 'fig', expires: Date.now() + 1000000 })
  globalThis.fetch = async (input) => {
    const u = new URL(String(input))
    if (u.pathname === '/v2/folders/125/meta') return Response.json({ id: '125', name: 'デザイン' })
    if (u.pathname === '/v2/folders/126/meta') return new Response(null, { status: 403 })
    assert.equal(u.href, 'https://api.figma.com/v2/teams/42/folders')
    return Response.json({ folders: [{ id: '669', name: 'アプリ' }] })
  }
  assert.deepEqual((await (await req('/api/resources/figma')).json()).items, [
    { name: 'デザイン', detail: 'Figmaプロジェクト', target: 'https://www.figma.com/files/project/125' },
  ])
  assert.deepEqual((await (await req('/api/resources/figma?cursor=2')).json()).items, [])
  s.keys.FIGMA_TEAM_IDS = '42'
  assert.equal((await (await req('/api/resources/figma')).json()).items[0].name, 'アプリ')
})
test('Drive候補、Google Pickerの機密分離、選択後の再認可確認', async (t) => {
  const { s, req, credential } = setup(t)
  await credential('drive', { refresh: 'refresh-test', identity: 'one' })
  s.keys.DRIVE_PICKER_API_KEY = 'public-referrer-restricted'
  s.keys.DRIVE_PROJECT_NUMBER = '456'
  const config = await (await req('/api/drive-picker/config')).json()
  assert.deepEqual(config, {
    apiKey: 'public-referrer-restricted',
    project: '456',
    clientId: 'test-drive',
  })
  globalThis.fetch = async (input, init) => {
    const u = new URL(String(input))
    if (u.href === 'https://oauth2.googleapis.com/token') {
      assert.match(String(init?.body), /refresh_token=refresh-test/)
      return Response.json({ access_token: 'scoped-drive', expires_in: 3600 })
    }
    if (u.pathname === '/drive/v3/files')
      return Response.json({
        files: [{ name: '設計', id: 'file1', mimeType: 'text/plain' }],
        nextPageToken: 'some-token',
      })
    if (u.pathname === '/drive/v3/files/file1')
      return Response.json({ id: 'file1', name: '設計', trashed: false, mimeType: 'text/plain' })
    if (u.pathname === '/drive/v3/files/foreign') return new Response(null, { status: 403 })
    throw Error(u.href)
  }
  assert.deepEqual(await (await req('/api/resources/drive')).json(), {
    items: [{ target: 'file1', name: '設計', detail: 'ファイル' }],
    next: 'some-token',
  })
  assert.equal((await (await req('/api/drive-picker/file/file1')).json()).name, '設計')
  assert.equal((await req('/api/drive-picker/file/foreign')).status, 403)
  s.keys.ALLOWED_TARGETS = 'drive:other'
  assert.equal((await req('/api/drive-picker/file/file1')).status, 403)
  assert.deepEqual((await (await req('/api/resources/drive')).json()).items, [])
  s.role = 'viewer'
  assert.equal((await req('/api/drive-picker/config')).status, 403)
})

test('Figmaの期限切れ資格はrefresh専用URLで一度だけ更新する', async (t) => {
  const { s, req, credential } = setup(t)
  s.keys.FIGMA_PROJECT_IDS = '125'
  await credential('figma', { token: 'expired', refresh: 'renew', expires: 1 })
  let refreshed = 0
  globalThis.fetch = async (input, init) => {
    const u = new URL(String(input))
    if (u.pathname === '/v1/oauth/refresh') {
      assert.equal(u.origin, 'https://api.figma.com')
      assert.equal(init?.method, 'POST')
      assert.equal(
        new Headers(init?.headers).get('authorization'),
        'Basic ' + btoa('test-figma:test-only'),
      )
      assert.equal(String(init?.body), 'refresh_token=renew')
      refreshed++
      return Response.json({ access_token: 'valid', expires_in: 3600 })
    }
    assert.equal(u.pathname, '/v2/folders/125/meta')
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer valid')
    return Response.json({ id: '125', name: '図面' })
  }
  for (let i = 0; i < 2; i++)
    assert.equal((await (await req('/api/resources/figma')).json()).items[0].name, '図面')
  assert.equal(refreshed, 1)
})

test('Cloudflare OAuthは正規の読み取りスコープとPKCEを使い、再デプロイを許可しない', async (t) => {
  const { s, req, raw, target } = setup(t)
  const account = 'a'.repeat(32)
  Object.assign(s.keys, {
    CLOUDFLARE_OAUTH_CLIENT_ID: 'test-client',
    CLOUDFLARE_OAUTH_CLIENT_SECRET: 'test-secret',
    CLOUDFLARE_OAUTH_ACCOUNT: account,
    ALLOW_ACTIONS: 'yes',
  })
  const start = await req('/api/integrations/cloudflare', { action: 'connect' })
  assert.equal(start.status, 200)
  const url = new URL((await start.json()).url)
  const state = url.searchParams.get('state')!
  assert.equal(url.origin + url.pathname, 'https://dash.cloudflare.com/oauth2/auth')
  assert.equal(url.searchParams.get('scope'), 'workers-scripts.metadata_read page.read offline_access')
  assert.equal(url.searchParams.get('client_id'), 'test-client')
  assert.equal(url.searchParams.get('client_secret'), null)
  assert.equal(url.searchParams.get('response_type'), 'code')
  assert.equal(url.searchParams.get('redirect_uri'), base + '/api/integrations/cloudflare/callback')
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
  assert.match(state, /^[A-Za-z0-9_-]{43}$/)
  const challenge = url.searchParams.get('code_challenge')
  let grants = 0,
    writes = 0
  const sha = 'b'.repeat(40)
  const cfBase = '/client/v4/accounts/' + account
  globalThis.fetch = async (input, init) => {
    const u = new URL(String(input))
    if (u.href === 'https://dash.cloudflare.com/oauth2/token') {
      assert.equal(init?.method, 'POST')
      const form = new URLSearchParams(String(init?.body))
      assert.equal(form.get('client_id'), 'test-client')
      assert.equal(form.get('client_secret'), 'test-secret')
      assert.equal(form.get('grant_type'), 'authorization_code')
      assert.equal(form.get('code'), 'test-code')
      assert.equal(form.get('redirect_uri'), base + '/api/integrations/cloudflare/callback')
      const verifier = form.get('code_verifier')!
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
      assert.equal(Buffer.from(digest).toString('base64url'), challenge)
      grants++
      return Response.json({
        access_token: 'test-read-token',
        refresh_token: 'test-refresh',
        expires_in: 3600,
      })
    }
    assert.equal(u.origin, 'https://api.cloudflare.com')
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test-read-token')
    if (init?.method && init.method !== 'GET') writes++
    if (u.pathname === cfBase + '/workers/scripts')
      return Response.json({ success: true, result: [{ id: 'example-worker' }] })
    if (u.pathname === cfBase + '/pages/projects')
      return Response.json({ success: true, result: [{ name: 'example-pages' }] })
    if (u.pathname === cfBase + '/pages/projects/example-pages/deployments')
      return Response.json({
        success: true,
        result: [
          {
            id: 'example-deploy',
            environment: 'production',
            deployment_trigger: { metadata: { commit_hash: sha } },
          },
        ],
      })
    throw Error(u.href)
  }
  const callback = '/api/integrations/cloudflare/callback?state=' + state + '&code=test-code'
  s.actor = 'unrelated-owner'
  assert.match((await req(callback)).headers.get('location')!, /failed/)
  s.actor = 'admin-test'
  assert.match((await req(callback)).headers.get('location')!, /connected/)
  assert.match((await req(callback)).headers.get('location')!, /failed/)
  assert.equal(grants, 1)
  const sealed = raw.prepare('SELECT secret FROM credentials WHERE provider=?').get('cloudflare')?.secret
  assert.ok(sealed)
  assert.ok(!String(sealed).includes('test-read-token'))
  assert.deepEqual(
    (await (await req('/api/resources/pages')).json()).items.map((i: { target: string }) => i.target),
    ['example-pages'],
  )
  assert.deepEqual(
    (await (await req('/api/resources/worker')).json()).items.map((i: { target: string }) => i.target),
    ['example-worker'],
  )
  const id = await target('pages', 'example-pages')
  const rows = await (await req('/api/services/' + id, {})).json()
  assert.equal(rows.length, 1)
  assert.equal(rows[0].action, undefined)
  const denied = await req('/api/services/' + id + '/execute', {
    op: uid(),
    version: 1,
    action: 'retry',
    id: 'example-deploy',
    sha,
    base: 'production',
    checks: '',
    confirmed: true,
  })
  assert.equal(denied.status, 403)
  assert.equal(writes, 0)
})

test('Pagesの候補を10件ずつ最大50件取得し、最終ページ・空ページで停止する', async (t) => {
  const { s, req, credential } = setup(t)
  const account = 'a'.repeat(32)
  Object.assign(s.keys, {
    CLOUDFLARE_OAUTH_CLIENT_ID: 'test-client',
    CLOUDFLARE_OAUTH_CLIENT_SECRET: 'test-only',
    CLOUDFLARE_OAUTH_ACCOUNT: account,
  })
  await credential('cloudflare', {
    token: 'test-read',
    refresh: 'test-refresh',
    expires: Date.now() + 3600000,
    account,
  })
  let total = 58
  let emptyPage = 0
  const visited: number[] = []
  let active = 0,
    peak = 0
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://api.cloudflare.com')
    assert.equal(url.pathname, '/client/v4/accounts/' + account + '/pages/projects')
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test-read')
    assert.equal(url.searchParams.get('per_page'), '10')
    const page = Number(url.searchParams.get('page'))
    visited.push(page)
    peak = Math.max(peak, ++active)
    await new Promise((resolve) => setTimeout(resolve, 80))
    active--
    const rows =
      page === emptyPage
        ? []
        : Array.from({ length: Math.min(10, Math.max(0, total - (page - 1) * 10)) }, (_, i) => ({
            name: 'project-' + ((page - 1) * 10 + i),
          }))
    return Response.json({
      success: true,
      result: rows,
      result_info: { total_pages: Math.ceil(total / 10) },
    })
  }
  const list = async (cursor?: string) =>
    (await req('/api/resources/pages' + (cursor ? '?cursor=' + cursor : ''))).json()
  const started = performance.now()
  const first = await list()
  console.log(
    'Fixture Pages: ' + Math.round(performance.now() - started) + 'ms; peak concurrent requests ' + peak,
  )
  assert.equal(peak, 4)
  assert.equal(first.items.length, 50)
  assert.equal(first.next, '6')
  assert.deepEqual(visited, [1, 2, 3, 4, 5])
  const last = await list(first.next)
  assert.equal(last.items.length, 8)
  assert.equal(last.items[0].target, 'project-50')
  assert.equal(last.next, undefined)
  assert.deepEqual(visited, [1, 2, 3, 4, 5, 6])
  visited.length = 0
  total = 100
  emptyPage = 2
  const incomplete = await list()
  assert.equal(incomplete.items.length, 10)
  assert.equal(incomplete.next, undefined)
  assert.deepEqual(visited, [1, 2, 3, 4, 5])
  visited.length = 0
  emptyPage = 1
  assert.deepEqual(await list(), { items: [] })
  assert.deepEqual(visited, [1])
  visited.length = 0
  emptyPage = 0
  total = 20000
  const bounded = await list('999')
  assert.equal(bounded.items.length, 20)
  assert.equal(bounded.next, undefined)
  assert.deepEqual(visited, [999, 1000])
})

test('Driveプレビューは追加権限なし。形式、大きさ、ファイルの閲覧権限を表示直前に検査する', async (t) => {
  const { s, req, credential, target } = setup(t)
  await credential('drive', { refresh: 'test-refresh', identity: 'one' })
  const connection = await target('drive', 'drive-fixture01')
  let mime = 'application/vnd.google-apps.document',
    allowed = true,
    bytes = 0
  globalThis.fetch = async (input, init) => {
    const u = new URL(String(input))
    if (u.href === 'https://oauth2.googleapis.com/token')
      return Response.json({ access_token: 'scope-drive', expires_in: 3600 })
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer scope-drive')
    assert.equal(u.hostname, 'www.googleapis.com')
    if (u.searchParams.has('fields'))
      return Response.json({
        id: 'drive-fixture01',
        trashed: false,
        mimeType: mime,
        capabilities: { canDownload: allowed },
      })
    bytes++
    if (mime === 'application/vnd.google-apps.document') {
      assert.equal(u.pathname, '/drive/v3/files/drive-fixture01/export')
      assert.equal(u.searchParams.get('mimeType'), 'text/plain')
    } else assert.equal(u.searchParams.get('alt'), 'media')
    return new Response(bytes > 1 ? 'A'.repeat(1024 * 1024 + 1) : '打ち合わせメモ')
  }
  const read = () => req('/api/services/' + connection + '/drive-preview')
  const first = await read()
  assert.equal(first.status, 200)
  assert.equal(first.headers.get('x-plot-preview-type'), 'text/plain')
  assert.equal(await first.text(), '打ち合わせメモ')
  mime = 'application/pdf'
  assert.equal((await read()).status, 204)
  mime = 'text/plain'
  allowed = false
  assert.equal((await read()).status, 403)
  assert.equal(bytes, 1)
  allowed = true
  assert.equal((await read()).status, 413)
  s.role = 'viewer'
  assert.equal((await read()).status, 403)
  s.role = 'owner'
  s.workspace = 'separate-workspace'
  assert.equal((await read()).status, 404)
})

test('公開GitHub一覧の再訪、候補ETag、並行取得、権限・認証・版・TTL失効を測定', async (t) => {
  const { s, raw, req, credential, target } = setup(t)
  await credential('github', { token: 'test-only', publicGithub: true })
  const id = await target('github', 'fixture/plot')
  const list = () => req('/api/services/' + id, { kind: 'PR' })
  const candidates = () => req('/api/resources/github')
  let repos = 0,
    details = 0,
    candidateCalls = 0,
    wasConditional = 0
  let privateRepo = false,
    revoked = false
  const sha = 'e'.repeat(40)
  globalThis.fetch = async (input, init) => {
    const u = new URL(String(input))
    const headers = new Headers(init?.headers)
    if (u.pathname === '/user/repos') {
      candidateCalls++
      if (revoked) return new Response(null, { status: 401 })
      if (headers.get('if-none-match') === 'fixture-etag') {
        wasConditional++
        await new Promise((r) => setTimeout(r, 10))
        return new Response(null, { status: 304 })
      }
      await new Promise((r) => setTimeout(r, 80))
      return Response.json(
        [
          { full_name: 'fixture/plot', private: false },
          { full_name: 'fixture/private', private: true },
        ],
        { headers: { etag: 'fixture-etag' } },
      )
    }
    if (u.pathname === '/repos/fixture/plot') {
      repos++
      await new Promise((r) => setTimeout(r, 80))
      return revoked ? new Response(null, { status: 401 }) : Response.json({ private: privateRepo })
    }
    if (u.pathname === '/repos/fixture/plot/pulls') {
      details++
      await new Promise((r) => setTimeout(r, 80))
      return Response.json([
        { number: 1, title: 'PR', state: 'open', head: { sha, ref: 'topic' }, base: { ref: 'main' } },
      ])
    }
    throw Error(u.href)
  }
  async function measured(request: () => Promise<Response> | Response) {
    const start = performance.now()
    const res = await request()
    assert.equal(res.status, 200)
    return { elapsed: Math.round(performance.now() - start), data: await res.json() }
  }
  const cold = await measured(list)
  const warm = await measured(list)
  assert.deepEqual(cold.data, warm.data)
  assert.equal(repos, 2) // Visibility and credential checked on every request.
  assert.equal(details, 1)
  const candidatesCold = await measured(candidates)
  const candidatesWarm = await measured(candidates)
  assert.deepEqual(candidatesCold.data, candidatesWarm.data)
  assert.deepEqual(
    candidatesWarm.data.items.map((x: { target: string }) => x.target),
    ['fixture/plot'],
  )
  assert.equal(wasConditional, 1)
  console.log(
    'GitHub public cold/warm fixture ms: ' +
      JSON.stringify({
        list: [cold.elapsed, warm.elapsed],
        candidates: [candidatesCold.elapsed, candidatesWarm.elapsed],
      }),
  )
  invalidatePublicCache(s.workspace)
  await Promise.all([list(), list(), list()])
  assert.equal(details, 2) // Concurrent reads share one data fetch, never authorization.
  s.actor = 'other-owner'
  await measured(list)
  assert.equal(details, 3)
  s.actor = 'admin-test'
  raw.prepare('UPDATE replica SET generation=? WHERE id=1').run('new-generation')
  await measured(list)
  assert.equal(details, 4)
  // Role, repo visibility and revoked credentials cannot disclose cached content.
  s.role = 'viewer'
  assert.equal((await list()).status, 403)
  s.role = 'owner'
  privateRepo = true
  assert.equal((await list()).status, 403)
  privateRepo = false
  revoked = true
  assert.equal((await list()).status, 403)
  assert.equal((await candidates()).status, 502)
  revoked = false
  const now = Date.now
  Date.now = () => now() + 16_000
  try {
    await measured(list)
  } finally {
    Date.now = now
  }
  assert.equal(details, 5)
  // Credential replacement, even with the same OAuth token, cannot reuse old data.
  await credential('github', { token: 'test-only', publicGithub: true })
  await measured(list)
  assert.equal(details, 6)
  await req('/api/integrations/github', { action: 'disconnect' })
  assert.equal((await list()).status, 503)
  assert.equal((await candidates()).status, 409)
})
