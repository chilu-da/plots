import { useEffect, useState } from 'react'
import {
  ArrowClockwise,
  ArrowSquareOut,
  CaretDown,
  CaretRight,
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
import { message } from './data'
import { Button, Icon } from './ui'
import { cached, remoteRead } from './remote-cache'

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
  const url =
    '/api/services/' +
    id +
    '/figma-image?' +
    new URLSearchParams({ file, node: node.id, retry: String(version) })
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
        ) : (
          <img
            src={url}
            alt={node.name + 'のプレビュー'}
            style={{
              width: zoom === 100 ? 'auto' : zoom + '%',
              maxWidth: zoom <= 100 ? '100%' : 'none',
            }}
            onLoad={() => setLoading(false)}
            onError={() => {
              setLoading(false)
              show('プレビューを取得できませんでした。権限とAPI利用上限を確認してください。')
            }}
          />
        )}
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
  const tree = loaded?.file === file ? loaded?.data : file ? cached<FigmaTree>(path) : undefined
  const [error, show] = useState('')
  const [refresh, retry] = useState(0)
  const [selected, select] = useState<{ file: string; node: FigmaNode }>()
  const node = selected?.file === file ? selected?.node : findRenderable(tree?.pages || [])
  useEffect(() => {
    if (!file) return
    let active = true
    show('')
    remoteRead<FigmaTree>(path + (refresh ? '&refresh=1' : ''), {}, refresh > 0)
      .then((data) => {
        if (active) setTree({ file, data })
      })
      .catch((e) => {
        if (active) show(message(e))
      })
    return () => {
      active = false
    }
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
        <div className="figma-split">
          <aside className="figma-sidebar" aria-label="Figmaレイヤー">
            <h3>{tree.name}</h3>
            <div className="figma-layer-heading">レイヤー</div>
            <ul>
              {tree.pages.map((p) => (
                <Branch
                  key={p.id}
                  node={p}
                  selected={node?.id}
                  onSelect={(node) => select({ file, node })}
                />
              ))}
            </ul>
            {tree.truncated && <small>一部の深いレイヤーはFigmaで確認できます。</small>}
          </aside>
          {node ? (
            <Preview
              key={file + ':' + node.id + ':' + refresh}
              id={connection.id}
              file={file}
              node={node}
            />
          ) : (
            <p>プレビューできるレイヤーがありません。</p>
          )}
        </div>
      )}
    </section>
  )
}
