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
test('Figma inventory fetches complete local component definitions lazily, excludes references; revoked access never serves a cache', async (t) => {
  const { req, credential, target, s, raw } = setup(t)
  await credential('figma', { token: 'fig', expires: Date.now() + 1000000 })
  const id = await target('figma', 'https://www.figma.com/design/fileA/Design')
  const path = '/api/services/' + id
  let full = 0,
    shallow = 0,
    revoked = false,
    big = false
  globalThis.fetch = async (input, init) => {
    const u = new URL(String(input))
    assert.equal(u.href.startsWith('https://api.figma.com/v1/files/fileA'), true)
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fig')
    if (revoked) return new Response('', { status: 403 })
    if (big)
      return new Response('oversized', { headers: { 'content-length': String(17 * 1024 * 1024) } })
    const component = (id: string, name: string, type = 'COMPONENT') => ({ id, name, type })
    const nested = {
      id: '1:3',
      type: 'GROUP',
      children: [
        component('1:4', '未使用'),
        component('1:5', '外部'),
        { ...component('1:6', 'バリエーション', 'COMPONENT_SET'), children: [component('1:7', '大')] },
      ],
    }
    if (u.searchParams.has('depth')) shallow++
    else full++
    return Response.json({
      name: 'デザイン',
      components: { '1:5': { remote: true }, '9:99': { remote: false } },
      document: {
        id: '0:0',
        type: 'DOCUMENT',
        children: [
          {
            id: '1:1',
            type: 'CANVAS',
            children: [
              {
                id: '1:2',
                type: 'FRAME',
                children: u.searchParams.has('depth')
                  ? []
                  : [nested, { id: '2:1', type: 'INSTANCE', children: [component('2:2', '参照')] }],
              },
            ],
          },
        ],
      },
    })
  }
  assert.equal((await req(path + '/figma-tree?file=fileA')).status, 200)
  assert.equal(shallow, 1)
  assert.equal(full, 0)
  const inventory = await (await req(path + '/figma-components?file=fileA')).json()
  assert.deepEqual(
    inventory.components.map((x: { id: string }) => x.id),
    ['1:4', '1:6', '1:7'],
  )
  assert.equal(full, 1)
  assert.equal((await req(path + '/figma-components?file=unlinked')).status, 404)
  revoked = true
  assert.equal((await req(path + '/figma-components?file=fileA')).status, 403)
  assert.equal((await req(path + '/figma-tree?file=fileA')).status, 403)
  revoked = false
  big = true
  assert.equal((await req(path + '/figma-components?file=fileA')).status, 413)
  s.role = 'editor'
  assert.equal((await req(path + '/figma-components?file=fileA')).status, 403)
  s.role = 'owner'
  raw.prepare('DELETE FROM credentials WHERE workspace=? AND provider=?').run(s.workspace, 'figma')
  assert.equal((await req(path + '/figma-components?file=fileA')).status, 409)
})
test('Figma folder membership must be verified on every request; moved keys cannot bypass the owner target', async (t) => {
  const { req, credential, target } = setup(t)
  await credential('figma', { token: 'fig', expires: Date.now() + 1000000 })
  const id = await target('figma', 'https://www.figma.com/files/project/125')
  let moved = false
  globalThis.fetch = async (input) => {
    const u = new URL(String(input))
    if (u.pathname === '/v2/folders/125/files')
      return Response.json({ files: moved ? [] : [{ key: 'fileA' }] })
    assert.equal(u.pathname, '/v1/files/fileA')
    return Response.json({ document: { id: '0:0', type: 'DOCUMENT', children: [] } })
  }
  const path = '/api/services/' + id + '/figma-components?file=fileA'
  assert.equal((await req(path)).status, 200)
  moved = true
  assert.equal((await req(path)).status, 404)
})
test('Drive preview uses authorized linked IDs, exports Docs and first Sheets CSV, rejects unsupported and inaccessible content', async (t) => {
  const { req, credential, target, s } = setup(t)
  await credential('drive', { token: 'drive-token', expires: Date.now() + 1000000 })
  const id = await target('drive', 'file-id-0001')
  let mime = 'text/html',
    canDownload = true,
    revoked = false,
    bodyRead = 0,
    big = false,
    last = ''
  globalThis.fetch = async (input, init) => {
    const u = new URL(String(input))
    assert.equal(u.origin, 'https://www.googleapis.com')
    assert.ok(u.pathname.startsWith('/drive/v3/files/file-id-0001'))
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer drive-token')
    if (revoked) return new Response('', { status: 403 })
    if (u.searchParams.has('fields'))
      return Response.json({ id: 'file-id-0001', mimeType: mime, capabilities: { canDownload } })
    bodyRead++
    last = u.href
    return new Response('<script>test</script>', {
      headers: big ? { 'content-length': String(2 * 1024 * 1024) } : {},
    })
  }
  const path = '/api/services/' + id + '/drive-preview?file=other'
  let res = await req(path)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-type'), 'application/octet-stream')
  assert.match(res.headers.get('content-security-policy')!, /sandbox/)
  assert.equal(await res.text(), '<script>test</script>')
  mime = 'application/vnd.google-apps.document'
  res = await req(path)
  assert.equal(res.status, 200)
  assert.ok(last.endsWith('/export?mimeType=text%2Fplain'))
  mime = 'application/vnd.google-apps.spreadsheet'
  res = await req(path)
  assert.equal(res.headers.get('X-Plot-Preview-Format'), 'first-sheet-csv')
  assert.ok(last.endsWith('/export?mimeType=text%2Fcsv'))
  mime = 'application/pdf'
  res = await req(path)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('X-Plot-Preview-Type'), 'application/pdf')
  assert.equal(res.headers.get('content-type'), 'application/octet-stream')
  assert.ok(last.includes('alt=media'))
  mime = 'application/zip'
  const before = bodyRead
  assert.equal((await req(path)).status, 204)
  assert.equal(bodyRead, before)
  mime = 'text/plain'
  canDownload = false
  assert.equal((await req(path)).status, 403)
  assert.equal(bodyRead, before)
  canDownload = true
  big = true
  assert.equal((await req(path)).status, 413)
  big = false
  revoked = true
  assert.equal((await req(path)).status, 403)
  revoked = false
  s.role = 'editor'
  assert.equal((await req(path)).status, 403)
  s.role = 'owner'
  s.workspace = 'other'
  assert.equal((await req(path)).status, 404)
})
test('Drive file-list previews require an owner and a visible file in that workspace; deleted ancestor blocks reading', async (t) => {
  const { req, credential, s } = setup(t)
  await credential('drive', { token: 'drive-token', expires: Date.now() + 1000000 })
  const project = { kind: 'project', id: uid(), name: 'P' } as const
  await commit(s, { op: uid(), base: 0, data: project })
  const folder = { kind: 'folder', id: uid(), name: 'F', project: project.id } as const
  await commit(s, { op: uid(), base: 0, data: folder })
  const file = {
    kind: 'file',
    id: uid(),
    name: 'D',
    provider: 'drive',
    target: 'file-id-0001',
    url: 'https://drive.google.com/open?id=file-id-0001',
    project: project.id,
    parent: folder.id,
  } as const
  await commit(s, { op: uid(), base: 0, data: file })
  let hits = 0
  globalThis.fetch = async (input) => {
    hits++
    return new URL(String(input)).searchParams.has('fields')
      ? Response.json({ id: file.target, mimeType: 'text/plain', capabilities: { canDownload: true } })
      : new Response('test')
  }
  const path = '/api/files/' + file.id + '/drive-preview'
  assert.equal(await (await req(path)).text(), 'test')
  assert.equal(hits, 2)
  s.role = 'viewer'
  assert.equal((await req(path)).status, 403)
  s.role = 'owner'
  await commit(s, { op: uid(), base: 1, data: { ...folder, deleted: true } })
  assert.equal((await req(path)).status, 404)
  assert.equal(hits, 2)
})
