import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { generateKeyPair, exportJWK, SignJWT } from 'jose'
import { authenticate } from '../server/worker.ts'
import { commit, changes, get, type Database } from '../server/store.ts'
import { schema, uid, visible, type Item } from '../shared/model.ts'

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
  const legacy: Item = {
    id: uid(),
    kind: 'note',
    project: item.id,
    name: '旧カード',
    shape: 'sticky',
    x: 36,
    y: -15,
    w: 250,
    h: 160,
    body: '旧本文',
  }
  await commit(c, { op: uid(), base: 0, data: schema.parse(legacy) })
  const formats = ['standard', 'plain', 'rich', 'markdown', 'board'] as const
  const notes = formats.map((noteFormat) =>
    schema.parse({
      id: uid(),
      kind: 'note',
      project: item.id,
      name: noteFormat,
      noteFormat,
      body: noteFormat === 'board' ? '' : '# テスト',
    }),
  )
  for (const note of notes) await commit(c, { op: uid(), base: 0, data: note })
  const board = notes.at(-1)!
  const card = schema.parse({ ...legacy, id: uid(), noteBoard: board.id })
  await commit(c, { op: uid(), base: 0, data: card })
  assert.deepEqual(schema.parse(legacy), legacy)
  assert.equal((await get(c, legacy.id))?.x, 36)
  assert.equal((await get(c, legacy.id))?.body, '旧本文')
  for (const note of notes) assert.equal((await get(c, note.id))?.noteFormat, note.noteFormat)
  assert.equal((await get(c, card.id))?.noteBoard, board.id)
  const other = { ...item, id: uid() }
  await commit(c, { op: uid(), base: 0, data: other })
  await assert.rejects(
    commit(c, { op: uid(), base: 0, data: { ...card, id: uid(), project: other.id } }),
    { status: 422 },
  )
  await assert.rejects(
    commit({ ...c, role: 'viewer' }, { op: uid(), base: 0, data: { ...card, id: uid() } }),
    { status: 403 },
  )
  await assert.rejects(
    commit(c, { op: uid(), base: 0, data: { ...card, id: uid(), noteBoard: notes[0].id } }),
    { status: 422 },
  )
  const deleted = { ...board, deleted: true }
  await commit(c, { op: uid(), base: 1, data: deleted })
  assert.equal(
    visible(
      card,
      new Map<string, Item>([
        [board.id, deleted],
        [item.id, item],
      ]),
    ),
    false,
  )
  await commit(c, { op: uid(), base: 2, data: board })
  assert.equal(
    visible(
      card,
      new Map<string, Item>([
        [board.id, board],
        [item.id, item],
      ]),
    ),
    true,
  )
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
