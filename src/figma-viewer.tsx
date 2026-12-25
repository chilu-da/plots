import { useEffect, useState } from 'react'
import {
  ArrowClockwise,
  ArrowSquareOut,
  CaretDown,
  CaretRight,
  CaretLeft,
  Diamond,
  FrameCorners,
  Stack,
  TextT,
  Square,
  Minus,
  Plus,
} from '@phosphor-icons/react'
import type { FigmaNode, FigmaTree } from '../shared/resources'
import type { Remote } from '../shared/service'
import type { Entry } from '../shared/model'
import { api, message, scope } from './data'
import { Button, Icon } from './ui'

const iconFor = (type: string) =>
  type === 'CANVAS' || type === 'SECTION'
    ? Stack
    : type.includes('COMPONENT') || type === 'INSTANCE'
      ? Diamond
      : type === 'FRAME'
        ? FrameCorners
        : type === 'TEXT'
          ? TextT
          : Square
function findRenderable(nodes: FigmaNode[]): FigmaNode | undefined {
  for (const node of nodes) {
    if (node.type === 'FRAME' || node.type === 'COMPONENT' || node.type === 'COMPONENT_SET') return node
    const child = findRenderable(node.children)
    if (child) return child
  }
  return nodes.find((n) => n.type !== 'CANVAS') || nodes[0]?.children[0]
}
function Branch({
  node,
  selected,
  onSelect,
  depth = 0,
}: {
  node: FigmaNode
  selected?: string
  onSelect: (n: FigmaNode) => void
  depth?: number
}) {
  const [open, expand] = useState(depth === 0 || node.type === 'SECTION')
  const Mark = iconFor(node.type)
  return (
    <li>
      <div
        className="figma-layer"
        data-selected={selected === node.id}
        style={{ paddingInlineStart: Math.min(depth, 9) * 12 }}
      >
        {node.children.length ? (
          <Icon label={(open ? '閉じる ' : '展開 ') + node.name} onClick={() => expand(!open)}>
            {open ? <CaretDown size={12} /> : <CaretRight size={12} />}
          </Icon>
        ) : (
          <span className="figma-layer-spacer" />
        )}
        <button
          type="button"
          aria-current={selected === node.id ? 'true' : undefined}
          onClick={() => {
            if (node.type === 'CANVAS') expand(!open)
            else onSelect(node)
          }}
        >
          <Mark size={16} />
          <span>{node.name || node.type}</span>
        </button>
      </div>
      {open && !!node.children.length && (
        <ul>
          {node.children.map((n) => (
            <Branch key={n.id} node={n} selected={selected} onSelect={onSelect} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  )
}
function Preview({ id, file, node }: { id: string; file: string; node: FigmaNode }) {
  const [error, show] = useState('')
  const [loading, setLoading] = useState(true)
  const [version, retry] = useState(0)
  const [zoom, setZoom] = useState(100)
  const [source, setSource] = useState('')
  const url =
    '/api/services/' +
    id +
    '/figma-image?' +
    new URLSearchParams({ file, node: node.id, retry: String(version) })
  useEffect(() => {
    const ctrl = new AbortController()
    let src = ''
    setSource('')
    show('')
    setLoading(true)
    fetch(url, {
      redirect: 'error',
      cache: 'no-store',
      signal: ctrl.signal,
      headers: { 'X-Projects': '1', 'X-Projects-Scope': scope() },
    })
      .then(async (r) => {
        if (!r.ok) {
          const body = await r.json().catch(() => ({}))
          throw new Error(body.error || 'プレビューを読み込めませんでした。')
        }
        if (r.headers.get('content-type')?.split(';')[0] !== 'image/png')
          throw new Error('画像を表示できませんでした。')
        const blob = await r.blob()
        if (!ctrl.signal.aborted) setSource((src = URL.createObjectURL(blob)))
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) {
          show(e instanceof TypeError ? 'プレビューを読み込めませんでした。' : e.message)
          setLoading(false)
        }
      })
    return () => {
      ctrl.abort()
      URL.revokeObjectURL(src)
    }
  }, [url])

  return (
    <div className="figma-preview">
      <div className="figma-preview-bar">
        <strong>{node.name}</strong>
        <div className="tools">
          <Icon label="縮小" disabled={zoom <= 25} onClick={() => setZoom((z) => z - 25)}>
            <Minus />
          </Icon>
          <Button variant="ghost" onClick={() => setZoom(100)}>
            {zoom}%
          </Button>
          <Icon label="拡大" disabled={zoom >= 300} onClick={() => setZoom((z) => z + 25)}>
            <Plus />
          </Icon>
        </div>
      </div>
      <div className="figma-preview-area">
        {loading && !error && <p role="status">プレビューを読み込み中</p>}
        {error ? (
          <div>
            <p role="alert">{error}</p>
            <Button
              variant="secondary"
              onClick={() => {
                show('')
                setLoading(true)
                retry((v) => v + 1)
              }}
            >
              再試行
            </Button>
          </div>
        ) : source ? (
          <img
            src={source}
            alt={node.name + 'のプレビュー'}
            style={{
              width: zoom === 100 ? 'auto' : zoom + '%',
              maxWidth: zoom <= 100 ? '100%' : 'none',
            }}
            onLoad={() => setLoading(false)}
            onError={() => {
              setLoading(false)
              show('画像を表示できませんでした。')
            }}
          />
        ) : null}
      </div>
    </div>
  )
}
export function FigmaViewer({ connection, rows }: { connection: Entry; rows?: Remote[] }) {
  const folder = connection.target!.startsWith('https://www.figma.com/files/project/')
  const files = (rows || []).filter((r) => r.type === 'デザイン' && r.id)
  const [fileChoice, pick] = useState('')
  const file = folder
    ? (files.find((r) => r.id === fileChoice) || files[0])?.id
    : new URL(connection.target!).pathname.split('/')[2]
  const path = 'services/' + connection.id + '/figma-tree?' + new URLSearchParams({ file: file || '' })
  const [loaded, setTree] = useState<{ file: string; data: FigmaTree }>()
  const tree = loaded?.file === file ? loaded?.data : undefined
  const [error, show] = useState('')
  const [refresh, retry] = useState(0)
  const [selected, select] = useState<{ file: string; node: FigmaNode }>()
  const [tab, setTab] = useState<'layers' | 'components'>('layers')
  const [inventory, setInventory] = useState<{
    file: string
    revision: number
    components: FigmaNode[]
  }>()
  const [componentError, setComponentError] = useState('')
  const [componentRevision, retryComponents] = useState(0)
  const [mobileDetail, setMobileDetail] = useState(false)
  const [narrow, setNarrow] = useState(() => matchMedia('(max-width: 700px)').matches)
  useEffect(() => {
    const mq = matchMedia('(max-width: 700px)')
    const change = () => setNarrow(mq.matches)
    mq.addEventListener('change', change)
    return () => mq.removeEventListener('change', change)
  }, [])
  const componentRows =
    inventory?.file === file && inventory?.revision === componentRevision
      ? inventory?.components
      : undefined
  useEffect(() => {
    if (!file || tab !== 'components' || componentRows) return
    const ctrl = new AbortController()
    setComponentError('')
    api<{ components: Array<Omit<FigmaNode, 'children'>> }>(
      'services/' + connection.id + '/figma-components?' + new URLSearchParams({ file }),
      { signal: ctrl.signal },
    )
      .then((data) => {
        if (!ctrl.signal.aborted)
          setInventory({
            file,
            revision: componentRevision,
            components: data.components.map((c) => ({ ...c, children: [] })),
          })
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) {
          setInventory(undefined)
          setComponentError(message(e))
        }
      })
    return () => ctrl.abort()
  }, [file, tab, connection.id, componentRevision, componentRows])
  const openNode = (node: FigmaNode) => {
    if (file) {
      select({ file, node })
      setMobileDetail(true)
    }
  }

  const node =
    selected?.file === file
      ? selected?.node
      : tab === 'layers'
        ? findRenderable(tree?.pages || [])
        : undefined
  useEffect(() => {
    if (!file) return
    const ctrl = new AbortController()
    show('')
    setTree(undefined)
    api<FigmaTree>(path, { signal: ctrl.signal })
      .then((data) => {
        if (!ctrl.signal.aborted) setTree({ file, data })
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) show(message(e))
      })
    return () => ctrl.abort()
  }, [file, path, refresh])
  const external = folder ? files.find((r) => r.id === file)?.url : connection.target
  return (
    <section className="figma-workspace">
      <div className="figma-file-toolbar">
        {folder && files.length > 0 && (
          <select
            aria-label="Figmaファイル"
            value={file}
            onChange={(e) => {
              pick(e.target.value)
              select(undefined)
              setMobileDetail(false)
              setInventory(undefined)
              retryComponents((v) => v + 1)
            }}
          >
            {files.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
        )}
        {external && (
          <Button asChild variant="ghost">
            <a href={external} target="_blank" rel="noreferrer">
              Figmaで開く <ArrowSquareOut />
            </a>
          </Button>
        )}
        {file && (
          <Icon
            label="レイヤーを更新"
            onClick={() => {
              select(undefined)
              setMobileDetail(false)
              setInventory(undefined)
              retryComponents((v) => v + 1)
              retry((v) => v + 1)
            }}
          >
            <ArrowClockwise />
          </Icon>
        )}
      </div>
      {folder && !rows && <p role="status">ファイルを読み込み中</p>}
      {folder && rows && !files.length && (
        <p>
          ファイルを一覧表示できません。ファイルURLを直接連携するか、Figmaのフォルダ読み取り権限を確認してください。
        </p>
      )}
      {file && !tree && !error && <p role="status">レイヤーを読み込み中</p>}
      {error && (
        <p role="alert">
          {error}{' '}
          <Button variant="secondary" onClick={() => retry((v) => v + 1)}>
            再試行
          </Button>
        </p>
      )}
      {tree && file && (
        <div className="figma-split" data-mobile-detail={narrow && mobileDetail && !!node}>
          <aside className="figma-sidebar" aria-label="Figmaレイヤー">
            <h3>{tree.name}</h3>
            <nav aria-label="Figmaパネル" className="resource-strip">
              <button
                type="button"
                aria-current={tab === 'layers' ? 'page' : undefined}
                onClick={() => {
                  setTab('layers')
                  select(undefined)
                  setMobileDetail(false)
                }}
              >
                レイヤー
              </button>
              <button
                type="button"
                aria-current={tab === 'components' ? 'page' : undefined}
                onClick={() => {
                  setTab('components')
                  select(undefined)
                  setMobileDetail(false)
                  setInventory(undefined)
                  retryComponents((v) => v + 1)
                }}
              >
                コンポーネント
              </button>
            </nav>
            {tab === 'layers' ? (
              <>
                <ul>
                  {tree.pages.map((p) => (
                    <Branch key={p.id} node={p} selected={node?.id} onSelect={openNode} />
                  ))}
                </ul>
                {tree.truncated && <small>一部の深いレイヤーはFigmaで確認できます。</small>}
              </>
            ) : componentError ? (
              <div className="figma-panel-status">
                <p role="alert">{componentError}</p>
                <Button variant="secondary" onClick={() => retryComponents((v) => v + 1)}>
                  再読み込み
                </Button>
              </div>
            ) : !componentRows ? (
              <p role="status" className="figma-panel-status">
                コンポーネントを読み込み中
              </p>
            ) : componentRows.length === 0 ? (
              <p className="figma-panel-status">このファイルにコンポーネントはありません。</p>
            ) : (
              <ul>
                {componentRows.map((n) => (
                  <li key={n.id}>
                    <div className="figma-layer" data-selected={node?.id === n.id}>
                      <button
                        type="button"
                        title={n.name}
                        aria-current={node?.id === n.id ? 'true' : undefined}
                        onClick={() => openNode(n)}
                      >
                        <Diamond size={16} />
                        <span>
                          {n.name ||
                            (n.type === 'COMPONENT_SET' ? 'コンポーネントセット' : 'コンポーネント')}
                        </span>
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </aside>
          {(!narrow || mobileDetail) &&
            (node ? (
              <div className="min-w-0">
                {narrow && (
                  <Button variant="ghost" onClick={() => setMobileDetail(false)}>
                    <CaretLeft />
                    戻る
                  </Button>
                )}
                <Preview
                  key={file + ':' + node.id + ':' + refresh}
                  id={connection.id}
                  file={file}
                  node={node}
                />
              </div>
            ) : (
              <p className="figma-panel-status">
                プレビューする{tab === 'layers' ? 'レイヤー' : 'コンポーネント'}を選んでください。
              </p>
            ))}
        </div>
      )}
    </section>
  )
}
