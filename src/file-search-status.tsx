import type { Entry } from '../shared/model'
import { Button, link } from './ui'

export function resultHref(file: Entry, query: string, bodyMatch: boolean) {
  const href = link(file)
  return bodyMatch && file.kind === 'file' ? href + '&find=' + encodeURIComponent(query.trim()) : href
}

export function FileSearchStatus({
  result,
}: {
  result: { pending: boolean; failed: number; skipped: number; retry: () => void }
}) {
  return result.pending || result.failed > 0 || result.skipped > 0 ? (
    <div className="file-search-status" role="status">
      {result.pending && <small>本文を検索中</small>}
      {result.failed > 0 && (
        <div className="tools">
          <small>{result.failed}件の本文を取得できませんでした</small>
          <Button variant="ghost" size="sm" onClick={result.retry}>
            再試行
          </Button>
        </div>
      )}
      {result.skipped > 0 && <small>{result.skipped}件の本文は16 MiBを超えるため検索対象外です</small>}
    </div>
  ) : null
}
