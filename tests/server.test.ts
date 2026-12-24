import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { api } from '../server/api.ts'
import { database, disk, snapshot } from '../server/disk.ts'
import { authenticate } from '../server/worker.ts'
import { commit, get, changes, purge, type Context } from '../server/store.ts'
import { inspect, execute } from '../server/services.ts'
import { match } from '../shared/service.ts'
import { schema, digest, uid, type Edit, type Item } from '../shared/model.ts'
import { drive } from '../server/drive.ts'
function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'projects-test-'))
  const { db, raw } = database(root)
  t.after(() => {
    raw.close()
    rmSync(root, { recursive: true, force: true })
  })
  const ctx: Context = {
    db,
    workspace: 'local',
    actor: 'local',
    role: 'owner',
    storage: disk(root),
    keys: {},
  }
  const app = api(async () => ctx)
  const request = (path: string, method = 'GET', body?: BodyInit, origin = 'http://localhost') =>
    app.request(path, { method, body, headers: { origin, 'x-projects': '1' } })
  return { ctx, db, raw, root, request }
}
const project = (): Item => ({ kind: 'project', name: '地域の夏祭り', id: uid() })
const edit = (data: Item, base = 0): Edit => ({ op: uid(), data, base })
test('変更の冪等性、競合、削除、復元、カーソル', async (t) => {
  const { ctx } = setup(t)
  const item = project()
  const first = edit(item)
  const a = await commit(ctx, first)
  assert.deepEqual(await commit(ctx, first), a)
  await assert.rejects(commit(ctx, { ...first, data: { ...item, name: '別' } }), { status: 409 })
  const b = await commit(ctx, edit({ ...item, deleted: true }, 1))
  await assert.rejects(commit(ctx, edit(item, 1)), { status: 409 })
  assert.equal((await get(ctx, item.id))?.deleted, true)
  const c = await commit(ctx, edit(item, 2))
  assert.deepEqual(await changes(ctx, a.cursor), [b, c])
  assert.equal((await get(ctx, item.id))?.version, 3)
})
test('50件ずつの読み込みと同時更新', async (t) => {
  const { ctx } = setup(t)
  for (let i = 0; i < 51; i++) await commit(ctx, edit(project()))
  const batch = await changes(ctx, 0)
  assert.equal(batch.length, 50)
  assert.equal((await changes(ctx, batch[49].cursor)).length, 1)
  const p = project()
  const results = await Promise.allSettled([commit(ctx, edit(p)), commit(ctx, edit(p))])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
})
test('ワークスペース、閲覧権限、親フォルダ、外部 URL の検査', async (t) => {
  const { ctx, raw } = setup(t)
  raw.exec("INSERT INTO workspaces VALUES('other','別の領域')")
  const other = { ...ctx, workspace: 'other' }
  const p = project()
  await commit(ctx, edit(p))
  assert.equal(await get(other, p.id), null)
  assert.equal((await changes(other, 0)).length, 0)
  await assert.rejects(commit({ ...ctx, role: 'viewer' }, edit(project())), { status: 403 })
  const f: Item = { kind: 'folder', name: '資料', id: uid(), project: p.id }
  await assert.rejects(commit(other, edit(f)), { status: 422 })
  await commit(ctx, edit(f))
  await assert.rejects(commit(ctx, edit({ ...f, parent: f.id }, 1)), { status: 422 })
  assert.equal(schema.safeParse({ ...p, url: 'javascript:alert(1)' }).success, false)
  assert.equal(
    schema.safeParse({ ...p, kind: 'connection', project: p.id, provider: 'github', target: 'org/..' })
      .success,
    false,
  )
})
test('CSRF、未認証 Worker と未接続ストレージは拒否する', async (t) => {
  const { ctx, request } = setup(t)
  assert.equal(
    (await request('/api/changes', 'POST', JSON.stringify(edit(project())), 'https://untrusted.invalid'))
      .status,
    403,
  )
  await assert.rejects(
    authenticate(new Request('https://example.org'), {
      DB: ctx.db,
      ASSETS: { fetch },
      SITE_ORIGIN: 'https://example.org',
      WORKSPACE: 'local',
    }),
    { status: 401 },
  )
  ctx.storage = undefined
  assert.equal((await request('/api/blobs/' + '0'.repeat(64) + '?size=8&pos=-1', 'PUT')).status, 503)
  assert.equal((await changes(ctx, 0)).length, 0)
})
test('破損したファイルは記録しない。同じファイルを二度送っても保存は一度。別ディレクトリへ完全復元', async (t) => {
  const { ctx, request, root, raw } = setup(t)
  const hash = await digest(new Blob(['abc']))
  const data: Item = { kind: 'file', id: uid(), hash, bytes: 3, name: 'メモ.txt' }
  await assert.rejects(commit(ctx, edit(data)), { status: 422 })
  const path = '/api/blobs/' + hash + '?size=3&pos=0'
  assert.equal((await request(path, 'PUT', 'bad')).status, 422)
  for (let i = 0; i < 2; i++) assert.equal((await request(path, 'PUT', 'abc')).status, 200)
  assert.equal(raw.prepare('select count(*) n from blobs').get()!.n, 1)
  await commit(ctx, edit(data))
  assert.equal(await (await request('/api/blobs/' + hash)).text(), 'abc')
  const dest = join(root, 'backup'),
    restored = join(root, 'restored')
  await snapshot(root, dest)
  await snapshot(dest, restored)
  await assert.rejects(snapshot(dest, restored))
  const clone = database(restored)
  assert.equal((await get({ ...ctx, db: clone.db }, data.id))?.name, data.name)
  clone.raw.close()
  assert.equal(readFileSync(join(restored, 'files', hash), 'utf8'), 'abc')
})
test('プレビューは完全な SHA で照合し、本番とマージを区別', () => {
  const sha = 'a'.repeat(40),
    deploy = {
      type: 'デプロイ',
      label: 'deployment',
      sha,
      environment: 'preview',
      url: 'https://example.org',
    }
  const pr = { type: 'PR', label: 'PR', sha, mergeSha: 'b'.repeat(40) }
  assert.equal(match(pr, [deploy]).preview?.url, deploy.url)
  assert.equal(match(pr, [deploy]).production, undefined)
  assert.equal(match({ ...pr, sha: 'a'.repeat(7) }, [deploy]).preview, undefined)
})
test('外部操作は明示確認、権限、最新状態の照合、監査と重複防止を必須とする', async (t) => {
  const { ctx, raw } = setup(t)
  const p = project()
  await commit(ctx, edit(p))
  const repo: Item = {
    kind: 'connection',
    id: uid(),
    name: '対象',
    project: p.id,
    provider: 'github',
    target: 'org/repo',
  }
  await commit(ctx, edit(repo))
  await assert.rejects(inspect(ctx, repo.id), { status: 503 })
  const sha = 'c'.repeat(40)
  ctx.keys = { GITHUB_TOKEN: 'test-only', ALLOWED_TARGETS: 'github:org/repo', ALLOW_ACTIONS: 'yes' }
  let writes = 0
  const prior = globalThis.fetch
  t.after(() => {
    globalThis.fetch = prior
  })
  globalThis.fetch = async (url, init) => {
    assert.ok(String(url).startsWith('https://api.github.com/repos/org/repo/'))
    if (init?.method === 'PUT') {
      writes++
      return Response.json({ merged: true })
    }
    if (String(url).endsWith('check-runs')) return Response.json({ check_runs: [] })
    return Response.json({ base: { ref: 'main' }, head: { sha }, state: 'open' })
  }
  const action = {
    op: uid(),
    version: 1,
    id: '8',
    action: 'merge',
    sha,
    base: 'main',
    checks: 'チェックなし',
    confirmed: true,
  }
  await assert.rejects(execute(ctx, repo.id, { ...action, confirmed: false }))
  await assert.rejects(execute(ctx, repo.id, { ...action, base: 'other' }))
  await execute(ctx, repo.id, action)
  await assert.rejects(execute(ctx, repo.id, action))
  assert.equal(writes, 1)
  assert.equal(raw.prepare('SELECT outcome FROM actions').get()?.outcome, 'マージ済み')
})
test('Drive の空き容量不足で送信を止め、転送セッションを暗号化し、結果を検証', async (t) => {
  const { ctx, raw } = setup(t)
  const prior = globalThis.fetch
  t.after(() => {
    globalThis.fetch = prior
  })
  const hash = await digest(new Blob(['abc']))
  let remaining = 0
  globalThis.fetch = async (url, init) => {
    if (String(url).includes('/token')) return Response.json({ access_token: 'test' })
    if (String(url).includes('/about'))
      return Response.json({ storageQuota: { limit: String(remaining), usage: '0' } })
    if (init?.method === 'POST')
      return new Response(null, { headers: { location: 'https://www.googleapis.com/test-session' } })
    if (String(url).includes('test-session'))
      return Response.json({ id: 'file', size: 3, sha256Checksum: hash })
    throw Error()
  }
  const cfg = {
    DRIVE_TIER: 'standard',
    DRIVE_CLIENT_ID: 'test',
    DRIVE_CLIENT_SECRET: 'test',
    DRIVE_FOLDER_ID: 'test',
    DRIVE_REFRESH_TOKEN: 'test',
    UPLOAD_KEY: Buffer.alloc(32, 1).toString('base64url'),
  }
  const storage = drive(ctx, cfg)!
  await assert.rejects(storage.write(hash, 3, 0, new TextEncoder().encode('abc')), { status: 507 })
  remaining = 5
  assert.equal((await storage.write(hash, 3, 0, new TextEncoder().encode('abc'))).location, 'file')
  assert.equal(raw.prepare('SELECT count(*) n FROM uploads').get()?.n, 0)
  assert.equal(drive(ctx, { ...cfg, DRIVE_TIER: 'scaled' }), undefined)
})

test('GitHub リポジトリ名の変更を同一 API ホスト内で追跡する', async (t) => {
  const { ctx } = setup(t)
  const p = project()
  await commit(ctx, edit(p))
  const repo: Item = {
    kind: 'connection',
    id: uid(),
    name: '旧リポジトリ',
    project: p.id,
    provider: 'github',
    target: 'org/old-name',
  }
  await commit(ctx, edit(repo))
  ctx.keys = { GITHUB_TOKEN: 'test-only' }
  const original = globalThis.fetch
  t.after(() => {
    globalThis.fetch = original
  })
  let redirected = 0
  let unsafe = false
  globalThis.fetch = async (input) => {
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://api.github.com')
    if (url.pathname.startsWith('/repos/org/old-name/')) {
      const destination = url.toString().replace('/repos/org/old-name/', '/repositories/456/')
      return new Response(null, {
        status: 301,
        headers: { Location: unsafe ? 'https://external.invalid/' : destination },
      })
    }
    assert.ok(url.pathname.startsWith('/repositories/456/'))
    redirected++
    return Response.json([])
  }
  assert.deepEqual(await inspect(ctx, repo.id), [])
  assert.equal(redirected, 4)
  unsafe = true
  await assert.rejects(inspect(ctx, repo.id), { status: 502 })
  assert.equal(redirected, 4)
})

test('Drive の連携を始めると認可 URL を受け取り、同意前は未接続のまま', async (t) => {
  const { ctx, request } = setup(t)
  ctx.keys = {
    INTEGRATION_KEY: Buffer.alloc(32, 7).toString('base64url'),
    DRIVE_CLIENT_ID: 'plot-test',
    DRIVE_CLIENT_SECRET: 'test-only',
    DRIVE_TIER: 'standard',
  }
  const rows = await (await request('/api/integrations')).json()
  assert.deepEqual(
    rows.find((r: { provider: string }) => r.provider === 'drive'),
    { provider: 'drive', ready: true, connected: false },
  )
  const result = await request('/api/integrations/drive', 'POST', JSON.stringify({ action: 'connect' }))
  assert.equal(result.status, 200)
  const url = new URL((await result.json()).url)
  assert.equal(url.origin, 'https://accounts.google.com')
  assert.equal(url.searchParams.get('redirect_uri'), 'http://localhost/api/integrations/drive/callback')
  assert.equal(url.searchParams.get('scope'), 'https://www.googleapis.com/auth/drive.file')
  assert.equal((await (await request('/api/session')).json()).storage, 'none')
  ctx.role = 'viewer'
  assert.equal(
    (await request('/api/integrations/drive', 'POST', JSON.stringify({ action: 'connect' }))).status,
    403,
  )
  ctx.local = true
  const local = await (await request('/api/integrations')).json()
  assert.ok(
    local.every((p: { ready: boolean; restriction?: string }) => !p.ready && p.restriction === 'local'),
  )
})

test('Drive参照ファイルは元の権限を維持し、バイナリ登録なしで名前変更・移動できる', async (t) => {
  const { ctx, request } = setup(t)
  const p = project()
  await commit(ctx, edit(p))
  const f: Item = {
    kind: 'file',
    id: uid(),
    project: p.id,
    name: 'Drive資料',
    provider: 'drive',
    target: 'drive-test',
    url: 'https://drive.google.com/open?id=drive-test',
  }
  assert.equal(schema.safeParse(f).success, true)
  assert.equal(schema.safeParse({ ...f, url: 'https://example.com/' }).success, false)
  assert.equal(schema.safeParse({ ...f, provider: undefined, target: undefined }).success, false)
  assert.equal((await request('/api/changes', 'POST', JSON.stringify(edit(f)))).status, 200)
  const folder: Item = { kind: 'folder', name: '資料', id: uid(), project: p.id }
  await commit(ctx, edit(folder))
  await commit(ctx, edit({ ...f, name: '更新', parent: folder.id }, 1))
  assert.equal((await get(ctx, f.id))?.url, f.url)
  assert.equal((await get(ctx, f.id))?.parent, folder.id)
})

test('完全削除: 所有者のみ、複数選択、配下と履歴を削除し再同期でも復元不可', async (t) => {
  const { ctx, request } = setup(t)
  const a = project(),
    b = project(),
    keep = project()
  const folder: Item = { id: uid(), kind: 'folder', name: '削除するフォルダ', project: a.id }
  const task: Item = { id: uid(), kind: 'task', name: '秘密の内容', project: a.id, body: '消える内容' }
  for (const i of [a, b, keep, folder, task]) await commit(ctx, edit(i))
  await commit(ctx, edit({ ...a, deleted: true }, 1))
  await commit(ctx, edit({ ...b, deleted: true }, 1))
  const selection = [
    { id: a.id, version: 2 },
    { id: b.id, version: 2 },
  ]
  await assert.rejects(purge({ ...ctx, role: 'editor' }, selection), { status: 403 })
  await assert.rejects(purge(ctx, [...selection, { id: keep.id, version: 1 }]), { status: 409 })
  assert.equal((await get(ctx, a.id))?.purged, undefined)
  const res = await request('/api/trash/purge', 'POST', JSON.stringify(selection))
  assert.equal(res.status, 200)
  assert.equal((await res.json()).length, 4)
  for (const i of [a, b, folder, task]) {
    const tomb = await get(ctx, i.id)
    assert.equal(tomb?.purged, true)
    assert.equal(tomb?.name, '削除済み')
    assert.equal(tomb?.body, undefined)
    await assert.rejects(commit(ctx, edit(i, tomb!.version)), { status: 409 })
    assert.equal((await changes(ctx, 0)).filter((c) => c.item.id === i.id).length, 1)
  }
  assert.equal((await get(ctx, keep.id))?.name, keep.name)
})

test('担当者メンションは自由記述と共存し、プロジェクト内のIDだけを新規登録できる', async (t) => {
  const { ctx } = setup(t)
  const p = project()
  await commit(ctx, edit(p))
  const task: Item = {
    id: uid(),
    kind: 'task',
    project: p.id,
    name: '確認',
    assignee: '制作 @担当',
    assigneeMentions: [{ id: p.id, start: 3, end: 6 }],
  }
  assert.equal(schema.safeParse(task).success, true)
  await commit(ctx, edit(task))
  assert.deepEqual((await get(ctx, task.id))?.assigneeMentions, task.assigneeMentions)
  await assert.rejects(
    commit(
      ctx,
      edit(
        {
          ...task,
          assigneeMentions: [{ id: uid(), start: 3, end: 6 }],
        },
        1,
      ),
    ),
    { status: 422 },
  )
  assert.equal(
    schema.safeParse({ ...task, assigneeMentions: [{ id: p.id, start: 0, end: 2 }] }).success,
    false,
  )
})
