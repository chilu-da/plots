import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { collaboration } from '../server/collaboration.ts'
import { database, disk } from '../server/disk.ts'
import { commit, fail, type Context } from '../server/store.ts'
import { CHUNK, digest, uid, type Item } from '../shared/model.ts'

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
    const binary = data instanceof Uint8Array
    return app.request(path, {
      method,
      headers: {
        origin: 'http://localhost',
        'x-projects': '1',
        'x-test-user': user,
        ...(!form && !binary ? { 'content-type': 'application/json' } : {}),
      },
      body:
        data === undefined
          ? undefined
          : form
            ? data
            : binary
              ? new Uint8Array(data)
              : JSON.stringify(data),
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
  // The visitor is a real separate workspace and signed-in editor.
  const folder: Item = { id: uid(), kind: 'folder', project: p.id, name: '共有フォルダ' }
  const hiddenFolder: Item = { id: uid(), kind: 'folder', project: secret.id, name: '非公開フォルダ' }
  await commit(owner, put(folder))
  await commit(owner, put(hiddenFolder))
  const bytes = new Uint8Array(CHUNK + 17).fill(37)
  const digestValue = await digest(new Blob([bytes]))
  const file: Item = {
    id: uid(),
    kind: 'file',
    name: '共有資料.bin',
    project: p.id,
    parent: folder.id,
    hash: digestValue,
    bytes: bytes.length,
    mime: 'application/octet-stream',
  }
  const uploadEdit = put(file)
  assert.equal((await request(member + '/uploads', '', 'POST', uploadEdit)).status, 401)
  assert.equal((await request(link + '/uploads', '', 'POST', uploadEdit)).status, 403)
  assert.equal(
    (await request('/link/' + view.token + '/uploads', 'visitor', 'POST', uploadEdit)).status,
    403,
  )
  assert.equal(
    (await request(member + '/uploads', 'visitor', 'POST', put({ ...file, project: secret.id }))).status,
    403,
  )
  assert.equal(
    (await request(member + '/uploads', 'visitor', 'POST', put({ ...file, parent: hiddenFolder.id })))
      .status,
    404,
  )
  assert.equal((await request(member + '/edit', 'visitor', 'POST', uploadEdit)).status, 403)
  const init = await request(member + '/uploads', 'visitor', 'POST', uploadEdit)
  assert.equal(init.status, 200, await init.clone().text())
  assert.equal((await init.json()).chunkSize, CHUNK)
  const chunkPath = member + '/uploads/' + uploadEdit.op + '?pos='
  assert.equal((await request(chunkPath + '0', 'owner', 'PUT', bytes.slice(0, CHUNK))).status, 404)
  assert.equal((await request(chunkPath + CHUNK, 'visitor', 'PUT', bytes.slice(CHUNK))).status, 400)
  const partial = await request(chunkPath + '0', 'visitor', 'PUT', bytes.slice(0, CHUNK))
  assert.equal(partial.status, 200, await partial.clone().text())
  assert.deepEqual(await partial.json(), { next: CHUNK, done: false })
  assert.equal((await request(root + '/file/' + file.id, 'owner')).status, 404)
  const completed = await request(chunkPath + CHUNK, 'visitor', 'PUT', bytes.slice(CHUNK))
  assert.equal(completed.status, 200, await completed.clone().text())
  assert.equal((await completed.json()).change.item.parent, folder.id)
  const ownerFile = await request(root + '/file/' + file.id, 'owner')
  assert.equal(ownerFile.status, 200)
  assert.deepEqual(new Uint8Array(await ownerFile.arrayBuffer()), bytes)
  assert.equal((await request('/link/' + view.token + '/file/' + file.id)).status, 200)
  assert.equal((await request(member + '/state', 'visitor')).status, 200)
  assert.equal((await request('/project/' + secret.id + '/file/' + file.id, 'owner')).status, 404)
  // The hash of a file in a different project is not a capability to attach it.
  const privateBytes = new Uint8Array([4, 8, 15, 16, 23, 42])
  const privateHash = await digest(new Blob([privateBytes]))
  const stored = await owner.storage!.write(privateHash, privateBytes.length, 0, privateBytes)
  raw
    .prepare('INSERT INTO blobs(workspace,hash,bytes,location) VALUES(?,?,?,?)')
    .run(owner.workspace, privateHash, privateBytes.length, stored.location!)
  const privateFile: Item = {
    ...file,
    id: uid(),
    project: secret.id,
    parent: hiddenFolder.id,
    bytes: privateBytes.length,
    hash: privateHash,
  }
  await commit(owner, put(privateFile))
  assert.equal((await request(member + '/file/' + privateFile.id, 'visitor')).status, 404)
  const forged = put({ ...file, id: uid(), bytes: privateBytes.length, hash: privateHash })
  assert.equal((await request(member + '/uploads', 'visitor', 'POST', forged)).status, 200)
  assert.equal(
    (
      await request(
        member + '/uploads/' + forged.op + '?pos=0',
        'visitor',
        'PUT',
        new Uint8Array(privateBytes.length),
      )
    ).status,
    422,
  )
  assert.equal((await request(member + '/file/' + forged.data.id, 'visitor')).status, 404)
  const empty = new Uint8Array()
  const replacement = put({ ...file, hash: await digest(new Blob([empty])), bytes: 0 }, 1)
  assert.equal((await request(member + '/uploads', 'visitor', 'POST', replacement)).status, 200)
  const replaced = await request(
    member + '/uploads/' + replacement.op + '?pos=0',
    'visitor',
    'PUT',
    empty,
  )
  assert.equal(replaced.status, 200, await replaced.clone().text())
  assert.equal((await replaced.json()).change.item.version, 2)
  assert.equal((await (await request(root + '/file/' + file.id, 'owner')).arrayBuffer()).byteLength, 0)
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
  const quotedResponse = await request(member + '/messages', 'visitor', 'POST', quote)
  assert.equal(quotedResponse.status, 200)
  const quotedMessage = await quotedResponse.json()
  const invalid = new FormData()
  invalid.set('comment', JSON.stringify({ body: '範囲外', target: note.id, from: 2, to: 9 }))
  assert.equal((await request(member + '/messages', 'visitor', 'POST', invalid)).status, 422)
  const path = root + '/messages/' + msg.id
  const patch = { cursor: msg.cursor, body: '確認しました' }
  assert.equal((await request(link + '/messages/' + msg.id, 'visitor', 'PATCH', patch)).status, 403)
  assert.equal(
    (await request(link + '/messages/' + msg.id, 'visitor', 'DELETE', { cursor: msg.cursor })).status,
    403,
  )
  assert.equal(
    (await request('/link/' + view.token + '/messages/' + msg.id, 'visitor', 'PATCH', patch)).status,
    403,
  )
  assert.equal(
    (await request(link + '/messages/' + msg.id, '', 'DELETE', { cursor: msg.cursor })).status,
    403,
  )
  assert.equal(
    (await request('/project/' + secret.id + '/messages/' + msg.id, 'owner', 'PATCH', patch)).status,
    404,
  )
  assert.equal(
    (
      await request(root + '/messages/' + quotedMessage.id, 'owner', 'DELETE', {
        cursor: quotedMessage.cursor,
      })
    ).status,
    403,
  )
  const changed = await request(path, 'owner', 'PATCH', patch)
  assert.equal(changed.status, 200, await changed.clone().text())
  const edited = await changed.json()
  assert.equal(edited.body, patch.body)
  assert.equal(edited.id, msg.id)
  assert.equal(edited.order, msg.cursor)
  assert.equal(edited.created, msg.created)
  assert.ok(edited.cursor > quotedMessage.cursor)
  assert.ok(edited.edited)
  assert.deepEqual(edited.attachment, msg.attachment)
  assert.deepEqual(edited.mentions, msg.mentions)
  assert.equal(edited.targetVersion, msg.targetVersion)
  const delta = await (
    await request(member + '/messages?after=' + quotedMessage.cursor, 'visitor')
  ).json()
  assert.equal(delta.length, 1)
  assert.equal(delta[0].body, edited.body)
  assert.equal(delta[0].mine, false)
  assert.equal((await request(path, 'owner', 'PATCH', patch)).status, 409)
  const deleted = await request(path, 'owner', 'DELETE', { cursor: edited.cursor })
  assert.equal(deleted.status, 200, await deleted.clone().text())
  const tombstone = await deleted.json()
  assert.equal(tombstone.deleted, true)
  assert.equal(tombstone.body, '')
  assert.equal(tombstone.attachment, undefined)
  assert.deepEqual(tombstone.mentions, [])
  assert.ok(tombstone.cursor > edited.cursor)
  assert.equal((await request(root + '/attachment/' + msg.id, 'owner')).status, 404)
  const afterDelete = await (
    await request(member + '/messages?after=' + edited.cursor, 'visitor')
  ).json()
  assert.equal(afterDelete[0].deleted, true)
  assert.equal(
    (await request(path, 'owner', 'PATCH', { cursor: tombstone.cursor, body: '復元' })).status,
    404,
  )
  const subsequent = new FormData()
  subsequent.set('comment', JSON.stringify({ body: '削除後のメッセージ' }))
  const sent = await request(member + '/messages', 'visitor', 'POST', subsequent)
  assert.equal(sent.status, 200)
  assert.ok((await sent.json()).cursor > tombstone.cursor)
  const items = await (await request(root + '/state', 'owner')).json()
  assert.ok(items.items.some((i: Item) => i.kind === 'file' && i.name === 'image.png'))
  assert.equal((await request(root + '/links/' + editor.id, 'owner', 'DELETE')).status, 200)
  assert.equal((await request(link + '/state')).status, 404)
  assert.equal((await request(member + '/state', 'visitor')).status, 200)
  const mid = member.split('/').at(-1)!
  const pending = put({ ...file, id: uid(), bytes: privateBytes.length, hash: privateHash })
  assert.equal((await request(member + '/uploads', 'visitor', 'POST', pending)).status, 200)
  assert.equal(
    (await request(root + '/members/' + mid, 'owner', 'PATCH', { role: 'viewer' })).status,
    200,
  )
  assert.equal(
    (await request(member + '/edit', 'visitor', 'POST', put({ ...note, name: '拒否' }, 2))).status,
    403,
  )
  assert.equal(
    (await request(member + '/uploads/' + pending.op + '?pos=0', 'visitor', 'PUT', privateBytes)).status,
    403,
  )
  assert.equal((await request(root + '/members/' + mid, 'owner', 'DELETE')).status, 200)
  assert.equal((await request(member + '/state', 'visitor')).status, 404)
})

test('共有ファイルの分割転送はホストのGAS保存先を使用し、同期対象になる', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'plot-collab-gas-'))
  const { db, raw } = database(dir)
  t.after(() => {
    raw.close()
    rmSync(dir, { recursive: true, force: true })
  })
  raw.exec("INSERT INTO workspaces VALUES ('other','別の領域')")
  const keys = { WORKSPACE: 'local', PLOT_GAS_KEY_HASH: 'a'.repeat(64) }
  raw
    .prepare('INSERT INTO gas_state(workspace,folder,key_id) VALUES(?,?,?)')
    .run('local', 'testFolder1234', keys.PLOT_GAS_KEY_HASH)
  const owner: Context = {
    db,
    workspace: 'local',
    actor: 'owner',
    role: 'owner',
    primaryOwner: true,
    keys,
  }
  const visitor: Context = {
    db,
    workspace: 'other',
    actor: 'visitor',
    role: 'owner',
    personal: true,
    keys,
  }
  const app = collaboration(
    async (req) => (req.headers.get('x-test-user') === 'owner' ? owner : visitor),
    () => ({ db, keys }),
  )
  const req = (path: string, user: string, method = 'GET', body?: BodyInit) =>
    app.request(path, {
      method,
      body,
      headers: { origin: 'http://localhost', 'x-projects': '1', 'x-test-user': user },
    })
  const project = uid()
  await commit(owner, { op: uid(), base: 0, data: { kind: 'project', id: project, name: 'GAS共有' } })
  const root = '/project/' + project
  const issued = await req(
    root + '/links',
    'owner',
    'POST',
    JSON.stringify({ role: 'editor', invite: false }),
  )
  assert.equal(issued.status, 200)
  const link = '/link/' + (await issued.json()).token
  const chunk = 512 * 1024
  const payload = new Uint8Array(chunk + 37).fill(8)
  const edit = {
    op: uid(),
    base: 0,
    data: {
      id: uid(),
      kind: 'file',
      project,
      name: 'GAS.bin',
      bytes: payload.length,
      hash: await digest(new Blob([payload])),
    },
  }
  const start = await req(link + '/uploads', 'visitor', 'POST', JSON.stringify(edit))
  assert.equal(start.status, 200, await start.clone().text())
  assert.equal((await start.json()).chunkSize, chunk)
  const path = link + '/uploads/' + edit.op + '?pos='
  assert.equal((await req(path + '0', 'visitor', 'PUT', payload.slice(0, chunk))).status, 200)
  const done = await req(path + chunk, 'visitor', 'PUT', payload.slice(chunk))
  assert.equal(done.status, 200, await done.clone().text())
  assert.equal((await done.json()).done, true)
  assert.ok(
    raw
      .prepare('SELECT 1 FROM gas_entries WHERE workspace=? AND entity=?')
      .get(owner.workspace, edit.data.id),
  )
  assert.equal(
    raw.prepare('SELECT COUNT(*) AS n FROM items WHERE workspace=?').get(visitor.workspace)?.n,
    0,
  )
  const downloaded = await req(root + '/file/' + edit.data.id, 'owner')
  assert.equal(downloaded.status, 200)
  assert.deepEqual(new Uint8Array(await downloaded.arrayBuffer()), payload)
})
