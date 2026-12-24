import { gasState } from './gas.ts'
import { z } from 'zod'
import { idSchema, safeURL, type Entry } from '../shared/model.ts'
import type { FigmaNode, FigmaTree } from '../shared/resources.ts'
import type { Remote } from '../shared/service.ts'
import { serviceCredential } from './integrations.ts'
import { get, owner, sql, fail, type Context } from './store.ts'
async function target(c: Context, id: string) {
  owner(c)
  const item = await get(c, idSchema.parse(id))
  if (
    item?.kind !== 'connection' ||
    item.deleted ||
    !item.target ||
    !item.provider ||
    (await get(c, item.project!))?.deleted
  )
    fail(404, '連携先が見つかりません。')
  const allow = c.keys.ALLOWED_TARGETS?.split(',').map((x) => x.trim())
  if (allow && !allow.includes(item.provider + ':' + item.target))
    fail(403, 'この連携先の API は許可されていません。')
  return item
}
async function client(c: Context, item: Entry) {
  const k = c.keys,
    p = item.provider,
    t = item.target!
  const credential = await serviceCredential(
    c,
    p === 'github' || p === 'figma' || p === 'drive' ? p : 'cloudflare',
  )
  const key =
    credential?.token ||
    (p === 'github'
      ? k.GITHUB_TOKEN
      : p === 'figma'
        ? k.FIGMA_TOKEN
        : p === 'drive'
          ? undefined
          : k.CF_API_TOKEN)
  const account = credential?.account || k.CF_ACCOUNT
  if (!key || (!['github', 'figma', 'drive'].includes(p!) && !account)) fail(503, '未接続です。')
  const base =
    p === 'github'
      ? 'https://api.github.com/repos/' + t
      : p === 'drive'
        ? 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(t)
        : p === 'figma'
          ? t.startsWith('https://www.figma.com/files/project/')
            ? 'https://api.figma.com/v2/folders/' + t.split('/').pop()
            : 'https://api.figma.com/v1/files/' + new URL(t).pathname.split('/')[2]
          : 'https://api.cloudflare.com/client/v4/accounts/' +
            account +
            (p === 'pages' ? '/pages/projects/' : '/workers/scripts/') +
            t
  if (p === 'github' && credential?.publicOnly) {
    const res = await fetch(base, {
      redirect: 'manual',
      headers: { 'User-Agent': 'Plot', Authorization: 'Bearer ' + key },
    })
    if (!res.ok || ((await res.json()) as { private?: boolean }).private !== false)
      fail(403, '公開リポジトリのみ参照できます。')
  }
  const cloudflareReadOnly = (p === 'pages' || p === 'worker') && !!credential
  const readOnly = !!credential?.publicOnly || cloudflareReadOnly
  const request = async (path: string, method = 'GET', body?: unknown) => {
    if (readOnly && method !== 'GET')
      fail(
        403,
        cloudflareReadOnly
          ? 'このCloudflare連携は読み取り専用です。'
          : 'このGitHub連携は読み取り専用です。',
      )
    const options: RequestInit = {
      method,
      redirect: 'manual',
      headers: {
        'User-Agent': 'Plot',
        'Content-Type': 'application/json',
        ...(p === 'figma' && !credential
          ? { 'X-Figma-Token': key }
          : { Authorization: 'Bearer ' + key }),
      },
      body: body ? JSON.stringify(body) : undefined,
    }
    let res = await fetch(base + path, { ...options, signal: AbortSignal.timeout(15000) })
    if (p === 'github' && method === 'GET' && [301, 302, 307, 308].includes(res.status)) {
      const location = res.headers.get('Location')
      if (location) {
        const redirect = new URL(location, base)
        if (
          redirect.origin === 'https://api.github.com' &&
          !redirect.username &&
          !redirect.password &&
          /^\/(repositories\/\d+|repos\/[^/]+\/[^/]+)\//.test(redirect.pathname)
        ) {
          res = await fetch(redirect, options)
        }
      }
    }
    if (res.status === 429 || (res.headers.get('x-ratelimit-remaining') === '0' && !res.ok))
      fail(429, 'API の利用上限に達しました。制限の解除後に再試行してください。')
    if (p === 'github' && method === 'GET' && path.startsWith('/commits?') && res.status === 409) {
      const error = (await res
        .clone()
        .json()
        .catch(() => null)) as { message?: string } | null
      if (error?.message === 'Git Repository is empty.') return []
    }
    if (!res.ok)
      fail(
        502,
        res.status === 403 || res.status === 401
          ? '連携先の認証と権限を確認してください。'
          : '連携先で処理できませんでした。',
      )
    const data = await res.json()
    if (data?.success === false) fail(502, '連携先で処理できませんでした。')
    return data
  }
  return Object.assign(request, { readOnly })
}
type Api = Awaited<ReturnType<typeof client>>
async function checks(call: Api, sha: string) {
  const data = await call('/commits/' + sha + '/check-runs')
  return (
    data.check_runs
      .map(
        (r: { name: string; conclusion: string; status: string }) =>
          r.name + ' ' + (r.conclusion || r.status),
      )
      .join('、') || 'チェックなし'
  )
}
export async function inspect(c: Context, id: string): Promise<Remote[]> {
  const item = await target(c, id)
  if (item.provider === 'drive' && (await gasState(c))) {
    const state = await gasState(c)
    if (!state?.paused) {
      const row = await sql(
        c,
        'SELECT name,stamp FROM gas_links WHERE workspace=? AND drive_id=? ORDER BY stamp DESC LIMIT 1',
        item.target!,
      ).first<{ name: string; stamp: number }>()
      if (row)
        return [
          {
            type: 'ファイル',
            label: row.name,
            date: new Date(row.stamp).toISOString(),
            state: 'Plot専用フォルダ',
            url: 'https://drive.google.com/open?id=' + encodeURIComponent(item.target!),
          },
        ]
    }
  }
  const call = await client(c, item)
  const rows: Remote[] = []
  if (item.provider === 'github') {
    const [pulls, issues, branches, commits] = await Promise.all(
      [
        '/pulls?state=all&per_page=8',
        '/issues?per_page=10',
        '/branches?per_page=10',
        '/commits?per_page=10',
      ].map((path) => call(path)),
    )
    for (const pr of pulls) {
      rows.push({
        type: 'PR',
        id: String(pr.number),
        label: '#' + pr.number + ' ' + pr.title,
        url: pr.html_url,
        sha: pr.head.sha,
        mergeSha: pr.merged_at ? pr.merge_commit_sha : undefined,
        branch: pr.head.ref,
        base: pr.base.ref,
        state: pr.merged_at ? 'マージ済み' : pr.state === 'open' ? '未マージ' : 'クローズ',
        date: pr.merged_at || undefined,
      })
    }
    for (const i of issues)
      if (!i.pull_request)
        rows.push({
          type: 'Issue',
          id: String(i.number),
          label: '#' + i.number + ' ' + i.title,
          url: i.html_url,
          state: i.state,
        })
    for (const b of branches) rows.push({ type: 'ブランチ', label: b.name, sha: b.commit.sha })
    for (const r of commits)
      rows.push({
        type: 'コミット',
        label: r.commit.message,
        url: r.html_url,
        sha: r.sha,
        date: r.commit.author.date,
      })
  } else if (item.provider === 'drive') {
    const f = await call('?fields=id,name,mimeType,modifiedTime,size,trashed,webViewLink')
    if (f.trashed) fail(404, 'このファイルはGoogle Driveのゴミ箱にあります。')
    rows.push({
      type: f.mimeType === 'application/vnd.google-apps.folder' ? 'フォルダ' : 'ファイル',
      label: f.name,
      date: f.modifiedTime,
      state: f.size ? f.size + ' B' : undefined,
      url: f.webViewLink,
    })
  } else if (
    item.provider === 'figma' &&
    item.target!.startsWith('https://www.figma.com/files/project/')
  ) {
    const folder = await call('/meta')
    rows.push({
      type: 'プロジェクト',
      label: folder.name,
      date: folder.updated_at,
      state: typeof folder.file_count === 'number' ? folder.file_count + 'ファイル' : undefined,
    })
    if (c.keys.FIGMA_TEAM_IDS) {
      const files = await call('/files')
      await cacheWrite(
        c,
        'figma-folder:' + item.id + ':' + item.version,
        (files.files || []).map((f: { key: string }) => f.key),
        5 * 60000,
      )
      for (const f of (files.files || []).slice(0, 100))
        rows.push({
          type: 'デザイン',
          label: f.name,
          id: f.key,
          url: 'https://www.figma.com/design/' + encodeURIComponent(f.key),
          date: f.last_modified,
        })
    }
  } else if (item.provider === 'figma') {
    rows.push({
      type: 'デザイン',
      label: item.name,
      id: new URL(item.target!).pathname.split('/')[2],
      url: item.target,
    })
  } else {
    const data = await call('/deployments')
    for (const d of (data.result.deployments ?? data.result).slice(0, 20)) {
      const meta = d.deployment_trigger?.metadata
      rows.push({
        type: 'デプロイ',
        label: d.id,
        id: d.id,
        url: d.url,
        sha: meta?.commit_hash,
        branch: meta?.branch,
        environment: d.environment,
        state: d.latest_stage?.status || d.strategy,
        date: d.created_on,
        action:
          item.provider === 'pages' &&
          meta?.commit_hash &&
          !call.readOnly &&
          c.keys.ALLOW_ACTIONS === 'yes'
            ? 'retry'
            : undefined,
      })
    }
  }
  return rows.map((row) => ({ ...row, url: row.url && safeURL(row.url) ? row.url : undefined }))
}
export async function execute(c: Context, id: string, body: unknown) {
  const item = await target(c, id)
  if (c.keys.ALLOW_ACTIONS !== 'yes') fail(403, '外部操作は無効です。')
  const a = z
    .object({
      op: idSchema,
      version: z.int(),
      action: z.enum(['merge', 'retry']),
      id: z.string().regex(/^[a-zA-Z0-9-]+$/),
      sha: z.string().regex(/^[a-f0-9]{40}$/i),
      base: z.string(),
      checks: z.string(),
      confirmed: z.literal(true),
    })
    .parse(body)
  if (a.version !== item.version) fail(409, '連携先が変更されました。')
  const call = await client(c, item)
  if (call.readOnly)
    fail(
      403,
      item.provider === 'github'
        ? 'このGitHub連携は読み取り専用です。'
        : 'このCloudflare連携は読み取り専用です。',
    )
  if (a.action === 'merge' && item.provider === 'github') {
    const pr = await call('/pulls/' + a.id)
    if (
      pr.base.ref !== a.base ||
      pr.head.sha !== a.sha ||
      pr.state !== 'open' ||
      pr.draft ||
      (await checks(call, a.sha)) !== a.checks.split('、レビュー')[0]
    )
      fail(409, 'PR の内容またはチェック結果が変わりました。')
  } else if (a.action === 'retry' && item.provider === 'pages') {
    const { result } = await call('/deployments/' + a.id)
    if (result.environment !== a.base || result.deployment_trigger?.metadata?.commit_hash !== a.sha)
      fail(409, 'デプロイ対象が変わりました。')
  } else fail(403, 'この操作は許可されていません。')
  const started = await sql(
    c,
    'INSERT OR IGNORE INTO actions VALUES(?,?,?,?,?,?,?)',
    a.op,
    id,
    c.actor,
    a.action + ' ' + a.id + ' ' + a.base + ' ' + a.sha,
    '結果未確認',
    Date.now(),
  ).run()
  if (!started.meta.changes) fail(409, '送信済みの操作です。連携先で結果を確認してください。')
  const result =
    a.action === 'merge'
      ? await call('/pulls/' + a.id + '/merge', 'PUT', { sha: a.sha })
      : await call('/deployments/' + a.id + '/retry', 'POST')
  if (a.action === 'merge' && !result.merged)
    fail(409, 'マージされませんでした。GitHub の状態を確認してください。')
  const outcome = a.action === 'merge' ? 'マージ済み' : '再デプロイを受け付けました'
  await c.db
    .prepare('UPDATE actions SET outcome=? WHERE workspace=? AND id=?')
    .bind(outcome, c.workspace, a.op)
    .run()
  return { outcome }
}

export async function inspectDetail(c: Context, id: string, kind?: string, ref?: string) {
  const i = await target(c, id)
  if (i.provider !== 'github') fail(400, 'GitHubの連携先を選んでください。')
  const type = z.enum(['PR', 'Issue', 'ブランチ', 'コミット']).parse(kind)
  const key = z.string().max(255).min(1).parse(ref)
  const call = await client(c, i)
  if (type === 'PR' || type === 'Issue') {
    if (!/^[1-9]\d{0,10}$/.test(key)) fail(400, '番号を確認してください。')
    const row = await call((type === 'PR' ? '/pulls/' : '/issues/') + key)
    const facts: [string, string][] = [
      ['状態', row.merged_at ? 'マージ済み' : row.state === 'open' ? 'オープン' : 'クローズ'],
    ]
    if (row.user?.login) facts.push(['作成者', row.user.login])
    if (row.base?.ref && row.head?.ref) facts.push(['ブランチ', row.head.ref + ' → ' + row.base.ref])
    if (type === 'PR') {
      const [summary, reviews] = await Promise.all([
        checks(call, row.head.sha).catch(() => 'チェック取得不可'),
        call('/pulls/' + key + '/reviews').catch(() => []),
      ])
      return {
        title: row.title,
        body: String(row.body || '').slice(0, 16000),
        facts,
        checks: [summary, ...reviews.map((r: { state: string }) => r.state)].join('、レビュー'),
        action:
          !call.readOnly && row.state === 'open' && !row.draft && summary !== 'チェック取得不可'
            ? 'merge'
            : undefined,
        sha: row.head.sha,
        base: row.base.ref,
      }
    }
    return { title: row.title, body: String(row.body || '').slice(0, 16000), facts }
  }
  if (type === 'コミット') {
    if (!/^[a-f0-9]{40}$/i.test(key)) fail(400, 'コミットを選び直してください。')
    const row = await call('/commits/' + key)
    return {
      title: row.commit.message.split('\n')[0],
      body: row.commit.message.split('\n').slice(1).join('\n').trim(),
      facts: [
        ['SHA', row.sha],
        ['作成者', row.commit.author?.name || '−'],
        ['変更', `+${row.stats?.additions || 0} / −${row.stats?.deletions || 0}`],
      ],
      files: (row.files || []).slice(0, 100).map((x: { filename: string }) => x.filename),
    }
  }
  if (key === '.' || key === '..' || /[\u0000-\u001f]/.test(key))
    fail(400, 'ブランチを選び直してください。')
  const row = await call('/branches/' + encodeURIComponent(key))
  return {
    title: row.name,
    body: row.commit?.commit?.message,
    facts: [
      ['先頭のコミット', row.commit?.sha],
      ['ブランチ保護', row.protected ? 'あり' : 'なし'],
    ],
  }
}

const fileKeyRule = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/)
const nodeRule = z.string().regex(/^[a-zA-Z0-9:;_-]{1,200}$/)
async function figmaFile(c: Context, id: string, file?: string) {
  const item = await target(c, id)
  if (item.provider !== 'figma') fail(400, 'Figmaの連携先を選んでください。')
  let key: string
  if (item.target!.startsWith('https://www.figma.com/files/project/')) {
    key = fileKeyRule.parse(file)
    // The file must actually belong to the linked folder. Never trust arbitrary keys from the browser.
    const call = await client(c, item)
    const cacheKey = 'figma-folder:' + item.id + ':' + item.version
    let files = await cacheRead<string[]>(c, cacheKey)
    if (!files) {
      const data = await call('/files')
      files = (data.files || [])
        .map((f: { key: string }) => f.key)
        .filter((key: string) => fileKeyRule.safeParse(key).success)
      await cacheWrite(c, cacheKey, files, 5 * 60000)
    }
    if (!files?.includes(key)) fail(404, 'このプロジェクトのファイルではありません。')
  } else {
    key = fileKeyRule.parse(new URL(item.target!).pathname.split('/')[2])
    if (file && file !== key) fail(404, 'この連携先のファイルではありません。')
  }
  // Check connection before returning even cached private information.
  const credential = await serviceCredential(c, 'figma')
  const token = credential?.token || c.keys.FIGMA_TOKEN
  if (!token) fail(503, 'Figmaは未接続です。')
  return {
    key,
    cacheKey: 'figma:' + item.id + ':' + item.version + ':' + key,
    headers: (credential
      ? { Authorization: 'Bearer ' + token }
      : { 'X-Figma-Token': token }) as HeadersInit,
  }
}
async function cacheRead<T>(c: Context, key: string): Promise<T | undefined> {
  const row = await sql(
    c,
    'SELECT data FROM remote_cache WHERE workspace=? AND target=? AND expires>?',
    key,
    Date.now(),
  ).first<{ data: string }>()
  return row ? (JSON.parse(row.data) as T) : undefined
}
async function cacheWrite(c: Context, key: string, data: unknown, ttl: number) {
  const encoded = JSON.stringify(data)
  if (encoded.length <= 500000)
    await sql(
      c,
      'INSERT OR REPLACE INTO remote_cache VALUES (?,?,?,?)',
      key,
      Date.now() + ttl,
      encoded,
    ).run()
}
async function figmaRequest(path: string, headers: HeadersInit) {
  const res = await fetch('https://api.figma.com/v1/' + path, {
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  })
  if (res.status === 429) fail(429, 'FigmaのAPI利用上限に達しました。')
  if (!res.ok) fail(502, 'Figmaの読み取り権限を確認してください。')
  return res.json()
}
export async function figmaTree(
  c: Context,
  id: string,
  file?: string,
  refresh = false,
): Promise<FigmaTree> {
  const f = await figmaFile(c, id, file)
  const cacheKey = f.cacheKey + ':tree'
  if (refresh)
    await sql(
      c,
      'DELETE FROM remote_cache WHERE workspace=? AND target LIKE ?',
      f.cacheKey + ':image:%',
    ).run()
  const cached = await cacheRead<FigmaTree>(c, cacheKey)
  if (cached && !refresh) return cached
  const data = await figmaRequest('files/' + f.key + '?depth=5', f.headers)
  let remaining = 2500,
    truncated = false
  function compact(n: any, depth: number): FigmaNode | undefined {
    if (--remaining < 0) {
      truncated = true
      return
    }
    if (!nodeRule.safeParse(n.id).success) return
    if (
      depth >= 5 &&
      ['FRAME', 'GROUP', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE', 'SECTION'].includes(n.type)
    )
      truncated = true
    return {
      id: n.id,
      name: String(n.name || '').slice(0, 255),
      type: String(n.type || '').slice(0, 60),
      children: (Array.isArray(n.children) ? n.children : [])
        .map((child: any) => compact(child, depth + 1))
        .filter(Boolean),
    }
  }
  const tree = {
    name: String(data.name || '').slice(0, 255),
    pages: (data.document?.children || []).map((n: any) => compact(n, 1)).filter(Boolean),
    truncated,
  }
  await cacheWrite(c, cacheKey, tree, 7 * 86400000)
  return tree
}
function imageHost(value: string) {
  try {
    const u = new URL(value)
    // Figma's image export storage, not a general-purpose URL proxy.
    return (
      u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      !u.port &&
      (u.hostname === 's3-alpha-sig.figma.com' ||
        u.hostname === 'figma-alpha-api.s3.amazonaws.com' ||
        /^figma-alpha-api\.s3[.-][a-z0-9-]+\.amazonaws\.com$/.test(u.hostname))
    )
  } catch {
    return false
  }
}
export async function figmaImage(c: Context, id: string, file?: string, node?: string) {
  const f = await figmaFile(c, id, file)
  const n = nodeRule.parse(node)
  const cacheKey = f.cacheKey + ':image:' + n
  let url = await cacheRead<string>(c, cacheKey)
  if (!url || !imageHost(url)) {
    const data = await figmaRequest(
      'images/' + f.key + '?' + new URLSearchParams({ ids: n, format: 'png', scale: '1' }),
      f.headers,
    )
    url = data.images?.[n]
    if (!url || !imageHost(url)) fail(404, 'このレイヤーのプレビューを取得できません。')
    await cacheWrite(c, cacheKey, url, 86400000)
  }
  const image = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) })
  if (
    !image.ok ||
    !image.headers.get('Content-Type')?.toLowerCase().startsWith('image/png') ||
    !image.body
  )
    fail(502, 'プレビューを読み込めませんでした。')
  return new Response(image.body, {
    headers: {
      'Content-Type': 'image/png',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
