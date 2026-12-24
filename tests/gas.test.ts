import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { database } from '../server/disk.ts'
import { api } from '../server/api.ts'
import { gasApi, checksum, markGasEntry } from '../server/gas.ts'
import { commit, get, type Context } from '../server/store.ts'
import { uid } from '../shared/model.ts'
test('private GAS: handshake, active owner only, upload, idempotent ack, guarded import, pause and scheduled success', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'plot-private-'))
  const { db, raw } = database(root)
  t.after(() => {
    raw.close()
    rmSync(root, { recursive: true, force: true })
  })
  const token = 'a'.repeat(43),
    encoder = new TextEncoder(),
    hex = await checksum(encoder.encode(token))
  const env = { DB: db, WORKSPACE: 'local', SITE_ORIGIN: 'https://plot.test', PLOT_GAS_KEY_HASH: hex }
  const s: Context = {
      db,
      workspace: 'local',
      actor: 'owner',
      keys: env,
      role: 'owner',
      primaryOwner: true,
    },
    app = api(async () => s)
  const folder = 'privatefolder0001',
    driveId = 'privatefile000001',
    entity = uid()
  function script(op: string, b: object = {}, auth = token) {
    return gasApi.request(
      env.SITE_ORIGIN + '/' + op,
      {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder, ...b }),
      },
      env,
    )
  }
  const ui = (url: string, method = 'GET', body?: string) =>
    app.request('http://localhost/api/' + url, {
      method,
      body,
      headers: { origin: 'http://localhost', 'x-projects': '1', 'content-type': 'application/json' },
    })
  assert.equal((await (await ui('session')).json()).storage, 'none')
  assert.equal((await script('hello', {}, 'ignored')).status, 401)
  assert.equal((await script('hello')).status, 200)
  assert.equal((await (await ui('session')).json()).storage, 'gas')
  assert.equal((await script('pull', { folder: 'wrongFolder001' })).status, 403)
  for (const change of [
    { primaryOwner: false },
    { personal: true },
    { role: 'editor' as const },
    { workspace: 'other' },
  ]) {
    const altered = api(async () => ({ ...s, ...change }))
    const resp = await altered.request('http://localhost/api/session')
    assert.notEqual((await resp.json()).storage, 'gas')
  }
  const hash = await checksum(encoder.encode('abc'))
  assert.equal((await ui('blobs/' + hash + '?size=524289&pos=-1', 'PUT')).status, 413)
  assert.equal((await ui('blobs/' + hash + '?size=3&pos=0', 'PUT', 'abc')).status, 200)
  await commit(s, {
    op: uid(),
    base: 0,
    data: { id: entity, name: '一.txt', kind: 'file', hash, bytes: 3, mime: 'text/plain' },
  })
  const editor: Context = { ...s, primaryOwner: false, role: 'editor', actor: 'workspace-editor' }
  await assert.rejects(
    commit(editor, {
      op: uid(),
      base: 0,
      data: { id: uid(), kind: 'file', name: '別ファイル', hash, bytes: 3 },
    }),
    { status: 403 },
  )
  await assert.rejects(
    commit(editor, {
      op: uid(),
      base: 1,
      data: { id: entity, kind: 'file', name: '別の名前', hash, bytes: 3 },
    }),
    { status: 403 },
  )
  // A content hash alone is not consent to expose a file to Drive.
  assert.deepEqual((await (await script('pull')).json()).items, [])
  assert.equal((await script('bytes', { entity, hash })).status, 409)
  await markGasEntry(s, entity, hash)
  assert.equal((await (await script('pull')).json()).items[0].name, '一.txt')
  assert.equal((await (await script('bytes', { entity, hash })).json()).payload, 'YWJj')
  for (let i = 0; i < 2; i++) assert.equal((await script('ack', { entity, hash, driveId })).status, 200)
  assert.equal((await script('ack', { entity, hash, driveId: 'differentFile001' })).status, 409)
  assert.deepEqual((await (await script('pull')).json()).items, [])
  assert.equal((await (await ui('resources/drive')).json()).items[0].target, driveId)
  const previewProject = uid(),
    connection = uid()
  await commit(s, { op: uid(), base: 0, data: { kind: 'project', id: previewProject, name: 'テスト' } })
  await commit(s, {
    op: uid(),
    base: 0,
    data: {
      kind: 'connection',
      id: connection,
      project: previewProject,
      provider: 'drive',
      target: driveId,
      name: 'テスト資料',
    },
  })
  const preview = await ui('services/' + connection + '/drive-preview')
  assert.equal(preview.status, 200)
  assert.equal(preview.headers.get('X-Plot-Preview-Type'), 'text/plain')
  assert.equal(await preview.text(), 'abc')
  const otherReader = api(async () => ({ ...s, primaryOwner: false, role: 'editor' }))
  assert.equal(
    (await otherReader.request('http://localhost/api/services/' + connection + '/drive-preview')).status,
    403,
  )
  const next = await checksum(encoder.encode('abcd'))
  raw.prepare('INSERT INTO blobs VALUES(?,?,?,?)').run('local', next, 4, 'existing-oauth-location')
  const listed = await script('mapped')
  assert.equal((await listed.json()).items[0].driveId, driveId)
  assert.equal(
    (
      await script('inbound', {
        entity,
        hash,
        newHash: next,
        driveId: 'unknownFile0001',
        payload: 'YWJjZA==',
      })
    ).status,
    404,
  )
  for (let i = 0; i < 2; i++)
    assert.equal(
      (await script('inbound', { entity, hash, newHash: next, driveId, payload: 'YWJjZA==' })).status,
      200,
    )
  assert.equal((await get(s, entity))?.version, 2)
  assert.equal(await (await ui('blobs/' + next)).text(), 'abcd')
  assert.equal(
    raw.prepare('SELECT location FROM blobs WHERE hash=?').get(next)!.location,
    'existing-oauth-location',
  )
  await assert.rejects(
    commit(editor, {
      op: uid(),
      base: 2,
      data: { id: entity, kind: 'file', name: '変更', hash: next, bytes: 4 },
    }),
    { status: 403 },
  )
  // A prior hash can become current again in Drive. The live head must change.
  assert.equal(
    (await script('inbound', { entity, hash: next, newHash: hash, driveId, payload: 'YWJj' })).status,
    200,
  )
  assert.equal((await (await script('mapped')).json()).items[0].hash, hash)
  assert.equal((await (await script('pull')).json()).items.length, 0)
  assert.equal(
    (await script('inbound', { entity, hash, newHash: next, driveId, payload: 'YWJjZA==' })).status,
    200,
  )
  // Restoring an older version in Plot exports a *new* immutable copy, not a historical receipt.
  await commit(s, {
    op: uid(),
    base: 4,
    data: { id: entity, kind: 'file', name: '一.txt', hash, bytes: 3 },
  })
  assert.equal((await (await script('pull')).json()).items[0].hash, hash)
  assert.equal((await script('ack', { entity, hash, driveId: 'restoredFile00001' })).status, 200)
  const diverged = await checksum(encoder.encode('new'))
  await ui('blobs/' + diverged + '?size=3&pos=0', 'PUT', 'new')
  await commit(s, {
    op: uid(),
    base: 5,
    data: { id: entity, name: '一.txt', kind: 'file', hash: diverged, bytes: 3 },
  })
  assert.equal(
    (await script('inbound', { entity, hash: next, newHash: hash, driveId, payload: 'YWJj' })).status,
    409,
  )
  assert.equal((await script('finish')).status, 200)
  assert.equal(raw.prepare('select success from gas_state').get()!.success, 0)
  await script('finish', { scheduled: true })
  assert.ok(raw.prepare('select success from gas_state').get()!.success)
  assert.equal((await ui('gas-preference', 'POST', '{"paused":true}')).status, 200)
  assert.equal((await script('hello')).status, 403)
  assert.equal((await script('bytes', { entity, hash })).status, 403)
  assert.equal(await (await ui('blobs/' + hash)).text(), 'abc')
})
