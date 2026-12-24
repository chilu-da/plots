import { api, session } from './data'
const cache = new Map<string, { value: unknown; expires: number }>()
const inflight = new Map<string, Promise<unknown>>()
function key(path: string) {
  return JSON.stringify([session.generation, session.workspace, session.user, path])
}
export function clearRemoteCache() {
  cache.clear()
  inflight.clear()
}
export function cached<T>(path: string): T | undefined {
  const item = cache.get(key(path))
  return item && item.expires > Date.now() ? (item.value as T) : undefined
}
export function remoteRead<T>(path: string, init: RequestInit = {}, force = false): Promise<T> {
  const k = key(path)
  if (!force) {
    const existing = cached<T>(path)
    if (existing !== undefined) return Promise.resolve(existing)
    const active = inflight.get(k)
    if (active) return active as Promise<T>
  }
  const request = api<T>(path, init)
    .then((value) => {
      if (inflight.get(k) !== request) return value
      if (cache.size >= 120) cache.delete(cache.keys().next().value!)
      cache.set(k, { value, expires: Date.now() + 60000 })
      return value
    })
    .finally(() => {
      if (inflight.get(k) === request) inflight.delete(k)
    })
  inflight.set(k, request)
  return request
}
