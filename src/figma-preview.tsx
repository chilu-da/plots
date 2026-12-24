import { useEffect, useState, useRef } from 'react'
import {
  ArrowClockwise,
  ArrowSquareOut,
  CaretDown,
  CaretLeft,
  CaretRight,
  DiamondsFour,
  FrameCorners,
  Image,
  Stack,
  TextT,
  SquaresFour,
  File,
} from '@phosphor-icons/react'
import type { Entry } from '../shared/model'
import type { Remote } from '../shared/service'
import { api, message, session, Problem } from './data'
import { Button } from './ui'
import './figma-preview.css'

type Layer = { id: string; name: string; type: string; expandable: boolean }
type Page = Layer & { children: Layer[] }
type Tree = { name: string; pages: Page[]; components: Layer[] }
const icons: Record<string, typeof File> = {
  CANVAS: File,
  FRAME: FrameCorners,
  GROUP: Stack,
  COMPONENT: DiamondsFour,
  COMPONENT_SET: DiamondsFour,
  INSTANCE: DiamondsFour,
  TEXT: TextT,
  RECTANGLE: SquaresFour,
  IMAGE: Image,
}
const scope = () =>
  encodeURIComponent(JSON.stringify([session.generation, session.workspace, session.user]))

export function FigmaPreview({
  connection,
  row,
  back,
  children,
}: {
  connection: Entry
  row: Remote
  back: string
  children?: React.ReactNode
}) {
  const file = row.id || (row.url ? new URL(row.url).pathname.split('/')[2] : '')
  const query = (endpoint: string, node?: string) =>
    'services/' +
    connection.id +
    '/' +
    endpoint +
    '?' +
    new URLSearchParams({ file, ...(node ? { node } : {}) })
  const [tree, setTree] = useState<Tree>(),
    [error, setError] = useState(''),
    [retry, setRetry] = useState(0)
  const [expanded, setExpanded] = useState<Set<string>>(new Set()),
    [layers, setLayers] = useState<Record<string, Layer[]>>({})
  const [loading, setLoading] = useState<Set<string>>(new Set()),
    [layerErrors, setLayerErrors] = useState<Record<string, string>>({})
  const [selected, setSelected] = useState<Layer>(),
    [panel, setPanel] = useState<'layers' | 'components'>('layers')
  const [image, setImage] = useState(''),
    [imageError, setImageError] = useState(''),
    [renderRetry, setRenderRetry] = useState(0)
  const [mobilePreview, showMobilePreview] = useState(false)
  const requests = useRef(new Map<string, AbortController>())
  const alive = useRef(false)

  useEffect(() => {
    const ctrl = new AbortController()
    alive.current = true
    setTree(undefined)
    setSelected(undefined)
    setError('')
    setLayers({})
    setExpanded(new Set())
    setLayerErrors({})
    setLoading(new Set())
    api<Tree>(query('figma-tree'), { signal: ctrl.signal })
      .then((data) => {
        if (ctrl.signal.aborted) return
        setTree(data)
        setExpanded(new Set(data.pages.length ? [data.pages[0].id] : []))
        setLayers(Object.fromEntries(data.pages.map((p) => [p.id, p.children])))
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setError(message(e))
      })
    return () => {
      alive.current = false
      ctrl.abort()
      for (const pending of requests.current.values()) pending.abort()
      requests.current.clear()
    }
  }, [connection.id, file, retry])

  async function toggle(node: Layer) {
    if (expanded.has(node.id)) {
      setExpanded((s) => {
        const next = new Set(s)
        next.delete(node.id)
        return next
      })
      return
    }
    setExpanded((s) => new Set(s).add(node.id))
    if (layers[node.id] || requests.current.has(node.id)) return
    const ctrl = new AbortController()
    requests.current.set(node.id, ctrl)
    setLoading((s) => new Set(s).add(node.id))
    setLayerErrors((v) => ({ ...v, [node.id]: '' }))
    try {
      const data = await api<{ children: Layer[] }>(query('figma-tree', node.id), {
        signal: ctrl.signal,
      })
      if (!ctrl.signal.aborted && alive.current) setLayers((v) => ({ ...v, [node.id]: data.children }))
    } catch (e) {
      if (!ctrl.signal.aborted && alive.current) {
        setLayerErrors((v) => ({ ...v, [node.id]: message(e) }))
      }
    } finally {
      if (requests.current.get(node.id) === ctrl) requests.current.delete(node.id)
      if (!ctrl.signal.aborted && alive.current)
        setLoading((s) => {
          const next = new Set(s)
          next.delete(node.id)
          return next
        })
    }
  }

  useEffect(() => {
    const ctrl = new AbortController()
    let objectUrl = ''
    setImage('')
    setImageError('')
    if (!selected) return () => ctrl.abort()
    fetch('/api/' + query('figma-image', selected.id), {
      headers: { 'X-Projects': '1', 'X-Projects-Scope': scope() },
      redirect: 'error',
      signal: ctrl.signal,
    })
      .then(async (response) => {
        if (!response.ok) {
          const info = await response.json().catch(() => ({}))
          const problem = new Problem(info.error || '画像を読み込めませんでした。')
          problem.status = response.status
          throw problem
        }
        const blob = await response.blob()
        if (ctrl.signal.aborted) return
        objectUrl = URL.createObjectURL(blob)
        setImage(objectUrl)
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setImageError(message(e))
      })
    return () => {
      ctrl.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [connection.id, file, selected?.id, renderRetry])

  function choose(node: Layer) {
    setSelected(node)
    showMobilePreview(true)
  }
  function branch(node: Layer, depth = 0) {
    const Icon = icons[node.type] || SquaresFour
    const open = expanded.has(node.id)
    return (
      <li key={node.id}>
        <div
          className="figma-layer"
          style={{ paddingInlineStart: Math.min(depth, 10) * 14 }}
          data-selected={selected?.id === node.id || undefined}
        >
          {node.expandable ? (
            <button
              type="button"
              className="figma-disclosure"
              aria-label={node.name + (open ? 'を閉じる' : 'を展開')}
              aria-expanded={open}
              onClick={() => void toggle(node)}
            >
              {open ? <CaretDown /> : <CaretRight />}
            </button>
          ) : (
            <span className="figma-disclosure" />
          )}
          <button
            type="button"
            className="figma-select"
            aria-pressed={selected?.id === node.id}
            onClick={() => choose(node)}
          >
            <Icon
              aria-hidden="true"
              className={
                node.type.startsWith('COMPONENT') || node.type === 'INSTANCE'
                  ? 'figma-component-icon'
                  : undefined
              }
            />
            <span>{node.name}</span>
          </button>
        </div>
        {open && (
          <ul>
            {loading.has(node.id) && (
              <li role="status" className="figma-layer-message">
                読み込み中
              </li>
            )}
            {layerErrors[node.id] && (
              <li className="figma-layer-message">
                <span role="alert">{layerErrors[node.id]}</span>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setExpanded((s) => {
                      const n = new Set(s)
                      n.delete(node.id)
                      return n
                    })
                  }}
                >
                  閉じる
                </Button>
              </li>
            )}
            {layers[node.id]?.length === 0 && (
              <li className="figma-layer-message">レイヤーはありません。</li>
            )}
            {layers[node.id]?.map((child) => branch(child, depth + 1))}
          </ul>
        )}
      </li>
    )
  }
  return (
    <section className="figma-frame" aria-label="Figmaプレビュー" data-mobile-preview={mobilePreview}>
      <div className="figma-heading">
        <Button asChild variant="ghost">
          <a href={back} aria-label="連携先一覧に戻る">
            <CaretLeft />
          </a>
        </Button>
        <h2>{tree?.name || row.label}</h2>
        {row.url && (
          <Button asChild variant="ghost">
            <a href={row.url} target="_blank" rel="noreferrer" aria-label="Figmaで開く">
              <ArrowSquareOut />
            </a>
          </Button>
        )}
        {children}
      </div>
      {!tree && !error && <p role="status">Figmaのページを読み込み中</p>}
      {error && (
        <>
          <p role="alert">{error}</p>
          <Button variant="secondary" onClick={() => setRetry((x) => x + 1)}>
            再読み込み
          </Button>
        </>
      )}
      {tree && (
        <div className="figma-workspace">
          <aside className="figma-layers" aria-label="レイヤー一覧">
            <nav className="figma-layer-tabs" aria-label="Figmaの項目">
              <button type="button" aria-pressed={panel === 'layers'} onClick={() => setPanel('layers')}>
                レイヤー
              </button>
              <button
                type="button"
                aria-pressed={panel === 'components'}
                onClick={() => setPanel('components')}
              >
                コンポーネント
              </button>
            </nav>
            <ul className="figma-tree">
              {(panel === 'layers' ? tree.pages : tree.components).map((node) => branch(node))}
            </ul>
            {(panel === 'layers' ? !tree.pages.length : !tree.components.length) && (
              <p>{panel === 'layers' ? 'ページはありません。' : 'コンポーネントはありません。'}</p>
            )}
          </aside>
          <section className="figma-canvas" aria-label="選択したレイヤーのプレビュー">
            <div className="figma-preview-heading">
              <Button
                className="figma-mobile-back"
                variant="ghost"
                onClick={() => showMobilePreview(false)}
                aria-label="レイヤー一覧に戻る"
              >
                <CaretLeft />
              </Button>
              <h3>{selected?.name || 'プレビュー'}</h3>
              {selected && (
                <Button
                  variant="ghost"
                  onClick={() => setRenderRetry((x) => x + 1)}
                  aria-label="プレビューを再読み込み"
                >
                  <ArrowClockwise />
                </Button>
              )}
            </div>
            {!selected ? (
              <p>レイヤーを選択してください。</p>
            ) : imageError ? (
              <div role="alert">{imageError}</div>
            ) : !image ? (
              <p role="status">プレビューを読み込み中</p>
            ) : (
              <img
                src={image}
                alt={selected.name + ' のプレビュー'}
                onError={() => setImageError('画像を表示できませんでした。再読み込みしてください。')}
              />
            )}
          </section>
        </div>
      )}
    </section>
  )
}
