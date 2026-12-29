import { gasState, gasStorage, eligible } from './gas.ts'
import { serviceCredential } from './integrations.ts'
import { previewTarget } from './preview-auth.ts'
import { fail, get, sql, type Context } from './store.ts'

const textLimit = 1024 * 1024,
  imageLimit = 8 * textLimit,
  pdfLimit = 16 * textLimit
const rasters = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'])
const nativeText = new Map([
  ['application/vnd.google-apps.document', 'text/plain'],
  ['application/vnd.google-apps.spreadsheet', 'text/csv'],
])
function view(mime: string) {
  return mime === 'application/pdf' || rasters.has(mime)
    ? mime
    : mime.startsWith('text/') || mime === 'application/json' || nativeText.has(mime)
      ? 'text/plain'
      : undefined
}
const headers = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; sandbox",
}
function unsupported() {
  return new Response(null, { status: 204, headers })
}
async function deliver(response: Response, mime: string, csv = false) {
  if (!response.ok || !response.body) fail(502, 'ファイルの内容を読み込めませんでした。')
  const limit = mime === 'text/plain' ? textLimit : mime === 'application/pdf' ? pdfLimit : imageLimit
  const excess = () =>
    fail(
      413,
      mime === 'text/plain'
        ? '1 MiBを超えるテキストはプレビューできません。'
        : mime === 'application/pdf'
          ? '16 MiBを超えるPDFはプレビューできません。'
          : '8 MiBを超える画像はプレビューできません。',
    )
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body.cancel()
    excess()
  }
  const reader = response.body.getReader(),
    chunks: Uint8Array[] = []
  let n = 0
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    n += value!.byteLength
    if (n > limit) {
      await reader.cancel()
      excess()
    }
    chunks.push(value!)
  }
  const body = new Uint8Array(n)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.length
  }
  return new Response(body, {
    headers: {
      ...headers,
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': 'attachment',
      'X-Plot-Preview-Type': mime,
      ...(csv ? { 'X-Plot-Preview-Format': 'first-sheet-csv' } : {}),
    },
  })
}
export async function drivePreview(c: Context, id: string, file = false) {
  const item = await previewTarget(c, id, 'drive', file)
  const state = await gasState(c)
  if (state && !state.paused) {
    const row = await sql(
      c,
      'SELECT entity,hash FROM gas_links WHERE workspace=? AND drive_id=? ORDER BY stamp DESC LIMIT 1',
      item.target!,
    ).first<{ entity: string; hash: string }>()
    if (row) {
      const file = await get(c, row.entity)
      if (
        !file ||
        file.deleted ||
        file.purged ||
        file.kind !== 'file' ||
        file.hash !== row.hash ||
        !(await eligible(c, row.entity))
      )
        fail(404, '同期済みのファイルが見つかりません。')
      const mime = view(file.mime || '')
      if (!mime) return unsupported()
      if (
        file.bytes! >
        (mime === 'text/plain' ? textLimit : mime === 'application/pdf' ? pdfLimit : imageLimit)
      )
        fail(413, 'ファイルが大きすぎるためプレビューできません。')
      return deliver(await gasStorage(c).read('gas:' + row.hash), mime)
    }
  }
  const cred = await serviceCredential(c, 'drive')
  if (!cred?.token) fail(409, 'Google Driveに接続してください。')
  // The server uses only the ID saved in this connection. The browser supplies no Drive ID or URL.
  const base = 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(item.target!)
  const signal = AbortSignal.timeout(25000)
  const read = async (path: string) => {
    const r = await fetch(base + path, {
      redirect: 'manual',
      signal,
      headers: { Authorization: 'Bearer ' + cred.token },
    })
    if (r.status === 403 || r.status === 401)
      fail(403, '接続中のGoogleアカウントに閲覧権限がありません。')
    if (r.status === 404) fail(404, 'ファイルが見つかりません。')
    if (r.status === 429) fail(429, 'Google Driveの利用上限に達しました。')
    if (!r.ok) fail(502, 'Google Driveから読み込めませんでした。')
    return r
  }
  const meta = (await (
    await read('?supportsAllDrives=true&fields=id,mimeType,trashed,capabilities(canDownload)')
  ).json()) as {
    id: string
    mimeType: string
    trashed?: boolean
    capabilities?: { canDownload?: boolean }
  }
  if (meta.id !== item.target || meta.trashed) fail(404, 'ファイルが見つかりません。')
  const mime = view(meta.mimeType || '')
  if (!mime) return unsupported()
  if (meta.capabilities?.canDownload !== true)
    fail(403, 'このファイルの内容を取得する権限がありません。')
  const format = nativeText.get(meta.mimeType)
  return deliver(
    await read(
      format ? '/export?mimeType=' + encodeURIComponent(format) : '?alt=media&supportsAllDrives=true',
    ),
    mime,
    format === 'text/csv',
  )
}
