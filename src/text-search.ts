import type { Entry } from '../shared/model.ts'

// Keep large document previews and concurrent searches within a predictable memory budget.
export const maxTextBytes = 16 * 1024 * 1024

export function isTextFormat(file: Pick<Entry, 'name' | 'mime'>) {
  return (
    /\.(txt|md|markdown)$/i.test(file.name) ||
    /^(text\/plain|text\/markdown|text\/x-markdown)(?:;|$)/i.test(file.mime || '')
  )
}

export function isPDFFormat(file: Pick<Entry, 'name' | 'mime'>) {
  return /\.pdf$/i.test(file.name) || /^application\/pdf(?:;|$)/i.test(file.mime || '')
}

export function isOCRFormat(file: Pick<Entry, 'name' | 'mime'>) {
  return /\.(png|jpe?g)$/i.test(file.name) || /^image\/(png|jpeg)(?:;|$)/i.test(file.mime || '')
}

export function isSearchableFormat(file: Pick<Entry, 'name' | 'mime'>) {
  return isTextFormat(file) || isPDFFormat(file) || isOCRFormat(file)
}

export function isTextDocument(file: Pick<Entry, 'kind' | 'name' | 'mime' | 'hash' | 'bytes'>) {
  return file.kind === 'file' && !!file.hash && isSearchableFormat(file)
}

export function searchableText(file: Pick<Entry, 'kind' | 'name' | 'mime' | 'hash' | 'bytes'>) {
  return isTextDocument(file) && typeof file.bytes === 'number' && file.bytes <= maxTextBytes
}

export const normalizeSearch = (value: string) => value.normalize('NFKC').toLowerCase()

export function containsText(text: string, query: string) {
  const term = normalizeSearch(query.trim())
  return !!term && normalizeSearch(text).includes(term)
}

export type TextMatch = { start: number; end: number }

// The search and the highlight use the same normalized literal matching, not regex.
// For characters whose normalization changes their length, map offsets back to the source.
export function textMatches(text: string, query: string): TextMatch[] {
  const term = normalizeSearch(query.trim())
  if (!term) return []
  const normalized = normalizeSearch(text)
  if (!normalized.includes(term)) return []
  const hits: TextMatch[] = []
  let pos = 0
  // Ordinary text (including Japanese and full-width ASCII) can use source offsets directly.
  const simple =
    normalized.length === text.length &&
    !/[\p{M}\u0130\uFB00-\uFB06\u3300-\u33FF\uFF9E\uFF9F]/u.test(text)
  if (simple) {
    while ((pos = normalized.indexOf(term, pos)) >= 0) {
      hits.push({ start: pos, end: pos + term.length })
      pos += term.length
    }
    return hits
  }
  const segments = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)
  let normalizedOffset = 0
  let next = normalized.indexOf(term)
  let start = -1
  for (const { segment, index } of segments) {
    if (next < 0) break
    const end = normalizedOffset + normalizeSearch(segment).length
    while (next >= 0 && next < end) {
      if (start < 0) start = index
      if (next + term.length > end) break
      const sourceEnd = index + segment.length
      if (!hits.length || hits.at(-1)!.end <= start) hits.push({ start, end: sourceEnd })
      start = -1
      next = normalized.indexOf(term, next + term.length)
    }
    normalizedOffset = end
  }
  return hits
}
