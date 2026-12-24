/** References are selected by identity, not by interpreting potentially ambiguous display names. */
export type ChatReference = {
  kind: 'person' | 'item' | 'image'
  id: string
  name: string
  detail?: string
}
export type DraftReference = ChatReference & { start: number; end: number; from?: number; to?: number }
export type MentionQuery = { start: number; end: number; text: string }

export function mentionQuery(
  body: string,
  caret: number,
  refs: DraftReference[],
): MentionQuery | undefined {
  const prefix = body.slice(0, caret)
  const at = Math.max(prefix.lastIndexOf('@'), prefix.lastIndexOf('＠'))
  if (at < 0 || refs.some((r) => r.start <= at && at < r.end)) return
  const text = prefix.slice(at + 1)
  if (/[\n\r]/u.test(text) || text.length > 255) return
  return { start: at, end: caret, text }
}

/** Keep selected identities only while their exact inserted text remains intact. */
export function rebaseReferences(before: string, after: string, refs: DraftReference[]) {
  let start = 0
  while (start < Math.min(before.length, after.length) && before[start] === after[start]) start++
  let suffix = 0
  while (
    suffix < Math.min(before.length, after.length) &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  )
    suffix++
  const oldEnd = before.length - suffix
  const delta = after.length - before.length
  return refs.flatMap((r) => {
    if (r.end <= start) return [r]
    if (r.start >= oldEnd) return [{ ...r, start: r.start + delta, end: r.end + delta }]
    return []
  })
}

export const normalizeMention = (value: string) => value.normalize('NFKC').toLocaleLowerCase('ja-JP')

export function insertReference(
  body: string,
  refs: DraftReference[],
  range: MentionQuery,
  entry: ChatReference,
) {
  const name = '@' + entry.name.replace(/[\r\n]/g, ' ')
  const next = body.slice(0, range.start) + name + ' ' + body.slice(range.end)
  const delta = next.length - body.length
  const rebased = refs.flatMap((r) =>
    r.end <= range.start
      ? [r]
      : r.start >= range.end
        ? [{ ...r, start: r.start + delta, end: r.end + delta }]
        : [],
  )
  return {
    body: next,
    caret: range.start + name.length + 1,
    refs: [
      ...rebased.filter((r) => r.end <= range.start || r.start >= range.start + name.length),
      { ...entry, start: range.start, end: range.start + name.length },
    ].sort((a, b) => a.start - b.start),
  }
}
