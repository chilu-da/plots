import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CompactEncrypt } from 'jose'
import { api } from '../server/api.ts'
import { database } from '../server/disk.ts'
import { commit, type Context } from '../server/store.ts'
import { figmaFileKey } from '../shared/figma.ts'
import { uid, type Item } from '../shared/model.ts'

async function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'plot-figma-works-'))
  const { db, raw } = database(dir)
  const original = globalThis.fetch
  t.after(() => {
    globalThis.fetch = original
    raw.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const key = Buffer.alloc(32, 13)
  const s: Context = {
    db,
    workspace: 'local',
    actor: 'test-owner',
    role: 'owner',
    keys: {
      INTEGRATION_KEY: key.toString('base64url'),
      FIGMA_CLIENT_ID: 'fixture-client',
      FIGMA_CLIENT_SECRET: 'fixture-secret',
      FIGMA_PROJECT_IDS: '125',
      FIGMA_TEAM_IDS: '1',
    },
  }
  const secret = await new CompactEncrypt(
    new TextEncoder().encode(
      JSON.stringify({
        workspace: s.workspace,
        provider: 'figma',
        value: { token: 'read-only-fixture', expires: Date.now() + 1000000 },
      }),
    ),
  )
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .encrypt(key)
  raw.prepare('INSERT INTO credentials VALUES(?,?,?,?)').run(s.workspace, 'figma', secret, 1)
  const app = api(async () => s)
  const req = (path: string) =>
    app.request(path, { headers: { origin: 'http://localhost', 'x-projects': '1' } })
  return { s, raw, req }
}

test('作品キーはDesign、FigJam、PrototypeのURL別名でも同じで、プロジェクトURLではない', () => {
  for (const url of [
    'https://www.figma.com/design/FileA/Design?node-id=1-2',
    'https://figma.com/file/FileA',
    'https://www.figma.com/board/FileA/Board',
    'https://www.figma.com/proto/FileA/Preview',
  ])
    assert.equal(figmaFileKey(url), 'FileA')
  for (const url of [
    'https://www.figma.com/files/project/125',
    'https://www.figma.com/team/1',
    'https://www.figma.com.evil.example/design/FileA',
    'https://a:b@www.figma.com/design/FileA',
    'https://www.figma.com:1234/design/FileA',
    'https://www.figma.com/file/../FileA',
    'https://www.figma.com/design/bad%2fkey',
  ])
    assert.equal(figmaFileKey(url), undefined)
})

test('チームやプロジェクトではなく、許可済み作品ファイルだけを先頭から取得・選択する', async (t) => {
  const f = await fixture(t)
  const hits: string[] = []
  let revoked = false
  globalThis.fetch = async (input, init) => {
    const u = new URL(String(input))
    assert.equal(u.origin, 'https://api.figma.com')
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer read-only-fixture')
    assert.equal(init?.redirect, 'manual')
    hits.push(u.pathname)
    if (u.pathname === '/v2/teams/1/folders')
      return Response.json({
        folders: [
          { id: 125, name: 'already covered' },
          { id: 126, name: 'Design team' },
        ],
      })
    if (u.pathname === '/v2/folders/125/files')
      return Response.json({
        name: 'Test project',
        files: [
          { key: 'FileA', name: 'Design A', editorType: 'figma' },
          { key: 'BoardB', name: 'Brainstorm', editorType: 'figjam' },
          { key: 'invalid/escaped', name: 'bad' },
          { key: 'NoName' },
        ],
      })
    if (u.pathname === '/v2/folders/126/files')
      return Response.json({
        files: [{ key: 'FileC', name: 'Front page' }],
      })
    if (u.pathname === '/v1/files/FileA') {
      assert.equal(u.searchParams.get('depth'), '1')
      if (revoked) return new Response(null, { status: 403 })
      return Response.json({
        name: 'Current work title',
        editorType: 'figma',
        document: { privateRaw: 'not returned' },
      })
    }
    throw Error(u.pathname)
  }
  const path = '/api/resources/figma?view=works'
  const first = await f.req(path)
  assert.equal(first.status, 200)
  assert.match(first.headers.get('cache-control')!, /no-store/)
  const firstData = await first.json()
  assert.deepEqual(firstData.items.map((r: { target: string }) => figmaFileKey(r.target)).sort(), [
    'BoardB',
    'FileA',
  ])
  assert.deepEqual(hits, ['/v2/folders/125/files'])
  assert.ok(firstData.next)
  const second = await (await f.req(path + '&cursor=' + encodeURIComponent(firstData.next))).json()
  assert.deepEqual(second.items, [
    { name: 'Front page', target: 'https://www.figma.com/file/FileC', detail: 'Design team' },
  ])
  assert.equal(second.next, undefined)
  assert.deepEqual(hits, ['/v2/folders/125/files', '/v2/teams/1/folders', '/v2/folders/126/files'])
  const select = '/api/figma-picker/file/FileA'
  const selected = await (await f.req(select)).json()
  assert.deepEqual(selected, {
    name: 'Current work title',
    target: 'https://www.figma.com/design/FileA',
  })
  revoked = true
  assert.equal((await f.req(select)).status, 403)
  revoked = false
  f.s.keys.ALLOWED_TARGETS = 'figma:https://www.figma.com/file/FileA/Existing-link'
  assert.equal((await f.req('/api/figma-picker/file/FileC')).status, 403)
  const allowed = await (await f.req(select)).json()
  assert.equal(allowed.target, 'https://www.figma.com/file/FileA/Existing-link')
  const limited = await (await f.req(path)).json()
  assert.deepEqual(
    limited.items.map((r: { target: string }) => r.target),
    [allowed.target],
  )
  f.s.role = 'viewer'
  assert.equal((await f.req(path)).status, 403)
  assert.equal((await f.req(select)).status, 403)
  f.s.role = 'owner'
  f.raw.prepare('DELETE FROM credentials WHERE workspace=? AND provider=?').run(f.s.workspace, 'figma')
  assert.equal((await f.req(select)).status, 409)
})
test('未許可・設定外のフォルダを辿らず、個別作品と旧プロジェクト連携の範囲を維持する', async (t) => {
  const f = await fixture(t)
  const hits: string[] = []
  globalThis.fetch = async (input) => {
    const u = new URL(String(input))
    hits.push(u.pathname)
    if (u.pathname === '/v2/folders/125/files') return new Response(null, { status: 403 })
    if (u.pathname === '/v2/teams/1/folders')
      return Response.json({ folders: [{ id: '126', name: 'Other' }] })
    if (u.pathname === '/v2/folders/126/files')
      return Response.json({ files: [{ key: 'FileC', name: 'Allowed' }] })
    if (u.pathname === '/v1/files/FileC')
      return Response.json({ name: 'Allowed', document: { children: [] } })
    throw Error(u.pathname)
  }
  const response = await f.req('/api/resources/figma?view=works&folder=999')
  assert.equal(response.status, 200)
  assert.deepEqual(
    (await response.json()).items.map((r: { name: string }) => r.name),
    ['Allowed'],
  )
  assert.ok(!hits.some((path) => path.includes('/999')))
  assert.equal((await f.req('/api/resources/figma?view=works&cursor=https://evil.example')).status, 400)
  const project: Item = { kind: 'project', id: uid(), name: 'Test' }
  await commit(f.s, { data: project, op: uid(), base: 0 })
  const make = (target: string): Item => ({
    kind: 'connection',
    provider: 'figma',
    project: project.id,
    id: uid(),
    name: 'Link',
    target,
  })
  const direct = make('https://www.figma.com/file/FileC')
  const legacy = make('https://www.figma.com/files/project/126')
  await commit(f.s, { data: direct, op: uid(), base: 0 })
  await commit(f.s, { data: legacy, op: uid(), base: 0 })
  assert.equal((await f.req('/api/services/' + direct.id + '/figma-tree?file=FileC')).status, 200)
  assert.equal((await f.req('/api/services/' + direct.id + '/figma-tree?file=FileA')).status, 404)
  assert.equal((await f.req('/api/services/' + legacy.id + '/figma-tree?file=FileC')).status, 200)
})
