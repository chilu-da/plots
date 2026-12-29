import { useEffect, useState } from 'react'
import { linkedDriveFile, type Entry } from '../shared/model'
import { scope, isShared, isOwner } from './data'
import { readPreviewFile } from './document-cache'
import { extractDocumentText } from './document-text'
import {
  containsText,
  isTextDocument,
  isSearchableFormat,
  normalizeSearch,
  searchableText,
} from './text-search'

// Only authenticated, visible entries supplied by the current view can be searched.
// Do not persist extracted contents outside the existing workspace-scoped file cache.
type CachedText = { promise: Promise<string>; bytes: number }
const cache = new Map<string, CachedText>()
const maxCacheBytes = 48 * 1024 * 1024
let cachedBytes = 0

export function readDocumentText(file: Entry): Promise<string> {
  if (linkedDriveFile(file)) {
    // Linked Drive files are owner-only and may change remotely without a Plot
    // version change. Use the same authenticated endpoint as the live preview.
    return fetch('/api/files/' + encodeURIComponent(file.id) + '/drive-preview', {
      cache: 'no-store',
      redirect: 'error',
      headers: { 'X-Projects': '1', 'X-Projects-Scope': scope() },
    }).then(async (response) => {
      if (!response.ok) throw new Error('Google Drive preview unavailable')
      const mime = response.headers.get('X-Plot-Preview-Type') || ''
      if (!mime || response.status === 204) return ''
      return extractDocumentText(await response.blob(), { name: file.name, mime })
    })
  }
  if (isShared()) return readPreviewFile(file).then((b) => extractDocumentText(b, file))
  const key = JSON.stringify([scope(), file.id, file.hash, file.bytes, file.name, file.mime])
  const existing = cache.get(key)
  if (existing) {
    cache.delete(key)
    cache.set(key, existing)
    return existing.promise
  }
  const bytes = (file.bytes || 0) * 2
  const entry = { bytes, promise: readPreviewFile(file).then((b) => extractDocumentText(b, file)) }
  cache.set(key, entry)
  cachedBytes += bytes
  entry.promise.catch(() => {
    if (cache.get(key) === entry) {
      cachedBytes -= bytes
      cache.delete(key)
    }
  })
  while (cachedBytes > maxCacheBytes && cache.size > 1) {
    const oldest = cache.keys().next().value!
    cachedBytes -= cache.get(oldest)!.bytes
    cache.delete(oldest)
  }
  return entry.promise
}

type SearchState = { key: string; matches: Set<string>; remaining: number; failed: number }

export function useFileContentSearch(entries: Entry[], query: string, enabled = true) {
  const term = enabled ? normalizeSearch(query.trim()) : ''
  const candidates = term
    ? entries.filter(
        (i) => searchableText(i) || (isOwner() && linkedDriveFile(i) && isSearchableFormat(i)),
      )
    : []
  const skipped = term ? entries.filter((i) => isTextDocument(i) && !searchableText(i)).length : 0
  const [attempt, setAttempt] = useState(0)
  const key = term
    ? JSON.stringify([
        scope(),
        term,
        attempt,
        candidates.map((i) => [i.id, i.hash, i.bytes, i.name, i.mime, i.version]),
      ])
    : ''
  const [result, setResult] = useState<SearchState>({
    key: '',
    matches: new Set(),
    remaining: 0,
    failed: 0,
  })

  useEffect(() => {
    if (!key || !candidates.length) return
    let active = true
    let cursor = 0
    const matches = new Set<string>()
    let remaining = candidates.length
    let failed = 0
    const update = () => {
      if (active) setResult({ key, matches: new Set(matches), remaining, failed })
    }
    update()
    async function worker() {
      while (active && cursor < candidates.length) {
        const file = candidates[cursor++]
        try {
          if (containsText(await readDocumentText(file), term)) matches.add(file.id)
        } catch {
          failed++
        }
        remaining--
        update()
      }
    }
    // Wait for the user to finish typing, and never read more than three files at once.
    const timer = window.setTimeout(() => {
      for (let n = 0; n < Math.min(3, candidates.length); n++) void worker()
    }, 180)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [key])

  const current = result.key === key ? result : undefined
  return {
    matches: current?.matches ?? new Set<string>(),
    pending: !!term && (current?.remaining ?? candidates.length) > 0,
    failed: current?.failed ?? 0,
    skipped,
    retry: () => setAttempt((n) => n + 1),
  }
}
