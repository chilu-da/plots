import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { collaboration } from '../server/collaboration.ts'
import { database, disk } from '../server/disk.ts'
import { commit, fail, type Context } from '../server/store.ts'
import { uid, type Item } from '../shared/model.ts'

test('共有リンク、匿名閲覧、編集範囲、招待、コメント、画像添付と失効', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'plot-collab-')),
    { db, raw } = database(dir)
  t.after(() => {
    raw.close()
    rmSync(dir, { recursive: true, force: true })
  })
  raw.exec("INSERT INTO workspaces VALUES ('other','別の領域')")
  const owner: Context = {
    db,
    workspace: 'local',
    actor: 'owner',
    role: 'owner',
    storage: disk(dir),
    local: true,
    keys: {},
  }
  const visitor: Context = { ...owner, workspace: 'other', actor: 'visitor' }
  const app = collaboration(
    async (req) => {
      const id = req.headers.get('x-test-user')
      if (id === 'owner') return owner
      if (id === 'visitor') return visitor
      return fail(401, 'login')
    },
    () => ({ db, keys: {}, storage: owner.storage, local: true }),
  )
  const request = (path: string, user = '', method = 'GET', data?: unknown) => {
    const form = data instanceof FormData
    return app.request(path, {
      method,
      headers: {
        origin: 'http://localhost',
        'x-projects': '1',
        'x-test-user': user,
        ...(!form ? { 'content-type': 'application/json' } : {}),
      },
      body: data === undefined ? undefined : form ? data : JSON.stringify(data),
    })
  }
  const put = (data: Item, base = 0) => ({ data, base, op: uid() })
  const p: Item = { id: uid(), kind: 'project', name: '公開対象' }
  const secret: Item = { id: uid(), kind: 'project', name: '非公開' }
  const note: Item = {
    id: uid(),
    kind: 'note',
    name: '行',
    project: p.id,
    noteFormat: 'plain',
    noteContent: 'a\nb\nc',
  }
  await commit(owner, put(p))
  await commit(owner, put(secret))
  await commit(owner, put(note))
  const root = '/project/' + p.id
  const make = async (role: string, invite = false) => {
    const res = await request(root + '/links', 'owner', 'POST', { role, invite })
    assert.equal(res.status, 200, await res.clone().text())
    return res.json() as Promise<{ token: string; id: string }>
  }
  const view = await make('viewer')
  const editor = await make('editor', true)
  const link = '/link/' + editor.token
  const state = await request(link + '/state')
  assert.equal(state.status, 200, await state.clone().text())
  const publicData = await state.json()
  assert.equal(publicData.role, 'viewer')
  assert.deepEqual(publicData.items.map((x: Item) => x.id).sort(), [p.id, note.id].sort())
  assert.equal((await request(link + '/edit', '', 'POST', put({ ...p, name: '拒否' }, 1))).status, 403)
  assert.equal(
    (await request('/link/' + view.token + '/edit', 'visitor', 'POST', put({ ...p, name: '拒否' }, 1)))
      .status,
    403,
  )
  assert.equal(
    (await request(link + '/edit', 'visitor', 'POST', put({ ...secret, name: '漏えい' }, 1))).status,
    404,
  )
  assert.equal(
    (await request(link + '/edit', 'visitor', 'POST', put({ ...note, project: secret.id }, 1))).status,
    403,
  )
  assert.equal(
    (await request(link + '/edit', 'visitor', 'POST', put({ ...note, name: '編集' }, 1))).status,
    200,
  )
  const joined = await request(link + '/join', 'visitor', 'POST', {})
  assert.equal(joined.status, 200, await joined.clone().text())
  const member = '/member/' + (await joined.json()).id
  assert.equal((await request(member + '/state', 'visitor')).status, 200)
  const comment = new FormData()
  comment.set(
    'comment',
    JSON.stringify({ body: '確認', target: note.id, from: 2, to: 3, mentions: [p.id] }),
  )
  comment.set('file', new File([new Uint8Array([1, 2, 3])], 'image.png', { type: 'image/png' }))
  // Owner has local storage; attachment stays in the existing content store.
  const posted = await request(root + '/messages', 'owner', 'POST', comment)
  assert.equal(posted.status, 200, await posted.clone().text())
  const msg = await posted.json()
  const fetched = await request(link + '/attachment/' + msg.id)
  // Anonymous readers can access only the explicitly shared attachment.
  assert.equal(fetched.status, 200)
  const got = await request(root + '/attachment/' + msg.id, 'owner')
  assert.equal(got.status, 200)
  assert.deepEqual(new Uint8Array(await got.arrayBuffer()), new Uint8Array([1, 2, 3]))
  const quote = new FormData()
  quote.set(
    'comment',
    JSON.stringify({ body: 'ここ', quoteImage: msg.id, annotation: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 } }),
  )
  assert.equal((await request(member + '/messages', 'visitor', 'POST', quote)).status, 200)
  const invalid = new FormData()
  invalid.set('comment', JSON.stringify({ body: '範囲外', target: note.id, from: 2, to: 9 }))
  assert.equal((await request(member + '/messages', 'visitor', 'POST', invalid)).status, 422)
  assert.equal((await request(root + '/links/' + editor.id, 'owner', 'DELETE')).status, 200)
  assert.equal((await request(link + '/state')).status, 404)
  assert.equal((await request(member + '/state', 'visitor')).status, 200)
  const mid = member.split('/').at(-1)!
  assert.equal(
    (await request(root + '/members/' + mid, 'owner', 'PATCH', { role: 'viewer' })).status,
    200,
  )
  assert.equal(
    (await request(member + '/edit', 'visitor', 'POST', put({ ...note, name: '拒否' }, 2))).status,
    403,
  )
  assert.equal((await request(root + '/members/' + mid, 'owner', 'DELETE')).status, 200)
  assert.equal((await request(member + '/state', 'visitor')).status, 404)
})
