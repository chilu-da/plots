import { useEffect, useState } from 'react'
import { scope } from './data'
import { Button } from './ui'
import { PDFPreview } from './pdf-preview'
import { TextPreview } from './text-preview'
type View =
  | { kind: 'loading' | 'none' }
  | { kind: 'pdf'; blob: Blob }
  | { kind: 'error' | 'text' | 'image'; value: string; csv?: boolean }
export function DrivePreview({
  id,
  name,
  file = false,
  find = '',
}: {
  id: string
  name: string
  file?: boolean
  find?: string
}) {
  const [view, setView] = useState<View>({ kind: 'loading' }),
    [revision, reload] = useState(0)
  useEffect(() => {
    const ctrl = new AbortController()
    let objectURL = ''
    setView({ kind: 'loading' })
    async function show() {
      const r = await fetch(
        '/api/' + (file ? 'files/' : 'services/') + encodeURIComponent(id) + '/drive-preview',
        {
          headers: { 'X-Projects': '1', 'X-Projects-Scope': scope() },
          signal: ctrl.signal,
          redirect: 'error',
          cache: 'no-store',
        },
      )
      if (!r.ok) {
        const error = await r.json().catch(() => ({}))
        throw new Error(error.error || 'ファイルを読み込めませんでした。')
      }
      if (r.status === 204) {
        if (!ctrl.signal.aborted) setView({ kind: 'none' })
        return
      }
      const type = r.headers.get('X-Plot-Preview-Type') || ''
      if (type === 'text/plain') {
        const text = await r.text()
        if (!ctrl.signal.aborted)
          setView({
            kind: 'text',
            value: text,
            csv: r.headers.get('X-Plot-Preview-Format') === 'first-sheet-csv',
          })
      } else if (type === 'application/pdf') {
        const blob = await r.blob()
        if (!ctrl.signal.aborted) setView({ kind: 'pdf', blob })
      } else if (/^image\/(png|jpeg|webp|avif|gif)$/.test(type)) {
        const blob = await r.blob()
        if (!ctrl.signal.aborted) {
          objectURL = URL.createObjectURL(blob.slice(0, blob.size, type))
          setView({ kind: 'image', value: objectURL })
        }
      } else if (!ctrl.signal.aborted) setView({ kind: 'none' })
    }
    void show().catch((e) => {
      if (!ctrl.signal.aborted)
        setView({
          kind: 'error',
          value: e instanceof TypeError ? 'ファイルを読み込めませんでした。' : e.message,
        })
    })
    return () => {
      ctrl.abort()
      if (objectURL) URL.revokeObjectURL(objectURL)
    }
  }, [id, file, revision])
  if (view.kind === 'loading') return <p role="status">プレビューを読み込み中</p>
  if (view.kind === 'none') return <p>この形式はプレビューできません。</p>
  if (view.kind === 'error')
    return (
      <>
        <p role="alert">{view.value}</p>
        <Button variant="secondary" onClick={() => reload((v) => v + 1)}>
          再読み込み
        </Button>
      </>
    )
  if (view.kind === 'pdf') return <PDFPreview blob={view.blob} find={find} />
  if (view.kind === 'text')
    return (
      <>
        {view.csv && <p>最初のシート（CSV）</p>}
        <TextPreview text={view.value} initialQuery={find} />
      </>
    )
  if (view.kind === 'image')
    return (
      <img
        src={view.value}
        alt={name}
        className="max-w-full object-contain"
        onError={() => setView({ kind: 'error', value: '画像を表示できませんでした。' })}
      />
    )
  return null
}
