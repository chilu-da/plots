import { gasState } from './gas.ts'
import { publicList } from './public-cache.ts'
import { sql } from './store.ts'
import { z } from 'zod'
import { services, validService } from '../shared/model.ts'
import type { Resource, ResourcePage, Service } from '../shared/resources.ts'
import { serviceCredential } from './integrations.ts'
import { fail, owner, type Context } from './store.ts'

const bounded = (s: unknown, max = 255) => (typeof s === 'string' ? s.slice(0, max) : '')
const numeric = (s?: string) =>
  String(s || '')
    .split(',')
    .map((x) => x.trim())
    .filter((x) => /^\d{1,24}$/.test(x))
    .slice(0, 32)
// Provider API URLs are constructed here; pagination never follows a URL supplied by a client or provider.
export async function listResources(c: Context, name: string, cursor?: string): Promise<ResourcePage> {
  owner(c)
  const p = z.enum(Object.keys(services) as Service[]).parse(name)
  const page =
    p === 'drive'
      ? 1
      : z.coerce
          .number()
          .int()
          .min(1)
          .max(1000)
          .parse(cursor || '1')
  if (p === 'drive' && cursor && !/^[a-zA-Z0-9_+/=.-]{1,1500}$/.test(cursor))
    fail(400, 'ページを開き直してください。')
  const source = p === 'pages' || p === 'worker' ? 'cloudflare' : p
  const cred = await serviceCredential(c, source)
  if (p === 'drive' && !cred?.token) {
    const state = await gasState(c)
    if (state && !state.paused) {
      const ids = await sql(
        c,
        `SELECT drive_id AS target,MAX(stamp) AS seen,name FROM gas_links WHERE workspace=? AND drive_id>? GROUP BY drive_id ORDER BY drive_id LIMIT 51`,
        cursor || '',
      ).all<{ target: string; name: string }>()
      const allowed = c.keys.ALLOWED_TARGETS?.split(',').map((x) => x.trim())
      return {
        items: ids.results
          .slice(0, 50)
          .filter((x) => !allowed || allowed.includes('drive:' + x.target))
          .map((x) => ({ target: x.target, name: x.name, detail: 'ファイル' })),
        next: ids.results.length > 50 ? ids.results[49].target : undefined,
      }
    }
  }
  if (!cred?.token) fail(409, services[p] + ' を設定で接続してください。')
  const headers = {
    'User-Agent': 'Plot',
    Authorization: 'Bearer ' + cred.token,
    Accept: 'application/json',
  }
  async function read(url: string, etag?: string) {
    const res = await fetch(url, {
      headers: { ...headers, ...(etag ? { 'If-None-Match': etag } : {}) },
      redirect: 'manual',
    })
    if (etag && res.status === 304) return res
    if (res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0'))
      fail(429, '連携先の利用上限に達しました。時間をおいて再試行してください。')
    if (!res.ok)
      fail(502, services[p] + ' の一覧を取得できません。アカウントと読み取り権限を確認してください。')
    return res
  }
  const allow = c.keys.ALLOWED_TARGETS?.split(',').map((x) => x.trim())
  let items: Resource[] = [],
    next: string | undefined
  if (p === 'github') {
    const url =
      'https://api.github.com/' +
      (cred.publicOnly ? 'user/repos?visibility=public&sort=updated&' : 'installation/repositories?') +
      'per_page=50&page=' +
      page
    type Repo = { full_name: string; description?: string; private?: boolean }
    const load = async (previous?: { value: ResourcePage; etag?: string }) => {
      const res = await read(url, previous?.etag)
      // 304 revalidates the latest visible public-repository list with GitHub.
      if (res.status === 304 && previous) return previous
      const data = (await res.json()) as { repositories: Repo[] } | Repo[]
      const rows = Array.isArray(data) ? data : data.repositories
      const repos = cred.publicOnly ? rows.filter((x) => x.private === false) : rows
      const values = repos
        .map((x) => ({
          target: x.full_name,
          name: x.full_name,
          detail: bounded(x.description, 150),
        }))
        .filter(
          (x) => x.name && validService(p, x.target) && (!allow || allow.includes(p + ':' + x.target)),
        )
        .map((x) => ({ ...x, name: x.name.slice(0, 255) }))
      const next = /rel="next"/.test(res.headers.get('link') || '') ? String(page + 1) : undefined
      return { value: { items: values, next }, etag: res.headers.get('etag') || undefined }
    }
    if (cred.publicOnly && cred.cacheIdentity)
      return publicList(c, cred.cacheIdentity, JSON.stringify(['github-candidates', page]), true, load)
    return (await load()).value
  } else if (p === 'drive') {
    const params = new URLSearchParams({
      q: 'trashed = false',
      pageSize: '50',
      fields: 'nextPageToken,files(id,name,mimeType)',
      orderBy: 'folder,name_natural',
      spaces: 'drive',
    })
    if (cursor) params.set('pageToken', cursor)
    const data = (await (await read('https://www.googleapis.com/drive/v3/files?' + params)).json()) as {
      nextPageToken?: string
      files: { id: string; name: string; mimeType: string }[]
    }
    items = data.files.map((x) => ({
      target: x.id,
      name: x.name,
      detail: x.mimeType === 'application/vnd.google-apps.folder' ? 'フォルダ' : 'ファイル',
    }))
    next = data.nextPageToken
  } else if (p === 'figma') {
    const teams = numeric(c.keys.FIGMA_TEAM_IDS),
      folders = numeric(c.keys.FIGMA_PROJECT_IDS)
    const url = (id: string) => 'https://www.figma.com/files/project/' + id
    if (!teams.length && !folders.length)
      fail(409, '選択できるFigmaプロジェクトが設定されていません。接続設定で対象を確認してください。')
    const sources = [
      ...teams.map((id) => ({ id, team: true })),
      ...folders.map((id) => ({ id, team: false })),
    ]
    const group = sources[page - 1]
    if (!group) return { items: [] }
    if (group.team) {
      const res = await read('https://api.figma.com/v2/teams/' + group.id + '/folders')
      const data = (await res.json()) as { folders?: { id: string; name: string }[] }
      items = (data.folders || []).map((f) => ({
        name: f.name,
        target: url(f.id),
        detail: 'Figmaプロジェクト',
      }))
    } else {
      // Do not disclose even the name of registered folders if the connected Figma user lacks access.
      const res = await fetch('https://api.figma.com/v2/folders/' + group.id + '/meta', {
        headers,
        redirect: 'manual',
      })
      if (res.ok) {
        const f = (await res.json()) as { id: string; name: string }
        if (f.id === group.id) items = [{ name: f.name, target: url(f.id), detail: 'Figmaプロジェクト' }]
      } else if (![403, 404].includes(res.status))
        fail(res.status === 429 ? 429 : 502, 'Figmaのプロジェクトを読み込めませんでした。')
    }
    if (page < sources.length) next = String(page + 1)
  } else {
    const account = cred.account
    if (!account || !/^[\da-f]{32}$/i.test(account))
      fail(409, 'Cloudflareの対象アカウントを確認してください。')
    const base = 'https://api.cloudflare.com/client/v4/accounts/' + account
    type CloudflareProjects = {
      result: { name?: string; id?: string }[]
      result_info?: { total_pages?: number; total_count?: number }
    }
    if (p === 'pages') {
      // Pages accepts ten projects per request. Discover the page count once,
      // then fetch the remaining known pages in parallel (at most four).
      const perPage = 10
      const fetchPage = async (current: number) =>
        (await (
          await read(base + '/pages/projects?per_page=' + perPage + '&page=' + current)
        ).json()) as CloudflareProjects
      const first = await fetchPage(page)
      const total =
        first.result_info?.total_pages ??
        (first.result_info?.total_count === undefined
          ? 0
          : Math.ceil(first.result_info.total_count / perPage))
      const end = Number.isSafeInteger(total) ? Math.min(total, page + 4, 1000) : page
      const remaining = first.result.length
        ? await Promise.allSettled(
            Array.from({ length: Math.max(0, end - page) }, (_, i) => fetchPage(page + i + 1)),
          )
        : []
      const results: PromiseSettledResult<CloudflareProjects>[] = [
        { status: 'fulfilled', value: first },
        ...remaining,
      ]
      for (let i = 0; i < results.length; i++) {
        const data = results[i]
        // Retain the existing truncation rule: never emit a later page after an empty page.
        if (data.status === 'rejected') throw data.reason
        if (!data.value.result.length) {
          next = undefined
          break
        }
        for (const row of data.value.result.slice(0, perPage)) {
          const target = bounded(row.name)
          items.push({ target, name: target })
        }
        const current = page + i
        next =
          Number.isSafeInteger(total) && current < Math.min(total, 1000)
            ? String(current + 1)
            : undefined
      }
    } else {
      const data = (await (await read(base + '/workers/scripts')).json()) as CloudflareProjects
      items = data.result.map((row) => {
        const target = bounded(row.id)
        return { target, name: target }
      })
    }
  }
  return {
    items: items
      .filter(
        (x) => x.name && validService(p, x.target) && (!allow || allow.includes(p + ':' + x.target)),
      )
      .map((x) => ({ ...x, name: x.name.slice(0, 255) })),
    next,
  }
}

export async function selectedDriveFile(c: Context, id: string): Promise<Resource> {
  owner(c)
  if (!validService('drive', id)) fail(400, 'ファイルを選び直してください。')
  const allow = c.keys.ALLOWED_TARGETS?.split(',').map((x) => x.trim())
  if (allow && !allow.includes('drive:' + id)) fail(403, 'このファイルは連携対象外です。')
  const cred = await serviceCredential(c, 'drive')
  if (!cred?.token) fail(409, 'Google Driveに接続してください。')
  const r = await fetch(
    'https://www.googleapis.com/drive/v3/files/' +
      encodeURIComponent(id) +
      '?fields=id,name,mimeType,trashed&supportsAllDrives=true',
    { headers: { Authorization: 'Bearer ' + cred.token }, redirect: 'manual' },
  )
  if (!r.ok) fail(403, '接続中のGoogleアカウントで選んだファイルを開けませんでした。')
  const d = (await r.json()) as { id: string; name: string; trashed: boolean; mimeType: string }
  if (d.trashed || d.id !== id) fail(404, 'ファイルが見つかりません。')
  return {
    name: bounded(d.name),
    target: id,
    detail: d.mimeType === 'application/vnd.google-apps.folder' ? 'フォルダ' : 'ファイル',
  }
}
