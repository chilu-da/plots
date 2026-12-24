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

test('Figmaファイルの所属、レイヤーとコンポーネント、画像の取得を既存OAuthで検証', async (t) => {
  const { s, req, credential, target } = setup(t)
  s.keys.FIGMA_TEAM_IDS = '42'
  await credential('figma', { token: 'fig', expires: Date.now() + 1_000_000 })
  const id = await target('figma', 'https://www.figma.com/files/project/125')
  let imageFetches = 0
  let allowFile = true
  let unsafeImage = false
  let noRender = false
  let denied = false
  globalThis.fetch = async (input, init) => {
    const u = new URL(String(input))
    assert.equal(init?.redirect, 'manual')
    if (u.host === 'figma-alpha-api.s3.us-west-2.amazonaws.com') {
      imageFetches++
      assert.equal(new Headers(init?.headers).has('authorization'), false)
      return new Response(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]), {
        headers: { 'content-type': 'image/png' },
      })
    }
    assert.equal(u.host, 'api.figma.com')
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fig')
    if (u.pathname === '/v2/folders/125/meta') return Response.json({ name: 'Fixture', file_count: 1 })
    if (u.pathname === '/v2/folders/125/files')
      return Response.json({ files: allowFile ? [{ key: 'FILE_A', name: 'Fixture file' }] : [] })
    if (denied) return new Response(null, { status: 403 })
    if (u.pathname === '/v1/files/FILE_A') {
      assert.equal(u.searchParams.get('depth'), '2')
      return Response.json({
        name: 'Fixture file',
        document: {
          children: [
            {
              id: '0:1',
              name: 'Page',
              type: 'CANVAS',
              children: [{ id: '1:2', name: 'Frame', type: 'FRAME' }],
            },
          ],
        },
        components: {
          '1:3': { name: 'Button', remote: false },
          '1:4': { name: 'Remote', remote: true },
        },
      })
    }
    if (u.pathname === '/v1/files/FILE_A/nodes')
      return Response.json({
        nodes: {
          '1:2': {
            document: { id: '1:2', children: [{ id: '1:3', name: 'Button', type: 'COMPONENT' }] },
          },
        },
      })
    if (u.pathname === '/v1/images/FILE_A')
      return Response.json({
        images: {
          '1:3': noRender
            ? null
            : unsafeImage
              ? 'https://example.net/no.png'
              : 'https://figma-alpha-api.s3.us-west-2.amazonaws.com/fixture.png',
        },
      })
    throw Error(u.href)
  }
  const path = '/api/services/' + id
  const rows = await (await req(path, {})).json()
  assert.equal(rows[1].id, 'FILE_A')
  const tree = await (await req(path + '/figma-tree?file=FILE_A')).json()
  assert.equal(tree.pages[0].children[0].name, 'Frame')
  assert.deepEqual(
    tree.components.map((i: { name: string }) => i.name),
    ['Button'],
  )
  assert.equal(
    (await (await req(path + '/figma-tree?file=FILE_A&node=1:2')).json()).children[0].name,
    'Button',
  )
  const image = await req(path + '/figma-image?file=FILE_A&node=1:3')
  assert.equal(image.status, 200)
  assert.equal(image.headers.get('content-type'), 'image/png')
  assert.match(image.headers.get('cache-control')!, /no-store/)
  assert.equal(imageFetches, 1)
  noRender = true
  assert.equal((await req(path + '/figma-image?file=FILE_A&node=1:3')).status, 404)
  noRender = false
  unsafeImage = true
  assert.equal((await req(path + '/figma-image?file=FILE_A&node=1:3')).status, 502)
  assert.equal(imageFetches, 1)
  assert.equal((await req(path + '/figma-tree?file=OTHER_FILE')).status, 404)
  assert.equal((await req(path + '/figma-image?file=OTHER_FILE&node=1:3')).status, 404)
  denied = true
  assert.equal((await req(path + '/figma-tree?file=FILE_A')).status, 403)
  denied = false
  allowFile = false
  assert.equal((await req(path + '/figma-tree?file=FILE_A')).status, 404)
  allowFile = true
  s.role = 'viewer'
  assert.equal((await req(path + '/figma-tree?file=FILE_A')).status, 403)
  s.role = 'owner'
  s.workspace = 'other'
  assert.equal((await req(path + '/figma-tree?file=FILE_A')).status, 404)
})
