import { fail, type Context } from './store.ts'
import { uid } from '../shared/model.ts'

type ProfileIcon = { version: string; data: string }
export async function profileIcon(s: Context, subject = s.actor) {
  return s.db
    .prepare('SELECT version,data FROM profile_icons WHERE subject=?')
    .bind(subject)
    .first<ProfileIcon>()
}

export function iconBytes(data: string) {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(data)
  if (!match || data.length > 90000) fail(400, 'プロフィール画像を確認してください。')
  let bytes: Uint8Array<ArrayBuffer>
  try {
    bytes = Uint8Array.from(atob(match[1]), (c) => c.charCodeAt(0))
  } catch {
    return fail(400, 'プロフィール画像を確認してください。')
  }
  if (
    bytes.length < 33 ||
    bytes.length > 65536 ||
    ![137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => bytes[i] === b) ||
    String.fromCharCode(...bytes.slice(12, 16)) !== 'IHDR'
  )
    fail(400, 'プロフィール画像を確認してください。')
  const view = new DataView(bytes.buffer)
  const w = view.getUint32(16),
    h = view.getUint32(20)
  if (w < 1 || h < 1 || w > 128 || h > 128) fail(400, 'プロフィール画像は128px以内です。')
  return bytes
}

export async function setProfileIcon(s: Context, data: string | null) {
  if (data === null) {
    await s.db.prepare('DELETE FROM profile_icons WHERE subject=?').bind(s.actor).run()
    return null
  }
  iconBytes(data)
  const version = uid()
  await s.db
    .prepare(
      'INSERT INTO profile_icons(subject,version,data) VALUES(?,?,?) ON CONFLICT(subject) DO UPDATE SET version=excluded.version,data=excluded.data',
    )
    .bind(s.actor, version, data)
    .run()
  return data
}
