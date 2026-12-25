import { invalidatePublicCache } from './public-cache.ts'
import { enabled as gasEnabled, gasState } from './gas.ts'
import { CompactEncrypt, compactDecrypt, base64url, importPKCS8, SignJWT } from 'jose'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { AuthContext } from './accounts.ts'
import { drive, type DriveKeys } from './drive.ts'
import { fail, owner, sql, type Context } from './store.ts'

export type IntegrationKeys = DriveKeys & {
  INTEGRATION_KEY?: string
  GITHUB_APP_SLUG?: string
  GITHUB_APP_ID?: string
  GITHUB_APP_PRIVATE_KEY?: string
  GITHUB_INSTALL_ACCOUNT?: string
  CLOUDFLARE_OAUTH_CLIENT_ID?: string
  CLOUDFLARE_OAUTH_CLIENT_SECRET?: string
  CLOUDFLARE_OAUTH_ACCOUNT?: string
  GITHUB_LOGIN_CLIENT_ID?: string
  GITHUB_LOGIN_CLIENT_SECRET?: string
  DRIVE_PICKER_API_KEY?: string
  DRIVE_PROJECT_NUMBER?: string
  FIGMA_TEAM_IDS?: string
  FIGMA_PROJECT_IDS?: string
  FIGMA_CLIENT_ID?: string
  FIGMA_CLIENT_SECRET?: string
}
const providers = ['github', 'figma', 'cloudflare', 'drive'] as const
type Provider = (typeof providers)[number]
type Credential = {
  token?: string
  refresh?: string
  expires?: number
  installation?: string
  identity?: string
  folder?: string
  publicGithub?: boolean
  account?: string
}
const providerRule = z.enum(providers)
const random = () => base64url.encode(crypto.getRandomValues(new Uint8Array(32)))
function key(s: Context) {
  const k = s.keys.INTEGRATION_KEY
  if (!k) fail(503, '接続用の暗号化キーが未設定です。')
  const bytes = base64url.decode(k)
  if (bytes.length !== 32) fail(503, '接続用の暗号化キーを確認してください。')
  return bytes
}
const appConfigured = (s: Context) =>
  !s.personal &&
  !!(
    s.keys.GITHUB_APP_SLUG &&
    s.keys.GITHUB_APP_ID &&
    s.keys.GITHUB_APP_PRIVATE_KEY &&
    s.keys.GITHUB_INSTALL_ACCOUNT
  )
const publicGithub = (s: Context) =>
  !!(s.keys.GITHUB_LOGIN_CLIENT_ID && s.keys.GITHUB_LOGIN_CLIENT_SECRET)
function configured(s: Context, p: Provider) {
  const k = s.keys
  if (s.local || !k.INTEGRATION_KEY) return false
  if (p === 'github') return appConfigured(s) || publicGithub(s)
  if (p === 'figma') return !!(k.FIGMA_CLIENT_ID && k.FIGMA_CLIENT_SECRET)
  if (p === 'drive') return !!(k.DRIVE_CLIENT_ID && k.DRIVE_CLIENT_SECRET && k.DRIVE_TIER === 'standard')
  return !!(
    k.CLOUDFLARE_OAUTH_CLIENT_ID &&
    k.CLOUDFLARE_OAUTH_CLIENT_SECRET &&
    /^[a-f0-9]{32}$/i.test(k.CLOUDFLARE_OAUTH_ACCOUNT || '')
  )
}
export async function connectionStatus(s: Context) {
  const { results } = await sql(
    s,
    'SELECT provider FROM credentials WHERE workspace=? AND connected=1',
  ).all<{ provider: Provider }>()
  const gas = await gasState(s)
  const useGas =
    gasEnabled(s) && !(configured(s, 'drive') && results.some((r) => r.provider === 'drive'))
  return providers.map((provider) => ({
    provider,
    ready: provider === 'drive' && useGas ? !!gas && !gas.paused : configured(s, provider),
    ...(provider === 'drive' && useGas
      ? {
          mode: 'gas',
          gasChecked: gas?.checked || 0,
          gasSuccess: gas?.success || 0,
          paused: !!gas?.paused,
          oauthReady: configured(s, 'drive'),
        }
      : {}),
    ...(provider === 'figma' &&
    configured(s, provider) &&
    !s.keys.FIGMA_TEAM_IDS &&
    !s.keys.FIGMA_PROJECT_IDS
      ? { selectionSetup: 'figma-projects' }
      : {}),
    ...(provider === 'github' && !appConfigured(s) && publicGithub(s) ? { access: 'public-read' } : {}),
    restriction: s.local
      ? 'local'
      : s.personal && provider === 'github' && !publicGithub(s)
        ? 'personal'
        : undefined,
    connected:
      provider === 'drive' && useGas
        ? !!gas && !gas.paused
        : results.some((x) => x.provider === provider),
  }))
}
async function readSecret(s: Context, p: Provider, includeDisconnected = false) {
  const record = await sql(
    s,
    'SELECT secret,connected FROM credentials WHERE workspace=? AND provider=?',
    p,
  ).first<{ secret: string; connected: number }>()
  if (!record || (!includeDisconnected && !record.connected)) return
  const { plaintext } = await compactDecrypt(record.secret, key(s))
  const decoded = JSON.parse(new TextDecoder().decode(plaintext))
  if (decoded.workspace !== s.workspace || decoded.provider !== p)
    fail(503, '認証情報を読み込めません。')
  return { value: decoded.value as Credential, record: record.secret }
}
async function writeSecret(
  s: Context,
  p: Provider,
  value: Credential,
  connected = true,
  expected?: string,
) {
  const secret = await new CompactEncrypt(
    new TextEncoder().encode(JSON.stringify({ workspace: s.workspace, provider: p, value })),
  )
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .encrypt(key(s))
    .catch(() => fail(503, '連携情報を暗号化できませんでした。'))
  if (p === 'github') invalidatePublicCache(s.workspace)
  if (expected) {
    const result = await s.db
      .prepare(
        'UPDATE credentials SET secret=?,connected=? WHERE workspace=? AND provider=? AND secret=?',
      )
      .bind(secret, Number(connected), s.workspace, p, expected)
      .run()
    if (p === 'github') invalidatePublicCache(s.workspace)
    return result
  }
  const result = await sql(
    s,
    'INSERT INTO credentials VALUES(?,?,?,?) ON CONFLICT(workspace,provider) DO UPDATE SET secret=excluded.secret,connected=excluded.connected',
    p,
    secret,
    Number(connected),
  )
    .run()
    .catch(() => fail(503, '連携情報を保存できませんでした。'))
  if (p === 'github') invalidatePublicCache(s.workspace)
  return result
}
async function checked<T>(url: string, init: RequestInit = {}) {
  return checkedResponse<T>(await fetch(url, { ...init, redirect: 'manual' }))
}
async function checkedResponse<T>(r: Response) {
  if (r.status === 429) fail(429, '連携先の利用上限に達しました。時間をおいて再試行してください。')
  if (!r.ok) fail(502, '連携先の認証または権限を確認してください。')
  return (await r.json()) as T
}
type GitHubInstallation = { id: number; account?: { login?: string }; suspended_at?: string }

async function githubApp(s: Context, path: string, options: RequestInit = {}) {
  const { GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY } = s.keys
  const signing = await importPKCS8(
    GITHUB_APP_PRIVATE_KEY!.trim().replaceAll('\\n', '\n'),
    'RS256',
  ).catch(() => fail(503, 'GitHub App の署名鍵を読み込めません。'))
  const jwt = await new SignJWT({})
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer(GITHUB_APP_ID!)
    .setIssuedAt(Math.floor(Date.now() / 1000) - 30)
    .setExpirationTime('5m')
    .sign(signing)
    .catch(() => fail(503, 'GitHub App の認証要求に署名できません。'))
  return fetch(`https://api.github.com/${path}`, {
    ...options,
    redirect: 'manual',
    headers: {
      Authorization: 'Bearer ' + jwt,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Plot',
      'Content-Type': 'application/json',
    },
  }).catch(() => fail(502, 'GitHub API に接続できませんでした。'))
}
async function saveGitHubInstallation(s: Context, install: GitHubInstallation) {
  if (
    !Number.isSafeInteger(install.id) ||
    install.id < 1 ||
    install.suspended_at ||
    install.account?.login?.toLowerCase() !== s.keys.GITHUB_INSTALL_ACCOUNT?.toLowerCase()
  )
    fail(403, '許可された GitHub アカウントの有効なインストールを選んでください。')
  await writeSecret(s, 'github', { installation: String(install.id) })
}
const endpoints = {
  cloudflare: {
    auth: 'https://dash.cloudflare.com/oauth2/auth',
    token: 'https://dash.cloudflare.com/oauth2/token',
    scope: 'workers-scripts.metadata_read page.read offline_access',
  },
  figma: {
    auth: 'https://www.figma.com/oauth',
    token: 'https://api.figma.com/v1/oauth/token',
    scope: 'file_content:read',
  },
  drive: {
    auth: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    scope: 'https://www.googleapis.com/auth/drive.file',
  },
}
type OAuthProvider = keyof typeof endpoints
function oid(s: Context, p: OAuthProvider) {
  if (p === 'cloudflare')
    return [s.keys.CLOUDFLARE_OAUTH_CLIENT_ID!, s.keys.CLOUDFLARE_OAUTH_CLIENT_SECRET!]
  return p === 'figma'
    ? [s.keys.FIGMA_CLIENT_ID!, s.keys.FIGMA_CLIENT_SECRET!]
    : [s.keys.DRIVE_CLIENT_ID!, s.keys.DRIVE_CLIENT_SECRET!]
}
const callback = (origin: string, p: Provider) => origin + '/api/integrations/' + p + '/callback'
async function exchange(s: Context, p: OAuthProvider, parameters: Record<string, string>) {
  const [id, secret] = oid(s, p)
  const body = new URLSearchParams(parameters)
  if (p !== 'figma') {
    body.set('client_id', id)
    body.set('client_secret', secret)
  }
  const figmaRefresh = p === 'figma' && parameters.grant_type === 'refresh_token'
  if (figmaRefresh) body.delete('grant_type')
  const token = await checked<{ access_token?: string; refresh_token?: string; expires_in?: number }>(
    figmaRefresh ? 'https://api.figma.com/v1/oauth/refresh' : endpoints[p].token,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        ...(p === 'figma' ? { Authorization: 'Basic ' + btoa(id + ':' + secret) } : {}),
      },
      body,
    },
  )
  if (!token.access_token) fail(502, '連携先がアクセストークンを発行しませんでした。')
  return {
    token: token.access_token,
    refresh: token.refresh_token,
    expires: Date.now() + Number(token.expires_in || 3600) * 1000,
  }
}
async function start(s: Context, p: Provider, origin: string) {
  const githubOAuth = p === 'github' && !appConfigured(s)
  const state = (githubOAuth ? 'resource-' : '') + random(),
    verifier = random()
  await sql(
    s,
    `INSERT INTO authorization_requests VALUES(?,?,?,?,?,?)
   ON CONFLICT(workspace,subject,provider) DO UPDATE SET state=excluded.state,verifier=excluded.verifier,expires=excluded.expires`,
    s.actor,
    p,
    state,
    verifier,
    Date.now() + 600000,
  ).run()
  if (p === 'github' && githubOAuth) {
    const challenge = base64url.encode(
      new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))),
    )
    return (
      'https://github.com/login/oauth/authorize?' +
      new URLSearchParams({
        client_id: s.keys.GITHUB_LOGIN_CLIENT_ID!,
        redirect_uri: origin + '/auth/github/callback',
        scope: 'read:user',
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256',
      })
    )
  }
  if (p === 'github') {
    if (!/^[a-z0-9-]+$/i.test(s.keys.GITHUB_APP_SLUG!)) fail(503, 'GitHub App 名を確認してください。')
    return 'https://github.com/apps/' + s.keys.GITHUB_APP_SLUG + '/installations/new?state=' + state
  }
  const challenge = base64url.encode(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))),
  )
  const params = new URLSearchParams({
    client_id: oid(s, p)[0],
    redirect_uri: callback(origin, p),
    scope:
      p === 'figma'
        ? [
            endpoints.figma.scope,
            ...(s.keys.FIGMA_TEAM_IDS
              ? ['folders:read', 'folder_metadata:read']
              : s.keys.FIGMA_PROJECT_IDS
                ? ['folder_metadata:read']
                : []),
          ].join(' ')
        : endpoints[p].scope,
    state,
    response_type: 'code',
    code_challenge: challenge,
    code_challenge_method: 'S256',
  })
  if (p === 'drive') {
    params.set('access_type', 'offline')
    params.set('prompt', 'consent')
  }
  return endpoints[p].auth + '?' + params
}
async function complete(s: Context, p: Provider, url: URL) {
  const state = url.searchParams.get('state') || ''
  const saved = await sql(
    s,
    `DELETE FROM authorization_requests WHERE workspace=? AND subject=? AND provider=? AND state=? AND expires>?
 RETURNING verifier`,
    s.actor,
    p,
    state,
    Date.now(),
  ).first<{ verifier: string }>()
  if (!saved) fail(403, '接続の有効期限が切れました。')
  if (p === 'github' && state.startsWith('resource-')) {
    if (!publicGithub(s) || appConfigured(s)) fail(403, 'GitHub の接続設定が変わりました。')
    const code = z.string().min(1).max(2000).parse(url.searchParams.get('code'))
    const grant = await checked<{ access_token?: string }>(
      'https://github.com/login/oauth/access_token',
      {
        method: 'POST',
        headers: { Accept: 'application/json' },
        body: new URLSearchParams({
          client_id: s.keys.GITHUB_LOGIN_CLIENT_ID!,
          client_secret: s.keys.GITHUB_LOGIN_CLIENT_SECRET!,
          code,
          code_verifier: saved.verifier,
          redirect_uri: url.origin + '/auth/github/callback',
        }),
      },
    )
    if (!grant.access_token) fail(403, 'GitHub の連携は許可されませんでした。')
    await writeSecret(s, p, { token: grant.access_token, publicGithub: true })
    return
  }
  if (p === 'github') {
    const id = z
      .string()
      .regex(/^\d{1,20}$/)
      .parse(url.searchParams.get('installation_id'))
    const install = await checkedResponse<GitHubInstallation>(
      await githubApp(s, 'app/installations/' + id),
    )
    await saveGitHubInstallation(s, install)
    return
  }
  const code = z.string().min(1).max(2000).parse(url.searchParams.get('code'))
  const response = await exchange(s, p, {
    code,
    code_verifier: saved.verifier,
    redirect_uri: callback(url.origin, p),
    grant_type: 'authorization_code',
  })
  if (!response.refresh) fail(502, '更新用トークンを取得できませんでした。接続をやり直してください。')
  if (p === 'figma') {
    await sql(s, 'DELETE FROM remote_cache WHERE workspace=?').run()
    await writeSecret(s, p, response)
    return
  }
  if (p === 'cloudflare') {
    const account = s.keys.CLOUDFLARE_OAUTH_ACCOUNT!
    const headers = { Authorization: 'Bearer ' + response.token }
    const base = 'https://api.cloudflare.com/client/v4/accounts/' + account
    const services = await Promise.all(
      ['/workers/scripts', '/pages/projects?per_page=1'].map((path) =>
        fetch(base + path, { headers, redirect: 'manual' }),
      ),
    )
    if (!services.some((result) => result.ok)) fail(403, '対象アカウントの読み取り権限が必要です。')
    await writeSecret(s, p, { ...response, account })
    return
  }
  const headers = { Authorization: 'Bearer ' + response.token }
  const who = await checked<{ user?: { permissionId?: string } }>(
    'https://www.googleapis.com/drive/v3/about?fields=user(permissionId)',
    { headers },
  )
  const identity = who.user?.permissionId
  if (!identity) fail(502, 'Google Drive のアカウントを確認できません。')
  const old = (await readSecret(s, p, true))?.value
  if (old?.identity && old.identity !== identity)
    fail(409, '前回と同じ Google アカウントを選んでください。')
  let folder = old?.folder
  if (folder) {
    const existing = await checked<{ trashed?: boolean }>(
      'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(folder) + '?fields=trashed',
      { headers },
    )
    if (existing.trashed) fail(409, 'Google Drive のゴミ箱から保存フォルダを復元してください。')
  } else {
    folder = (
      await checked<{ id: string }>('https://www.googleapis.com/drive/v3/files?fields=id', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Plot', mimeType: 'application/vnd.google-apps.folder' }),
      })
    ).id
  }
  await writeSecret(s, p, { refresh: response.refresh, identity, folder })
}
export function integrationRoutes<E extends object>(app: Hono<AuthContext<E>>) {
  app.get('/api/integrations', async (c) => c.json(await connectionStatus(c.var.session)))
  app.post('/api/integrations/:p', async (c) => {
    const s = c.var.session
    owner(s)
    const p = providerRule.parse(c.req.param('p'))
    if (!configured(s, p)) fail(503, '連携に必要な設定を確認してください。')
    const { action } = z.object({ action: z.enum(['connect', 'disconnect']) }).parse(await c.req.json())
    if (action === 'disconnect') {
      if (p === 'github') invalidatePublicCache(s.workspace)
      const old = await readSecret(s, p)
      if (old)
        await writeSecret(
          s,
          p,
          p === 'drive' ? { folder: old.value.folder, identity: old.value.identity } : {},
          false,
          old.record,
        )
      if (p === 'figma') await sql(s, 'DELETE FROM remote_cache WHERE workspace=?').run()
      await sql(s, 'DELETE FROM authorization_requests WHERE workspace=? AND provider=?', p).run()
      return c.json({ ok: true })
    }
    if (p === 'github' && appConfigured(s)) {
      const accountName = encodeURIComponent(s.keys.GITHUB_INSTALL_ACCOUNT!)
      const existing = await githubApp(s, 'users/' + accountName + '/installation')
      if (existing.status !== 404) {
        await saveGitHubInstallation(s, await checkedResponse<GitHubInstallation>(existing))
        return c.json({ ok: true })
      }
    }
    return c.json({ url: await start(s, p, new URL(c.req.url).origin) })
  })
  app.get('/api/integrations/:p/callback', async (c) => {
    const s = c.var.session
    owner(s)
    const p = providerRule.parse(c.req.param('p'))
    if (!configured(s, p)) fail(404, '連携先が見つかりません。')
    try {
      await complete(s, p, new URL(c.req.url))
      return c.redirect('/#/settings/connections/' + p + '?status=connected', 303)
    } catch {
      return c.redirect('/#/settings/connections/' + p + '?status=failed', 303)
    }
  })
}
export async function serviceCredential(s: Context, p: Provider) {
  if (!configured(s, p)) {
    if (p === 'github') invalidatePublicCache(s.workspace)
    return
  }
  const saved = await readSecret(s, p)
  if (!saved) {
    if (p === 'github') invalidatePublicCache(s.workspace)
    return
  }
  const { value } = saved
  if (p === 'github') {
    if (value.publicGithub && value.token && publicGithub(s))
      return { token: value.token, publicOnly: true, cacheIdentity: saved.record }
    if (!appConfigured(s) || !value.installation) return
    return {
      token: (
        await checkedResponse<{ token: string }>(
          await githubApp(s, 'app/installations/' + value.installation + '/access_tokens', {
            method: 'POST',
          }),
        )
      ).token,
    }
  }
  if (value.token && value.expires && value.expires > Date.now() + 30000)
    return { token: value.token, account: value.account }
  if (!value.refresh) fail(503, '連携先に再接続してください。')
  const next = await exchange(s, p, { grant_type: 'refresh_token', refresh_token: value.refresh })
  const update = await writeSecret(
    s,
    p,
    { ...value, ...next, refresh: next.refresh || value.refresh },
    true,
    saved.record,
  )
  if (!update.meta.changes) fail(409, '接続状態が変わりました。もう一度開き直してください。')
  return { token: next.token, account: value.account }
}
export async function connectedDrive(s: Context) {
  if (!configured(s, 'drive')) return
  const saved = await readSecret(s, 'drive')
  if (!saved) return
  return drive(s, {
    ...s.keys,
    DRIVE_REFRESH_TOKEN: saved.value.refresh,
    DRIVE_FOLDER_ID: saved.value.folder,
    UPLOAD_KEY: s.keys.INTEGRATION_KEY,
  })
}
