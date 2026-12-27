import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { database } from '../server/disk.ts'
import type { Database } from '../server/store.ts'
import worker from '../server/worker.ts'

const origin = 'https://plot.chilu.dev'
const token = 'a'.repeat(43)
const digest = (value: string) => createHash('sha256').update(value).digest('base64url')
const day = 86400 * 1000
const maxAge = 365 * 86400
const subject = 'github:123'
const mail = 'person@example.org'
function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'plot-session-test-'))
  const { db, raw } = database(dir)
  t.after(() => {
    raw.close()
    rmSync(dir, { recursive: true, force: true })
  })
  raw.exec("INSERT INTO workspaces VALUES ('projects','Plot'), ('other','Other')")
  let clock = 1_890_000_000_000
  t.mock.method(Date, 'now', () => clock)
  const env = {
    DB: db,
    ASSETS: { fetch: async (_req: Request) => new Response('Plot') },
    SITE_ORIGIN: origin,
    WORKSPACE: 'projects',
    GITHUB_LOGIN_CLIENT_ID: 'mock-client',
    GITHUB_LOGIN_CLIENT_SECRET: 'mock-secret',
    GITHUB_OWNER_ID: '123',
    PUBLIC_SIGNUP: 'no',
  }
  const request = (
    path: string,
    {
      db: overrideDb,
      headers,
      host = origin,
      method = 'GET',
    }: {
      db?: Database
      headers?: HeadersInit
      host?: string
      method?: string
    } = {},
  ) =>
    Promise.resolve(
      worker.fetch(new Request(host + path, { method, headers }), {
        ...env,
        DB: overrideDb ?? db,
      }),
    )
  const session = (value = token, headers: Record<string, string> = {}, overrideDb?: Database) =>
    request('/api/session', {
      db: overrideDb,
      headers: { Cookie: '__Host-plot-session=' + value, ...headers },
    })
  function seed(expires: number, workspace = 'projects', value = token, actor = subject) {
    raw
      .prepare('INSERT INTO login_sessions VALUES (?,?,?,?,?)')
      .run(digest(value), workspace, actor, mail, expires)
  }
  function expiration(value = token) {
    return (
      raw.prepare('SELECT expires FROM login_sessions WHERE token=?').get(digest(value)) as
        { expires: number } | undefined
    )?.expires
  }
  return {
    raw,
    db,
    request,
    session,
    seed,
    expiration,
    now: () => clock,
    advance: (ms: number) => {
      clock += ms
    },
  }
}
function cookie(res: Response) {
  return res.headers.getSetCookie().find((s) => s.startsWith('__Host-plot-session='))
}
function assertPersistent(res: Response, expected: string, seconds = maxAge) {
  const saved = cookie(res)
  assert.ok(saved)
  assert.equal(saved.split(';')[0], '__Host-plot-session=' + expected)
  assert.match(saved, new RegExp('(?:^|;\\s*)Max-Age=' + seconds + '(?:;|$)', 'i'))
  assert.match(saved, /;\s*Expires=[^;]+GMT(?:;|$)/i)
  assert.match(saved, /;\s*Path=\/(?:;|$)/i)
  assert.match(saved, /;\s*Secure(?:;|$)/i)
  assert.match(saved, /;\s*HttpOnly(?:;|$)/i)
  assert.match(saved, /;\s*SameSite=Lax(?:;|$)/i)
  assert.doesNotMatch(saved, /;\s*Domain=/i)
  assert.match(res.headers.get('cache-control') ?? '', /no-store/i)
}

test('valid pre-change eight-hour session is renewed during app startup, survives new request context and rolls near expiry', async (t) => {
  const s = setup(t)
  s.seed(s.now() + 8 * 60 * 60 * 1000)
  const first = await s.session()
  assert.equal(first.status, 200)
  assert.equal((await first.json()).user, subject)
  assertPersistent(first, token)
  assert.equal(s.expiration(), s.now() + 365 * day)
  s.advance(day / 2)
  const revisit = await s.session()
  assert.equal(revisit.status, 200)
  assertPersistent(revisit, token, maxAge - 43200)
  assert.equal(s.expiration(), s.now() + 364.5 * day)
  s.advance(day / 2)
  const renewal = await s.session()
  assert.equal(renewal.status, 200)
  assertPersistent(renewal, token)
  assert.equal(s.expiration(), s.now() + 365 * day)
  // A visit on Day149 must renew; a 32-day absence must not force another login.
  s.advance(149 * day)
  assertPersistent(await s.session(), token)
  s.advance(32 * day)
  assertPersistent(await s.session(), token)
  assert.equal(s.expiration(), s.now() + 365 * day)
  s.advance(365 * day)
  const expired = await s.session()
  assert.equal(expired.status, 401)
  assert.equal(cookie(expired), undefined)
  assert.equal(s.expiration(), s.now())
})

test('invalid, absent, expired, wrong-origin, rejected ACL and wrong-scope sessions are never revived', async (t) => {
  const s = setup(t)
  assert.equal((await s.session()).status, 401)
  assert.equal((await s.session('invalid')).status, 401)
  s.seed(s.now() - 1)
  assert.equal((await s.session()).status, 401)
  assert.equal(s.expiration(), s.now() - 1)
  s.raw.prepare('DELETE FROM login_sessions').run()
  s.seed(s.now() + day, 'other')
  assert.equal((await s.session()).status, 401)
  assert.equal(s.expiration(), s.now() + day)
  s.raw.prepare('DELETE FROM login_sessions').run()
  s.seed(s.now() + day)
  const hostile = await s.session(token, { origin: 'https://other.example' })
  assert.equal(hostile.status, 403)
  assert.equal(cookie(hostile), undefined)
  const crossSite = await s.session(token, { 'sec-fetch-site': 'cross-site' })
  assert.equal(crossSite.status, 200)
  assert.equal(cookie(crossSite), undefined)
  const sameSite = await s.session(token, { 'sec-fetch-site': 'same-site' })
  assert.equal(sameSite.status, 200)
  assert.equal(cookie(sameSite), undefined)
  const scope = await s.session(token, { 'x-projects-scope': 'wrong' })
  assert.equal(scope.status, 412)
  assert.equal(cookie(scope), undefined)
  const old = await s.request('/api/session', {
    host: 'https://plot.chilu.workers.dev',
    headers: { Cookie: '__Host-plot-session=' + token },
  })
  assert.equal(old.status, 403)
  assert.equal(cookie(old), undefined)
  const ordinaryApi = await s.request('/api/changes?after=0', {
    headers: { Cookie: '__Host-plot-session=' + token },
  })
  assert.equal(ordinaryApi.status, 200)
  assert.equal(cookie(ordinaryApi), undefined)
  assert.equal(s.expiration(), s.now() + day)
  const foreign = 'b'.repeat(43)
  s.seed(s.now() + day, 'projects', foreign, 'github:456')
  const denied = await s.session(foreign)
  assert.equal(denied.status, 403)
  assert.equal(cookie(denied), undefined)
  assert.equal(s.expiration(foreign), s.now() + day)
})

test('explicit logout deletes DB row and cookie', async (t) => {
  const s = setup(t)
  s.seed(s.now() + day)
  assert.equal((await s.session()).status, 200)
  const logout = await s.request('/auth/logout', {
    method: 'POST',
    headers: { origin, Cookie: '__Host-plot-session=' + token },
  })
  assert.equal(logout.status, 303)
  assert.match(cookie(logout) ?? '', /Max-Age=0(?:;|$)/i)
  assert.equal(s.expiration(), undefined)
  assert.equal((await s.session()).status, 401)
})

test('simultaneous valid renewals extend one row once and resync both cookies to the same live expiry', async (t) => {
  const s = setup(t)
  s.seed(s.now() + day)
  s.raw.exec(
    'CREATE TABLE renewal_count (n INTEGER); INSERT INTO renewal_count VALUES(0); CREATE TRIGGER mock_session_update AFTER UPDATE OF expires ON login_sessions BEGIN UPDATE renewal_count SET n=n+1; END;',
  )
  const responses = await Promise.all([s.session(), s.session()])
  assert.ok(responses.every((r) => r.status === 200))
  const renewed = responses.filter((r) => cookie(r))
  assert.equal(renewed.length, 2)
  for (const response of renewed) assertPersistent(response, token)
  assert.equal(s.raw.prepare('SELECT n FROM renewal_count').get()?.n, 1)
  assert.equal(s.expiration(), s.now() + 365 * day)
})

test('successful OAuth callback creates a 365-day opaque HttpOnly session while state stays 600 seconds', async (t) => {
  const s = setup(t)
  const started = await s.request('/auth/github/start')
  assert.equal(started.status, 302)
  const stateCookie = started.headers.getSetCookie().find((c) => c.startsWith('__Host-plot-oauth='))
  assert.ok(stateCookie)
  assert.match(stateCookie, /Max-Age=600(?:;|$)/i)
  const authUrl = new URL(started.headers.get('location')!)
  const state = authUrl.searchParams.get('state')!
  assert.ok(state)
  t.mock.method(globalThis, 'fetch', async (url: string | URL | Request) => {
    const dest = String(url)
    if (dest === 'https://github.com/login/oauth/access_token')
      return Response.json({ access_token: 'mock-provider-token' })
    if (dest === 'https://api.github.com/user') return Response.json({ id: 123 })
    if (dest === 'https://api.github.com/user/emails')
      return Response.json([{ email: mail, primary: true, verified: true }])
    assert.fail('Unexpected external request: ' + dest)
  })
  const wrong = await s.request('/auth/github/callback?code=mock-code&state=wrong', {
    headers: { Cookie: stateCookie.split(';')[0] },
  })
  assert.equal(wrong.headers.get('location'), '/#login-error')
  assert.equal(cookie(wrong), undefined)
  const callback = await s.request(
    '/auth/github/callback?code=mock-code&state=' + encodeURIComponent(state),
    {
      headers: { Cookie: stateCookie.split(';')[0] },
    },
  )
  assert.equal(callback.status, 302)
  assert.equal(callback.headers.get('location'), '/')
  const set = cookie(callback)
  assert.ok(set)
  const issued = set.split(';')[0].split('=')[1]
  assert.match(issued, /^[A-Za-z0-9_-]{43}$/)
  assertPersistent(callback, issued)
  assert.equal(s.expiration(issued), s.now() + 365 * day)
  assert.equal(s.raw.prepare('SELECT COUNT(*) AS n FROM login_sessions WHERE token=?').get(issued)?.n, 0)
  s.advance(8 * 60 * 60 * 1000 + 1)
  const revisit = await s.session(issued)
  assert.equal(revisit.status, 200)
  assert.equal((await revisit.json()).user, subject)
})

// Simulate a deletion occurring after the legitimate session read and before the renewal write.
test('logout racing the conditional UPDATE cannot reactivate the deleted session', async (t) => {
  const s = setup(t)
  s.seed(s.now() + day)
  const db: Database = {
    ...s.db,
    prepare(sql) {
      if (sql.startsWith('UPDATE login_sessions'))
        s.raw.prepare('DELETE FROM login_sessions WHERE token=?').run(digest(token))
      return s.db.prepare(sql)
    },
  }
  const alreadyAuthorized = await s.session(token, {}, db)
  assert.equal(alreadyAuthorized.status, 200)
  assert.equal(cookie(alreadyAuthorized), undefined)
  assert.equal(s.expiration(), undefined)
  assert.equal((await s.session()).status, 401)
})

test('temporary renewal write failure does not invalidate the still-authorized session or extend browser cookie', async (t) => {
  const s = setup(t)
  s.seed(s.now() + day)
  const db: Database = {
    ...s.db,
    prepare(sql) {
      if (sql.startsWith('UPDATE login_sessions')) throw Error('mock transient database error')
      return s.db.prepare(sql)
    },
  }
  const res = await s.session(token, {}, db)
  assert.equal(res.status, 200)
  assert.equal(cookie(res), undefined)
  assert.equal(s.expiration(), s.now() + day)
})

test('renewal response lost after DB extension: a subsequent valid old cookie is resynchronized without extending DB again', async (t) => {
  const s = setup(t)
  s.seed(s.now() + 8 * 60 * 60 * 1000)
  await s.session() // response is intentionally discarded, representing interruption
  const expiry = s.expiration()
  s.advance(60 * 60 * 1000)
  const resync = await s.session()
  assert.equal(resync.status, 200)
  assertPersistent(resync, token, maxAge - 3600)
  assert.equal(s.expiration(), expiry)
  s.advance(9 * 60 * 60 * 1000)
  assert.equal((await s.session()).status, 200)
})

test('logout after update but before readback cannot return a new cookie or reactivate revoked row', async (t) => {
  const s = setup(t)
  s.seed(s.now() + day)
  const db: Database = {
    ...s.db,
    prepare(sql) {
      if (sql.startsWith('SELECT expires FROM login_sessions'))
        s.raw.prepare('DELETE FROM login_sessions WHERE token=?').run(digest(token))
      return s.db.prepare(sql)
    },
  }
  const inFlight = await s.session(token, {}, db)
  assert.equal(inFlight.status, 200)
  assert.equal(cookie(inFlight), undefined)
  assert.equal(s.expiration(), undefined)
  assert.equal((await s.session()).status, 401)
})

test('previous 180-day session extends to a rolling year without a new login', async (t) => {
  const s = setup(t)
  s.seed(s.now() + 180 * day)
  const res = await s.session()
  assert.equal(res.status, 200)
  assertPersistent(res, token)
  assert.equal(s.expiration(), s.now() + 365 * day)
})
