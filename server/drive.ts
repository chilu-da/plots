import { CompactEncrypt, compactDecrypt, base64url } from 'jose'
import { fail, sql, type Context, type Storage } from './store.ts'

export interface DriveKeys {
  DRIVE_CLIENT_ID?: string
  DRIVE_CLIENT_SECRET?: string
  DRIVE_REFRESH_TOKEN?: string
  DRIVE_FOLDER_ID?: string
  UPLOAD_KEY?: string
  DRIVE_TIER?: string
}
const base = 'https://www.googleapis.com'
const error = (status: number): never => {
  if (status === 429 || status === 403 || status === 507)
    fail(
      429,
      'Google Drive の上限または権限を確認してください。空き容量を確保するか、制限の解除後に再試行してください。',
    )
  if (status === 401 || status === 400) fail(503, 'Google Drive の再認証が必要です。')
  fail(503, 'Google Drive に接続できません。')
}
export function drive(c: Context, k: DriveKeys): Storage | undefined {
  const {
    DRIVE_CLIENT_ID: client_id,
    DRIVE_CLIENT_SECRET: client_secret,
    DRIVE_REFRESH_TOKEN: refresh_token,
    DRIVE_FOLDER_ID: folder,
    UPLOAD_KEY,
  } = k
  if (
    !client_id ||
    !client_secret ||
    !refresh_token ||
    !folder ||
    !UPLOAD_KEY ||
    k.DRIVE_TIER !== 'standard'
  )
    return
  const key = base64url.decode(UPLOAD_KEY)
  let auth = ''
  async function request(url: string, options: RequestInit = {}) {
    if (!auth) {
      const res = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        body: new URLSearchParams({
          client_id: client_id!,
          client_secret: client_secret!,
          refresh_token: refresh_token!,
          grant_type: 'refresh_token',
        }),
      })
      if (!res.ok) error(res.status)
      const token = (await res.json()) as { access_token: string }
      auth = 'Bearer ' + token.access_token
    }
    const response = await fetch(url, {
      ...options,
      redirect: 'manual',
      headers: { ...options.headers, Authorization: auth },
    })
    if (!response.ok && ![308, 404, 410].includes(response.status)) error(response.status)
    return response
  }
  const forget = (hash: string) => sql(c, 'DELETE FROM uploads WHERE workspace=? AND hash=?', hash).run()
  async function session(hash: string, size: number) {
    const row = await sql(
      c,
      'SELECT session FROM uploads WHERE workspace=? AND hash=? AND bytes=?',
      hash,
      size,
    ).first<{ session: string }>()
    if (row) {
      const { plaintext } = await compactDecrypt(row.session, key)
      const decoded = JSON.parse(new TextDecoder().decode(plaintext))
      if (
        decoded.hash !== hash ||
        decoded.workspace !== c.workspace ||
        new URL(decoded.url).origin !== base
      )
        fail(503, '転送先を確認できません。')
      return decoded.url as string
    }
    const about = await request(base + '/drive/v3/about?fields=storageQuota')
    const { storageQuota: q } = (await about.json()) as {
      storageQuota: { limit?: string; usage: string }
    }
    if (!q?.limit || !(Number(q.limit) - Number(q.usage) >= size))
      fail(
        507,
        'Google Drive の空き容量が足りないか、確認できません。空き容量を確認して再試行してください。',
      )
    const r = await request(
      base + '/upload/drive/v3/files?uploadType=resumable&fields=id,size,sha256Checksum',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Upload-Content-Length': String(size),
          'X-Upload-Content-Type': 'application/octet-stream',
        },
        body: JSON.stringify({ name: hash, parents: [folder] }),
      },
    )
    const url = r.headers.get('Location')
    if (!url || new URL(url).origin !== base) fail(503, '転送先を確認できません。')
    const value = await new CompactEncrypt(
      new TextEncoder().encode(JSON.stringify({ url, workspace: c.workspace, hash })),
    )
      .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
      .encrypt(key)
    await sql(
      c,
      'INSERT OR IGNORE INTO uploads(workspace,hash,session,bytes) VALUES(?,?,?,?)',
      hash,
      value,
      size,
    ).run()
    return url
  }
  async function transfer(hash: string, size: number, pos: number, chunk?: Uint8Array) {
    const url = await session(hash, size)
    const res = await request(url, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/octet-stream',
        ...(size === 0 && chunk
          ? {}
          : {
              'Content-Range': chunk
                ? 'bytes ' + pos + '-' + (pos + chunk.length - 1) + '/' + size
                : 'bytes */' + size,
            }),
      },
      body: chunk ? new Uint8Array(chunk) : new Uint8Array(),
    })
    if (res.status === 308) return { next: Number(res.headers.get('Range')?.split('-')[1] ?? -1) + 1 }
    if (!res.ok) {
      await forget(hash)
      fail(503, '転送期限が切れました。再試行してください。')
    }
    const result = (await res.json()) as { id: string; size: string; sha256Checksum: string }
    if (Number(result.size) !== size || result.sha256Checksum !== hash || !result.id) {
      await forget(hash)
      fail(422, 'Google Drive のファイルを検証できません。')
    }
    await sql(
      c,
      'INSERT OR IGNORE INTO blobs(workspace,hash,bytes,location) VALUES(?,?,?,?)',
      hash,
      size,
      result.id,
    ).run()
    await forget(hash)
    return { next: size, location: result.id }
  }
  return {
    async offset(hash, size) {
      const row = await sql(c, 'SELECT 1 FROM uploads WHERE workspace=? AND hash=?', hash).first()
      return row ? (await transfer(hash, size, 0)).next : 0
    },
    write: transfer,
    read: (id) => request(base + '/drive/v3/files/' + encodeURIComponent(id) + '?alt=media'),
  }
}
