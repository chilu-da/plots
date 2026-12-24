import { createRemoteJWKSet, jwtVerify } from 'jose'
import { Hono } from 'hono'
import { api } from './api.ts'
import { type Context, type Database, type Keys, fail, sql } from './store.ts'

interface Env extends Keys {
  DB: Database
  ASSETS: { fetch: (req: Request) => Promise<Response> }
  ACCESS_TEAM?: string
  ACCESS_AUD?: string
  WORKSPACE?: string
  SITE_ORIGIN?: string
  OWNER_EMAIL?: string
}
const sets = new Map<string, ReturnType<typeof createRemoteJWKSet>>()
export async function authenticate(req: Request, env: Env) {
  if (!env.WORKSPACE || env.SITE_ORIGIN !== new URL(req.url).origin) fail(403, '利用環境が未設定です。')
  const token = req.headers.get('Cf-Access-Jwt-Assertion')
  if (!token || !env.ACCESS_TEAM || !env.ACCESS_AUD) fail(401, '認証が必要です。')
  const issuer = 'https://' + env.ACCESS_TEAM + '.cloudflareaccess.com'
  const endpoint = issuer + '/cdn-cgi/access/certs'
  let jwks = sets.get(endpoint)
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(endpoint))
    sets.set(endpoint, jwks)
  }
  const { payload } = await jwtVerify(token, jwks, {
    issuer,
    audience: env.ACCESS_AUD,
    algorithms: ['RS256', 'ES256'],
    requiredClaims: ['sub', 'exp'],
  }).catch(() => fail(401, '認証の有効期限と発行元を確認してください。'))
  const subject = 'access:' + payload.sub
  const email = typeof payload.email === 'string' ? payload.email.toLowerCase() : undefined
  const session: Context = {
    db: env.DB,
    workspace: env.WORKSPACE,
    actor: subject,
    email,
    role: 'viewer',
    keys: env,
  }
  const member = await sql(
    session,
    `SELECT m.role, p.email FROM memberships m LEFT JOIN member_profiles p
   ON p.workspace=m.workspace AND p.subject=m.subject WHERE m.workspace=? AND m.subject=?`,
    subject,
  ).first<{ role: Context['role']; email?: string }>()
  if (member && !member.email) {
    session.role = member.role
  } else if (email && email === env.OWNER_EMAIL?.toLowerCase()) {
    session.role = 'owner'
  } else if (email) {
    const invite = await sql(
      session,
      'SELECT role FROM workspace_invites WHERE workspace=? AND email=?',
      email,
    ).first<{ role: 'editor' | 'viewer' }>()
    if (!invite) fail(403, 'このワークスペースへの招待がありません。')
    const bound = await sql(
      session,
      'SELECT subject FROM member_profiles WHERE workspace=? AND email=?',
      email,
    ).first<{ subject: string }>()
    if (bound && bound.subject !== subject)
      fail(403, '招待を受けたログイン方法でサインインしてください。')
    session.role = invite.role
    if (!bound) {
      await sql(session, 'INSERT OR IGNORE INTO member_profiles VALUES(?,?,?)', subject, email).run()
      const profile = await sql(
        session,
        'SELECT subject FROM member_profiles WHERE workspace=? AND email=?',
        email,
      ).first<{ subject: string }>()
      if (profile?.subject !== subject) fail(403, '招待を受けたログイン方法でサインインしてください。')
    }
  } else fail(403, 'このワークスペースにはアクセスできません。')
  return session
}

const app = new Hono<{ Bindings: Env }>()
app.get('/auth/status', (c) => c.json({ enabled: !!(c.env.ACCESS_TEAM && c.env.ACCESS_AUD) }))
app.get('/auth/enter', async (c) => {
  try {
    await authenticate(c.req.raw, c.env)
    return c.redirect('/')
  } catch {
    return c.redirect('/#login')
  }
})
app.route('/', api<Env>(authenticate))
export default {
  fetch(req: Request, env: Env) {
    const path = new URL(req.url).pathname
    if (path === '/' || path.startsWith('/assets/')) return env.ASSETS.fetch(req)
    return app.fetch(req, env)
  },
}
