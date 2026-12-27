import { invalidatePublicCache } from './public-cache.ts'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import { parse } from 'hono/utils/cookie'
import { base64url, createRemoteJWKSet, jwtVerify } from 'jose'
import { z } from 'zod'
import type { Database } from './store.ts'
import type { AuthContext } from './accounts.ts'

export interface GitHubLoginEnv {
  DB: Database
  WORKSPACE?: string
  SITE_ORIGIN?: string
  GITHUB_LOGIN_CLIENT_ID?: string
  GITHUB_LOGIN_CLIENT_SECRET?: string
  GITHUB_OWNER_ID?: string
  FIREBASE_API_KEY?: string
  FIREBASE_PROJECT_ID?: string
  FIREBASE_APP_ID?: string
}

export function firebaseConfig(env: GitHubLoginEnv) {
  if (!env.FIREBASE_API_KEY || !env.FIREBASE_PROJECT_ID || !env.FIREBASE_APP_ID) return undefined
  return {
    apiKey: env.FIREBASE_API_KEY,
    projectId: env.FIREBASE_PROJECT_ID,
    authDomain: env.FIREBASE_PROJECT_ID + '.firebaseapp.com',
    appId: env.FIREBASE_APP_ID,
  }
}
const firebaseKeys = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'),
)
const stateCookie = '__Host-plot-oauth'
const sessionCookie = '__Host-plot-session'
const cookieOptions = { secure: true, httpOnly: true, sameSite: 'Lax', path: '/' } as const
// Persistent browser session; refresh during authorized app startup only when near expiry.
const sessionAge = 365 * 24 * 60 * 60
// Renew at most about once per day when the app is revisited, retaining
// roughly 364–365 idle days after its last authorized use.
const renewalWindow = (sessionAge - 24 * 60 * 60) * 1000
const tokenFormat = /^[A-Za-z0-9_-]{43}$/
const random = () => base64url.encode(crypto.getRandomValues(new Uint8Array(32)))
const hash = async (value: string) =>
  base64url.encode(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))),
  )
const userSchema = z.object({ id: z.number().int().positive() })
const emailsSchema = z.array(z.object({ email: z.email(), primary: z.boolean(), verified: z.boolean() }))

export function githubLoginEnabled(env: GitHubLoginEnv) {
  return !!(env.GITHUB_LOGIN_CLIENT_ID && env.GITHUB_LOGIN_CLIENT_SECRET && env.GITHUB_OWNER_ID)
}

export async function githubIdentity(req: Request, env: GitHubLoginEnv) {
  const token = parse(req.headers.get('Cookie') ?? '', sessionCookie)[sessionCookie]
  if (!env.WORKSPACE || !token || !tokenFormat.test(token)) return
  return env.DB.prepare(
    'SELECT subject, email FROM login_sessions WHERE workspace=? AND token=? AND expires>?',
  )
    .bind(env.WORKSPACE, await hash(token), Date.now())
    .first<{ subject: string; email: string }>()
}

// Called only after the /api/session handler's ordinary authentication, authorization
// and workspace-scope validation. Never issue a session from this renewal path.
export async function renewLoginSession<E extends GitHubLoginEnv>(c: Context<AuthContext<E>>) {
  const { WORKSPACE, SITE_ORIGIN, DB } = c.env
  const url = new URL(c.req.url)
  const site = c.req.header('sec-fetch-site')
  if (
    !WORKSPACE ||
    !SITE_ORIGIN ||
    url.origin !== SITE_ORIGIN ||
    url.pathname !== '/api/session' ||
    c.req.method !== 'GET' ||
    (site && site !== 'same-origin' && site !== 'none') ||
    (c.req.header('origin') && c.req.header('origin') !== SITE_ORIGIN)
  )
    return
  const token = getCookie(c, sessionCookie)
  if (!token || !tokenFormat.test(token)) return
  try {
    const digest = await hash(token)
    const now = Date.now()
    // An atomic conditional UPDATE cannot revive a deleted or expired session;
    // concurrent renewals also cannot repeatedly update a fresh expiry.
    const result = await DB.prepare(
      'UPDATE login_sessions SET expires=? WHERE workspace=? AND token=? AND expires>? AND expires<=?',
    )
      .bind(now + sessionAge * 1000, WORKSPACE, digest, now, now + renewalWindow)
      .run()
    if (result.meta.changes !== 0 && result.meta.changes !== 1) return
    // Re-read the same still-valid row even if it was already fresh. A previous
    // renewal may have committed but its response failed to reach this browser.
    const current = await DB.prepare(
      'SELECT expires FROM login_sessions WHERE workspace=? AND token=? AND expires>?',
    )
      .bind(WORKSPACE, digest, Date.now())
      .first<{ expires: number }>()
    if (!current || !Number.isSafeInteger(current.expires)) return
    const remaining = Math.min(sessionAge, Math.floor((current.expires - Date.now()) / 1000))
    if (remaining > 0) {
      setCookie(c, sessionCookie, token, {
        ...cookieOptions,
        maxAge: remaining,
        expires: new Date(current.expires),
      })
    }
  } catch {
    // Renewal problems must not break an otherwise valid, already authorized request.
    // Without a confirmed update, preserve the original browser cookie and DB lifetime.
  }
}

async function githubUser(accessToken: string) {
  const headers = {
    Authorization: 'Bearer ' + accessToken,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Plot',
  }
  const [user, emails] = await Promise.all([
    fetch('https://api.github.com/user', { headers, redirect: 'manual' }),
    fetch('https://api.github.com/user/emails', { headers, redirect: 'manual' }),
  ])
  if (!user.ok || !emails.ok) throw new Error('GitHub identity lookup failed')
  const { id } = userSchema.parse(await user.json())
  const email = emailsSchema
    .parse(await emails.json())
    .find((entry) => entry.primary && entry.verified)
    ?.email.toLowerCase()
  if (!email) throw new Error('GitHub account has no verified primary email')
  return { subject: 'github:' + id, email }
}

async function setSession<E extends GitHubLoginEnv>(
  c: Context<{ Bindings: E }>,
  subject: string,
  email: string,
) {
  const token = random()
  const now = Date.now()
  const previous = getCookie(c, sessionCookie)
  await c.env.DB.prepare('DELETE FROM login_sessions WHERE expires<=? OR token=?')
    .bind(now, previous && tokenFormat.test(previous) ? await hash(previous) : '')
    .run()
  await c.env.DB.prepare('INSERT INTO login_sessions VALUES (?,?,?,?,?)')
    .bind(await hash(token), c.env.WORKSPACE!, subject, email, now + sessionAge * 1000)
    .run()
  setCookie(c, sessionCookie, token, {
    ...cookieOptions,
    maxAge: sessionAge,
    expires: new Date(now + sessionAge * 1000),
  })
}
export function githubLoginRoutes<E extends GitHubLoginEnv>(
  authorize: (env: E, subject: string, email: string) => Promise<unknown>,
) {
  const app = new Hono<{ Bindings: E }>()
  app.use('/auth/*', async (c, next) => {
    c.header('Cache-Control', 'no-store')
    c.header('Referrer-Policy', 'no-referrer')
    await next()
  })
  app.get('/auth/github/start', async (c) => {
    if (
      !c.env.WORKSPACE ||
      !githubLoginEnabled(c.env) ||
      c.env.SITE_ORIGIN !== new URL(c.req.url).origin
    )
      return c.redirect('/#login-error')
    const state = random()
    const verifier = random()
    setCookie(c, stateCookie, state + '.' + verifier, { ...cookieOptions, maxAge: 600 })
    const params = new URLSearchParams({
      client_id: c.env.GITHUB_LOGIN_CLIENT_ID!,
      redirect_uri: c.env.SITE_ORIGIN + '/auth/github/callback',
      scope: 'user:email',
      state,
      code_challenge: await hash(verifier),
      code_challenge_method: 'S256',
      allow_signup: 'false',
    })
    return c.redirect('https://github.com/login/oauth/authorize?' + params)
  })
  app.get('/auth/github/callback', async (c) => {
    // Reuse the registered callback, not the login grant. The separate resource flow binds its own PKCE/state to the current workspace and owner.
    if (c.req.query('state')?.startsWith('resource-')) {
      const src = new URL(c.req.url)
      const dest = new URL('/api/integrations/github/callback', src)
      for (const k of ['state', 'code', 'error'])
        if (src.searchParams.has(k)) dest.searchParams.set(k, src.searchParams.get(k)!)
      return c.redirect(dest.pathname + dest.search, 303)
    }
    if (
      !c.env.WORKSPACE ||
      !githubLoginEnabled(c.env) ||
      c.env.SITE_ORIGIN !== new URL(c.req.url).origin
    )
      return c.redirect('/#login-error')
    const [state, verifier] = (getCookie(c, stateCookie) ?? '').split('.')
    deleteCookie(c, stateCookie, cookieOptions)
    const code = c.req.query('code')
    if (
      !tokenFormat.test(state) ||
      state !== c.req.query('state') ||
      !tokenFormat.test(verifier) ||
      !code
    )
      return c.redirect('/#login-error')
    try {
      const response = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        redirect: 'manual',
        headers: { Accept: 'application/json' },
        body: new URLSearchParams({
          client_id: c.env.GITHUB_LOGIN_CLIENT_ID!,
          client_secret: c.env.GITHUB_LOGIN_CLIENT_SECRET!,
          code,
          code_verifier: verifier,
          redirect_uri: c.env.SITE_ORIGIN + '/auth/github/callback',
        }),
      })
      if (!response.ok) return c.redirect('/#login-error')
      const { access_token } = z.object({ access_token: z.string().min(1) }).parse(await response.json())
      const { subject, email } = await githubUser(access_token)
      await authorize(c.env, subject, email)
      await setSession(c, subject, email)
      return c.redirect('/')
    } catch {
      return c.redirect('/#login-error')
    }
  })
  app.use('/auth/firebase/session', bodyLimit({ maxSize: 12000 }))
  app.post('/auth/firebase/session', async (c) => {
    const config = firebaseConfig(c.env)
    if (
      !config ||
      !c.env.WORKSPACE ||
      c.req.header('origin') !== c.env.SITE_ORIGIN ||
      new URL(c.req.url).origin !== c.env.SITE_ORIGIN
    )
      return c.json({ error: '送信元または認証の設定を確認してください。' }, 403)
    try {
      const input = await c.req.text()
      if (input.length > 12000) return c.body(null, 413)
      const { token } = z.object({ token: z.string().max(10000) }).parse(JSON.parse(input))
      const { payload } = await jwtVerify(token, firebaseKeys, {
        algorithms: ['RS256'],
        issuer: 'https://securetoken.google.com/' + config.projectId,
        audience: config.projectId,
        requiredClaims: ['sub', 'iat', 'exp'],
      })
      const identity = z
        .object({
          email: z.email(),
          email_verified: z.literal(true),
          sub: z.string().min(1).max(128),
          firebase: z.object({ sign_in_provider: z.enum(['google.com', 'password']) }),
        })
        .parse(payload)
      const subject =
        (identity.firebase.sign_in_provider === 'google.com' ? 'google:' : 'email:') + identity.sub
      const email = identity.email.toLowerCase()
      await authorize(c.env, subject, email)
      await setSession(c, subject, email)
      return c.json({ ok: true })
    } catch {
      return c.json({ error: '本人確認済みのアカウントでログインしてください。' }, 401)
    }
  })
  app.post('/auth/logout', async (c) => {
    if (c.req.header('origin') !== c.env.SITE_ORIGIN || new URL(c.req.url).origin !== c.env.SITE_ORIGIN)
      return c.text('送信元が一致しません。', 403)
    invalidatePublicCache()
    const token = getCookie(c, sessionCookie)
    if (!token && !githubLoginEnabled(c.env) && !firebaseConfig(c.env))
      return c.redirect('/cdn-cgi/access/logout', 303)
    if (token && tokenFormat.test(token))
      await c.env.DB.prepare('DELETE FROM login_sessions WHERE token=?')
        .bind(await hash(token))
        .run()
    deleteCookie(c, sessionCookie, cookieOptions)
    return c.redirect('/#signed-out', 303)
  })
  return app
}
