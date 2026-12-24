import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { generateKeyPair, exportJWK, SignJWT } from 'jose'
import { authenticate } from '../server/worker.ts'
import { commit, changes, get, purge, type Database } from '../server/store.ts'
import { uid } from '../shared/model.ts'
import { collaboration } from '../server/collaboration.ts'

test('D1 でマイグレーション、署名と対象の照合、所属の失効、変更の反映を検証', async (t) => {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: 'projects',
          modules: true,
          script: 'export default {fetch(){return new Response()}}',
          d1Databases: ['DB'],
          compatibilityDate: '2026-08-01',
        },
      ],
    }),
  )
  t.after(() => mf.dispose())
  const db = await mf.getD1Database('DB')
  for (const file of readdirSync('migrations').sort()) {
    const statements = readFileSync('migrations/' + file, 'utf8')
      .trim()
      .split(/;\s*\n(?=CREATE )/)
    await db.batch(statements.map((s) => db.prepare(s)))
  }
  await db.prepare("INSERT INTO workspaces VALUES ('test','テスト')").run()
  await db.prepare("INSERT INTO memberships VALUES ('test','access:person','owner')").run()
  const { publicKey, privateKey } = await generateKeyPair('RS256')
  const jwk = await exportJWK(publicKey)
  const original = globalThis.fetch
  t.after(() => {
    globalThis.fetch = original
  })
  globalThis.fetch = async (u) => {
    assert.equal(String(u), 'https://projects-test.cloudflareaccess.com/cdn-cgi/access/certs')
    return Response.json({ keys: [{ ...jwk, alg: 'RS256', kid: 'test' }] })
  }
  const env = {
    DB: db as unknown as Database,
    ASSETS: { fetch },
    ACCESS_TEAM: 'projects-test',
    ACCESS_AUD: 'projects',
    SITE_ORIGIN: 'https://preview.example.org',
    WORKSPACE: 'test',
  }
  const jwt = await new SignJWT({})
    .setSubject('person')
    .setProtectedHeader({ kid: 'test', alg: 'RS256' })
    .setIssuer('https://projects-test.cloudflareaccess.com')
    .setAudience('projects')
    .setExpirationTime('2m')
    .sign(privateKey)
  const req = new Request(env.SITE_ORIGIN, { headers: { 'Cf-Access-Jwt-Assertion': jwt } })
  await assert.rejects(authenticate(req, { ...env, ACCESS_AUD: 'other' }), { status: 401 })
  const c = await authenticate(req, env)
  const item = { id: uid(), name: 'メモ', kind: 'project' as const }
  const saved = await commit(c, { op: uid(), base: 0, data: item })
  assert.equal((await get(c, item.id))?.version, 1)
  assert.deepEqual(await changes(c, 0), [saved])
  const collab = collaboration(
    async () => c,
    () => ({ db: env.DB, keys: env }),
  )
  const root = env.SITE_ORIGIN + '/project/' + item.id + '/messages'
  const form = new FormData()
  form.set('comment', JSON.stringify({ body: '編集前' }))
  const send = await collab.request(root, {
    method: 'POST',
    headers: { origin: env.SITE_ORIGIN, 'x-projects': '1' },
    body: form,
  })
  assert.equal(send.status, 200, await send.clone().text())
  const sent = await send.json()
  const edited = await collab.request(root + '/' + sent.id, {
    method: 'PATCH',
    headers: { origin: env.SITE_ORIGIN, 'x-projects': '1' },
    body: JSON.stringify({ cursor: sent.cursor, body: '編集済み' }),
  })
  assert.equal(edited.status, 200, await edited.clone().text())
  const updated = await edited.json()
  assert.ok(updated.cursor > sent.cursor)
  const deleted = await collab.request(root + '/' + sent.id, {
    method: 'DELETE',
    headers: { origin: env.SITE_ORIGIN, 'x-projects': '1' },
    body: JSON.stringify({ cursor: updated.cursor }),
  })
  assert.equal(deleted.status, 200, await deleted.clone().text())
  assert.ok((await deleted.json()).cursor > updated.cursor)
  const child = { id: uid(), kind: 'task' as const, project: item.id, name: '消すタスク' }
  await commit(c, { op: uid(), base: 0, data: child })
  await commit(c, { op: uid(), base: 1, data: { ...item, deleted: true } })
  const erased = await purge(c, [{ id: item.id, version: 2 }])
  assert.equal(erased.length, 2)
  assert.ok(erased.every((change) => change.item.purged))
  assert.equal((await changes(c, 0)).length, 2)
  await db.prepare("DELETE FROM memberships WHERE workspace='test'").run()
  await assert.rejects(authenticate(req, env), { status: 403 })
  const visitor = await new SignJWT({ email: 'visitor@example.org' })
    .setSubject('visitor')
    .setProtectedHeader({ kid: 'test', alg: 'RS256' })
    .setIssuer('https://projects-test.cloudflareaccess.com')
    .setAudience('projects')
    .setExpirationTime('2m')
    .sign(privateKey)
  const visitorRequest = new Request(env.SITE_ORIGIN, {
    headers: { 'Cf-Access-Jwt-Assertion': visitor },
  })
  const publicEnv = { ...env, PUBLIC_SIGNUP: 'yes', GITHUB_APP_PRIVATE_KEY: 'owner-only' }
  const personal = await authenticate(visitorRequest, publicEnv)
  assert.equal(personal.role, 'owner')
  assert.notEqual(personal.workspace, env.WORKSPACE)
  assert.equal(personal.keys.GITHUB_APP_PRIVATE_KEY, undefined)
  assert.equal((await authenticate(visitorRequest, publicEnv)).workspace, personal.workspace)
  assert.equal(await get(personal, item.id), null)
  assert.equal((await changes(personal, 0)).length, 0)
})
