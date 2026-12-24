import { useEffect, useState } from 'react'
import { scope } from './data'
import { Button } from './ui'
type View = { kind: 'loading' | 'none' } | { kind: 'error' | 'text' | 'image'; value: string }
export function DrivePreview({ connection, name }: { connection: string; name: string }) {
  const [view, setView] = useState<View>({ kind: 'loading' }),
    [revision, reload] = useState(0)
  useEffect(() => {
    const ctrl = new AbortController()
    let objectURL = ''
    setView({ kind: 'loading' })
    async function show() {
      const r = await fetch('/api/services/' + encodeURIComponent(connection) + '/drive-preview', {
        headers: { 'X-Projects': '1', 'X-Projects-Scope': scope() },
        signal: ctrl.signal,
        redirect: 'error',
        cache: 'no-store',
      })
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
        if (!ctrl.signal.aborted) setView({ kind: 'text', value: text })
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
  }, [connection, revision])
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
  if (view.kind === 'text')
    return (
      <pre aria-label="ファイルの内容" className="whitespace-pre-wrap break-words">
        {view.value}
      </pre>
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
