import { fail, type Context } from './store.ts'

// Cache only projected public GitHub lists, never raw provider data, credentials,
// private repositories or individual details. Every reuse must pass a fresh
// authenticated conditional GET; an upstream failure never returns stale data.
type Result<T> = { value: T; etag?: string }
type Entry = { workspace: string; expires: number; result: Result<unknown> }
type Flight = { workspace: string; invalidated: boolean }
const entries = new Map<string, Entry>()
const flights = new Set<Flight>()
const TTL = 15_000
const CAPACITY = 128

export function invalidatePublicCache(workspace?: string) {
  for (const [key, entry] of entries)
    if (workspace === undefined || entry.workspace === workspace) entries.delete(key)
  for (const flight of flights)
    if (workspace === undefined || flight.workspace === workspace) flight.invalidated = true
}

export async function publicList<T>(
  c: Context,
  credentialRevision: string,
  key: string,
  load: (previous?: Result<T>) => Promise<Result<T>>,
): Promise<T> {
  const flight = { workspace: c.workspace, invalidated: false }
  flights.add(flight)
  try {
    const replica = await c.db
      .prepare('SELECT generation FROM replica WHERE id=?')
      .bind(1)
      .first<{ generation: string }>()
    if (!replica?.generation) return (await load()).value
    const scope = JSON.stringify([
      c.workspace,
      c.actor,
      c.role,
      replica.generation,
      credentialRevision,
      c.keys.ALLOWED_TARGETS || '',
      key,
    ])
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(scope)))
    const id = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
    const now = Date.now()
    for (const [k, v] of entries) if (v.expires <= now) entries.delete(k)
    const prior = entries.get(id)
    // No coalescing: even concurrent callers must revalidate independently.
    const result = await load(prior?.result as Result<T> | undefined)
    const current = await c.db
      .prepare('SELECT secret,connected FROM credentials WHERE workspace=? AND provider=?')
      .bind(c.workspace, 'github')
      .first<{ secret: string; connected: number }>()
    if (flight.invalidated || !current?.connected || current.secret !== credentialRevision)
      fail(409, '連携の権限が変更されました。もう一度開き直してください。')
    if (result.etag) {
      if (!entries.has(id) && entries.size >= CAPACITY) {
        const oldest = entries.keys().next().value
        if (oldest !== undefined) entries.delete(oldest)
      }
      entries.set(id, { workspace: c.workspace, expires: Date.now() + TTL, result })
    } else entries.delete(id)
    return result.value
  } catch (err) {
    invalidatePublicCache(c.workspace)
    throw err
  } finally {
    flights.delete(flight)
  }
}
