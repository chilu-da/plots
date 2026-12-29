import type { Entry } from '../shared/model'
import { isShared, readFile, scope } from './data'
import { maxTextBytes } from './text-search'

// Keep verified previews in memory only, keyed by the authenticated workspace and
// the exact file version. Shared links always re-check access.
const blobs = new Map<string, { promise: Promise<Blob>; bytes: number }>()
let size = 0
const budget = 64 * 1024 * 1024
export function readPreviewFile(file: Entry) {
  if (isShared() || !file.hash || !file.bytes || file.bytes > maxTextBytes) return readFile(file, true)
  const key = JSON.stringify([scope(), file.id, file.hash, file.bytes])
  const hit = blobs.get(key)
  if (hit) {
    blobs.delete(key)
    blobs.set(key, hit)
    return hit.promise
  }
  const entry = { bytes: file.bytes, promise: readFile(file, true) }
  blobs.set(key, entry)
  size += entry.bytes
  void entry.promise.catch(() => {
    if (blobs.get(key) === entry) {
      blobs.delete(key)
      size -= entry.bytes
    }
  })
  while (size > budget && blobs.size > 1) {
    const oldest = blobs.keys().next().value!
    size -= blobs.get(oldest)!.bytes
    blobs.delete(oldest)
  }
  return entry.promise
}
