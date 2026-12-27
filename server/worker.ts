import { createRemoteJWKSet, jwtVerify } from 'jose'
import { Hono } from 'hono'
import { gasApi } from './gas.ts'
import { collaboration } from './collaboration.ts'
import { api } from './api.ts'
import {
  firebaseConfig,
  githubIdentity,
  githubLoginEnabled,
  githubLoginRoutes,
  renewLoginSession,
  type GitHubLoginEnv,
} from './github-login.ts'
import { type Context, type Database, type Keys, fail, sql } from './store.ts'

interface Env extends Keys, GitHubLoginEnv {
  DB: Database
  ASSETS: { fetch: (req: Request) => Promise<Response> }
  ACCESS_TEAM?: string
  ACCESS_AUD?: string
  WORKSPACE?: string
  SITE_ORIGIN?: string
  OWNER_EMAIL?: string
  PUBLIC_SIGNUP?: string
}
const sets = new Map<string, ReturnType<typeof createRemoteJWKSet>>()
export async function authenticate(req: Request, env: Env) {
  if (!env.WORKSPACE || env.SITE_ORIGIN !== new URL(req.url).origin) fail(403, '利用環境が未設定です。')
  const identity = await githubIdentity(req, env)
  if (identity) return authorize(env, identity.subject, identity.email)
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
  return authorize(env, subject, email)
}

async function authorize(env: Env, subject: string, email?: string) {
  if (!env.WORKSPACE) fail(403, '利用環境が未設定です。')
  const session: Context = {
    db: env.DB,
    workspace: env.WORKSPACE,
    actor: subject,
    email,
    role: 'viewer',
    keys: env,
    authProvider: subject.startsWith('github:')
      ? 'github'
      : subject.startsWith('google:')
        ? 'google'
        : subject.startsWith('email:')
          ? 'email'
          : 'access',
  }
  const isOwner =
    subject === 'github:' + env.GITHUB_OWNER_ID || (email && email === env.OWNER_EMAIL?.toLowerCase())
  if (isOwner) {
    session.primaryOwner = true
    session.role = 'owner'
    session.actor = env.GITHUB_OWNER_ID ? 'github:' + env.GITHUB_OWNER_ID : subject
    return session
  }
  const member = await sql(
    session,
    'SELECT role FROM memberships WHERE workspace=? AND subject=?',
    subject,
  ).first<{ role: Context['role'] }>()
  if (member) {
    session.role = member.role
    return session
  }
  if (env.PUBLIC_SIGNUP !== 'yes' || !email) fail(403, 'このワークスペースにはアクセスできません。')
  const workspace = 'personal-' + crypto.randomUUID()
  let row = await env.DB.prepare('SELECT workspace FROM personal_workspaces WHERE email=?')
    .bind(email)
    .first<{ workspace: string }>()
  if (!row) {
    await env.DB.prepare('INSERT OR IGNORE INTO personal_workspaces VALUES(?,?)')
      .bind(email, workspace)
      .run()
    row = await env.DB.prepare('SELECT workspace FROM personal_workspaces WHERE email=?')
      .bind(email)
      .first<{ workspace: string }>()
  }
  if (!row) fail(503, 'ワークスペースを作成できませんでした。')
  session.workspace = row.workspace
  session.actor = row.workspace
  session.role = 'owner'
  session.personal = true
  // Hosted signups must never inherit the original owner's service tokens.
  session.keys = {
    ...env,
    GITHUB_APP_PRIVATE_KEY: undefined,
    GITHUB_TOKEN: undefined,
    CF_API_TOKEN: undefined,
    CF_ACCOUNT: undefined,
    FIGMA_TOKEN: undefined,
    ALLOW_ACTIONS: undefined,
  }
  return session
}

const app = new Hono<{ Bindings: Env }>()
app.route('/', githubLoginRoutes<Env>(authorize))
app.get('/auth/status', (c) =>
  c.json(
    {
      enabled:
        githubLoginEnabled(c.env) ||
        !!(c.env.ACCESS_TEAM && c.env.ACCESS_AUD) ||
        !!firebaseConfig(c.env),
      provider: githubLoginEnabled(c.env) ? 'github' : 'access',
      access: !!(c.env.ACCESS_TEAM && c.env.ACCESS_AUD),
      github: githubLoginEnabled(c.env),
      firebase: firebaseConfig(c.env),
      signup: c.env.PUBLIC_SIGNUP === 'yes',
    },
    200,
    { 'Cache-Control': 'no-store' },
  ),
)
app.get('/auth/enter', async (c) => {
  try {
    await authenticate(c.req.raw, c.env)
    return c.redirect('/')
  } catch {
    return c.redirect('/#login-error')
  }
})
app.route('/api/gas-sync', gasApi)
app.route(
  '/api/collab',
  collaboration<Env>(authenticate, (env) => ({ db: env.DB, keys: env })),
)
app.route('/', api<Env>(authenticate, renewLoginSession))
export default {
  fetch(req: Request, env: Env) {
    const path = new URL(req.url).pathname
    if (
      path === '/' ||
      path === '/favicon.ico' ||
      path === '/apple-touch-icon.png' ||
      path.startsWith('/assets/')
    ) {
      return env.ASSETS.fetch(req)
    }
    return app.fetch(req, env)
  },
}
