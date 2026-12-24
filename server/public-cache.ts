import type { Context } from './store.ts'

// Only sanitized, public GitHub list data may enter this isolate-local cache.
// Never cache credentials, OAuth responses, private provider data or individual details.
type Result<T> = { value: T; etag?: string }
type Record = {
  workspace: string
  expires: number
  result?: Result<unknown>
  pending?: Promise<Result<unknown>>
}
const entries = new Map<string, Record>()
const TTL = 15_000
const CAPACITY = 128
export function invalidatePublicCache(workspace?: string) {
  for (const [key, value] of entries)
    if (workspace === undefined || value.workspace === workspace) entries.delete(key)
}
export async function publicList<T>(
  c: Context,
  credential: string,
  key: string,
  revalidate: boolean,
  load: (previous?: Result<T>) => Promise<Result<T>>,
): Promise<T> {
  const replica = await c.db
    .prepare('SELECT generation FROM replica WHERE id=?')
    .bind(1)
    .first<{ generation: string }>()
  // No replica identity means no cache reuse.
  if (!replica) return (await load()).value
  const scope = JSON.stringify([
    c.workspace,
    c.actor,
    c.role,
    replica.generation,
    credential,
    c.keys.ALLOWED_TARGETS || '',
    key,
  ])
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(scope)))
  const id = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
  const now = Date.now()
  for (const [k, v] of entries) if (!v.pending && v.expires <= now) entries.delete(k)
  const old = entries.get(id)
  if (old?.pending) return ((await old.pending) as Result<T>).value
  if (!revalidate && old?.result && old.expires > now) return old.result.value as T
  const entry: Record = { workspace: c.workspace, expires: 0 }
  const previous = old && old.expires > now ? (old.result as Result<T> | undefined) : undefined
  const pending = Promise.resolve().then(() => load(previous))
  entry.pending = pending
  // Limit map memory even when there is a burst of concurrent requests.
  if (!entries.has(id) && entries.size >= CAPACITY) {
    const oldest = entries.keys().next().value
    if (oldest !== undefined) entries.delete(oldest)
  }
  entries.set(id, entry)
  try {
    const result = await pending
    // A logout or credential mutation during fetch invalidates this pending entry too.
    if (entries.get(id) === entry) {
      entry.pending = undefined
      if (revalidate && !result.etag) entries.delete(id)
      else {
        entry.result = result
        entry.expires = Date.now() + TTL
      }
    }
    return result.value
  } catch (err) {
    if (entries.get(id) === entry) entries.delete(id)
    throw err
  }
}
