import type { ChangedFile, ServiceDetail } from '../shared/resources.ts'

type Person = { name?: string; date?: string }
type GitCommit = {
  sha?: string
  commit?: { message?: string; author?: Person; committer?: Person }
  author?: { login?: string } | null
  committer?: { login?: string } | null
}
type UpstreamFile = {
  filename: string
  previous_filename?: string
  status?: string
  additions?: number
  deletions?: number
  patch?: string
}
type Branch = {
  name: string
  protected?: boolean
  protection?: { required_status_checks?: { contexts?: string[] } }
  commit?: GitCommit
}

const changeNames: Record<string, string> = {
  added: '追加',
  modified: '変更',
  removed: '削除',
  renamed: '名前変更',
  copied: 'コピー',
  changed: '変更',
  unchanged: '変更なし',
}
const number = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0
const validDate = (s?: string) => (s && Number.isFinite(Date.parse(s)) ? s : undefined)
function people(row: GitCommit, facts: [string, string][]) {
  const author = row.commit?.author,
    committer = row.commit?.committer
  const name = author?.name || row.author?.login
  if (name) facts.push(['作成者', name])
  const committedBy = committer?.name || row.committer?.login
  if (committedBy && committedBy !== name) facts.push(['コミットした人', committedBy])
  const authored = validDate(author?.date),
    committed = validDate(committer?.date)
  return {
    authoredAt: authored,
    committedAt: committed && committed !== authored ? committed : undefined,
  }
}
export function commitDetail(
  row: GitCommit & { files?: UpstreamFile[]; stats?: { additions?: number; deletions?: number } },
  nextPage = false,
): ServiceDetail {
  const [title, ...lines] = (row.commit?.message || row.sha || '').split(/\r?\n/)
  const facts: [string, string][] = []
  if (row.sha) facts.push(['SHA', row.sha])
  const times = people(row, facts)
  if (number(row.stats?.additions) && number(row.stats?.deletions))
    facts.push(['変更行', `+${row.stats.additions} / −${row.stats.deletions}`])
  // Only send a bounded patch preview. A missing patch does not necessarily mean a binary file.
  let budget = 48000
  const changes: ChangedFile[] = (row.files || []).slice(0, 100).map((f) => {
    const patch = typeof f.patch === 'string' ? f.patch : ''
    const shown = patch.slice(0, Math.min(6000, budget))
    budget -= shown.length
    return {
      name: f.filename,
      previousName: f.previous_filename,
      status: changeNames[f.status || ''],
      additions: number(f.additions) ? f.additions : undefined,
      deletions: number(f.deletions) ? f.deletions : undefined,
      patch: shown || undefined,
      truncated: shown.length < patch.length || undefined,
    }
  })
  return {
    title,
    body: lines.join('\n').trim(),
    facts,
    ...times,
    files: changes.map((f) => f.name),
    changes: row.files ? changes : undefined,
    hasMoreFiles: nextPage || (row.files?.length || 0) > changes.length,
  }
}
export function branchDetail(row: Branch): ServiceDetail {
  const facts: [string, string][] = []
  if (typeof row.protected === 'boolean') facts.push(['ブランチ保護', row.protected ? 'あり' : 'なし'])
  const required = row.protection?.required_status_checks?.contexts
  if (required?.length) facts.push(['必須チェック', required.slice(0, 100).join('、')])
  const head = row.commit,
    headSha = head?.sha && /^[a-f0-9]{40}$/i.test(head.sha) ? head.sha : undefined
  if (headSha) facts.push(['先頭のコミット', headSha])
  return {
    title: row.name,
    facts,
    body: head?.commit?.message,
    headSha,
    ...(head && people(head, facts)),
  }
}
