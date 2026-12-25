import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import {
  ArrowCounterClockwise,
  ArrowClockwise,
  PencilSimple,
  Eraser,
  Square,
  Circle,
  LineSegment,
  TextT,
  Cursor,
  Hand,
  Trash,
  Plus,
  Minus,
  Pencil,
  Check,
} from '@phosphor-icons/react'
import { Button, Icon } from './ui'
import {
  canvasWidth as W,
  canvasHeight as H,
  drawingText,
  handwritingLimit,
  maxPoints,
  maxStrokes,
  parseDrawing,
  type DrawingDocument,
  type DrawingElement as Element,
  type DrawingPoint as Pt,
} from '../shared/handwriting'
import './handwriting.css'

type Mode = 'pen' | 'rectangle' | 'ellipse' | 'line' | 'text' | 'select' | 'erase' | 'pan'
type TextObject = Extract<Element, { type: 'text' }>
const colorNames = { ink: '標準', blue: '青', red: '赤', green: '緑' } as const
const palette = { ink: 'var(--foreground)', blue: 'var(--brand)', red: '#DE6666', green: '#66DE84' }
const labels = {
  pen: 'ペン',
  rectangle: '四角形',
  ellipse: '円',
  line: '直線',
  text: 'テキスト',
  select: '選択',
  erase: '消しゴム',
  pan: '移動',
}
const marks = {
  pen: PencilSimple,
  rectangle: Square,
  ellipse: Circle,
  line: LineSegment,
  text: TextT,
  select: Cursor,
  erase: Eraser,
  pan: Hand,
}
function point(x: number, y: number): Pt {
  return [Math.round(Math.max(0, Math.min(W, x))), Math.round(Math.max(0, Math.min(H, y)))]
}
const distance = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1])
function bounds(e: Element) {
  const pts =
    e.type === 'pen'
      ? e.points
      : e.type === 'text'
        ? [
            e.at,
            point(
              e.at[0] +
                Math.min(
                  W - e.at[0],
                  Math.max(...drawingText(e).map((r) => Array.from(r).length), 1) * e.size,
                ),
              e.at[1] + (drawingText(e).length * 1.2 + 0.3) * e.size,
            ),
          ]
        : [e.a, e.b]
  const xs = pts.map((p) => p[0]),
    ys = pts.map((p) => p[1])
  return {
    x: Math.min(...xs),
    y: Math.min(...ys),
    w: Math.max(...xs) - Math.min(...xs),
    h: Math.max(...ys) - Math.min(...ys),
  }
}
function move(e: Element, dx: number, dy: number): Element {
  const b = bounds(e),
    x = Math.max(-b.x, Math.min(dx, W - b.x - b.w)),
    y = Math.max(-b.y, Math.min(dy, H - b.y - b.h))
  const shift = (p: Pt) => point(p[0] + x, p[1] + y)
  return e.type === 'pen'
    ? { ...e, points: e.points.map(shift) }
    : e.type === 'text'
      ? { ...e, at: shift(e.at) }
      : { ...e, a: shift(e.a), b: shift(e.b) }
}
function Mark({ element: e }: { element: Element }) {
  const paint = palette[e.color]
  if (e.type === 'text')
    return (
      <text x={e.at[0]} y={e.at[1] + e.size} fill={paint} fontSize={e.size}>
        {drawingText(e).map((line, k) => (
          <tspan key={k} x={e.at[0]} dy={k ? e.size * 1.2 : 0}>
            {line || ' '}
          </tspan>
        ))}
      </text>
    )
  const props = {
    stroke: paint,
    strokeWidth: e.width,
    fill: 'none',
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    pointerEvents: 'stroke' as const,
  }
  if (e.type === 'pen') {
    if (e.points.length === 1)
      return <circle cx={e.points[0][0]} cy={e.points[0][1]} r={e.width / 2} fill={paint} />
    return (
      <>
        <polyline
          points={e.points.map((p) => p.join(',')).join(' ')}
          {...props}
          stroke="transparent"
          strokeWidth={Math.max(30, e.width)}
        />
        <polyline points={e.points.map((p) => p.join(',')).join(' ')} {...props} />
      </>
    )
  }
  const b = bounds(e)
  if (e.type === 'rectangle')
    return (
      <rect x={b.x} y={b.y} width={b.w} height={b.h} {...props} fill="transparent" pointerEvents="all" />
    )
  if (e.type === 'ellipse')
    return (
      <ellipse
        cx={b.x + b.w / 2}
        cy={b.y + b.h / 2}
        rx={b.w / 2}
        ry={b.h / 2}
        {...props}
        fill="transparent"
        pointerEvents="all"
      />
    )
  return <line x1={e.a[0]} y1={e.a[1]} x2={e.b[0]} y2={e.b[1]} {...props} />
}
type Transaction = { pointer: number; start: Pt; original?: Element; draft: Element }
export function HandwritingEditor({
  value,
  writable,
  update,
}: {
  value: string
  writable: boolean
  update: (v: string) => void
}) {
  const doc = useMemo(() => parseDrawing(value), [value])
  const [mode, tool] = useState<Mode>('pen')
  const [color, setColor] = useState<Element['color']>('ink'),
    [width, setWidth] = useState(6)
  const [selected, select] = useState<string>()
  const [editing, setEditing] = useState<{
    at: Pt
    id?: string
    value: string
    size: number
    color: Element['color']
  }>()
  const [ghost, setGhost] = useState<Element>()
  const [zoom, setZoom] = useState(100)
  const [issue, error] = useState('')
  const [, changed] = useState(0)
  const svg = useRef<SVGSVGElement>(null),
    tx = useRef<Transaction | undefined>(undefined),
    undo = useRef<string[]>([]),
    redo = useRef<string[]>([]),
    ownValue = useRef(value)
  // Props can change when a collaborator saves. History from the older document
  // is not valid for that new document. Never replace collaborator changes with stale undo.
  useEffect(() => {
    if (ownValue.current !== value) {
      ownValue.current = value
      undo.current = []
      redo.current = []
      tx.current = undefined
      setGhost(undefined)
      select(undefined)
      setEditing(undefined)
      changed((x) => x + 1)
    }
  }, [value])
  function commit(items: Element[]) {
    if (!writable || !doc) return false
    const next = JSON.stringify({ version: 1, items } satisfies DrawingDocument)
    if (next === value) return true
    if (items.length > maxStrokes || next.length > handwritingLimit || !parseDrawing(next)) {
      error('メモの容量上限です。不要な線や図形を削除してください。')
      return false
    }
    undo.current.push(value)
    undo.current = undo.current.slice(-30)
    redo.current = []
    ownValue.current = next
    update(next)
    changed((x) => x + 1)
    error('')
    return true
  }
  function go(direction: 'undo' | 'redo') {
    if (!writable || !doc) return
    const [from, to] = direction === 'undo' ? [undo, redo] : [redo, undo]
    const target = from.current.pop()
    if (target === undefined) return
    to.current.push(value)
    ownValue.current = target
    update(target)
    select(undefined)
    setEditing(undefined)
    error('')
    changed((n) => n + 1)
  }
  function locate(e: { clientX: number; clientY: number }): Pt | null {
    try {
      const m = svg.current?.getScreenCTM()
      if (!m) return null
      const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse())
      return point(p.x, p.y)
    } catch {
      return null
    }
  }
  const current = doc?.items.find((i) => i.id === selected)
  function replace(item: Element) {
    if (doc) commit(doc.items.map((i) => (i.id === item.id ? item : i)))
  }
  function remove(id: string) {
    if (doc && commit(doc.items.filter((i) => i.id !== id))) {
      select(undefined)
      setEditing(undefined)
    }
  }
  function down(e: ReactPointerEvent<SVGSVGElement>) {
    if (!doc || !writable || mode === 'pan' || e.button !== 0 || tx.current) return
    if (editing) return
    const p = locate(e)
    if (!p) return
    const target = (e.target as SVGElement).closest?.<SVGElement>('[data-mark-id]')
    const item = doc.items.find((i) => i.id === target?.dataset.markId)
    if (mode === 'erase') {
      if (item) remove(item.id)
      return
    }
    if (mode === 'text') {
      select(undefined)
      setEditing({
        at: point(Math.min(p[0], W - 60), Math.min(p[1], H - 60)),
        value: '',
        size: 44,
        color,
      })
      return
    }
    if (mode === 'select' && !item) {
      select(undefined)
      return
    }
    const id = crypto.randomUUID()
    const draft: Element =
      mode === 'select'
        ? item!
        : mode === 'pen'
          ? { type: 'pen', id, color, width, points: [p] }
          : { type: mode, id, color, width, a: p, b: p }
    if (item && mode === 'select') select(item.id)
    else select(undefined)
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      return
    }
    tx.current = {
      pointer: e.pointerId,
      start: p,
      draft,
      original: mode === 'select' ? item : undefined,
    }
    setGhost(draft)
    e.preventDefault()
  }
  function advance(e: ReactPointerEvent<SVGSVGElement>) {
    const t = tx.current
    if (!t || t.pointer !== e.pointerId) return
    const p = locate(e)
    if (!p) return
    if (t.original) {
      t.draft = move(t.original, p[0] - t.start[0], p[1] - t.start[1])
    } else if (t.draft.type === 'pen') {
      let samples = t.draft.points.slice()
      for (const a of [...(e.nativeEvent.getCoalescedEvents?.() || []), e.nativeEvent]) {
        const next = locate(a)
        if (next && distance(samples[samples.length - 1], next) >= 2) {
          if (samples.length >= maxPoints)
            samples = samples.filter((_, i) => i % 2 === 0 || i === samples.length - 1)
          samples.push(next)
        }
      }
      t.draft = { ...t.draft, points: samples }
    } else if (t.draft.type !== 'text') t.draft = { ...t.draft, b: p }
    setGhost(t.draft)
  }
  function end(e: ReactPointerEvent<SVGSVGElement>, cancel = false) {
    if (tx.current?.pointer !== e.pointerId) return
    if (!cancel) advance(e)
    const t = tx.current
    tx.current = undefined
    setGhost(undefined)
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId))
        e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {}
    if (!cancel && doc) {
      const draft = t.draft
      if (draft.type !== 'pen' && draft.type !== 'text' && !t.original && distance(draft.a, draft.b) < 5)
        return
      if (t.original) {
        if (JSON.stringify(t.original) !== JSON.stringify(draft)) replace(draft)
      } else if (commit([...doc.items, draft])) select(draft.id)
    }
  }
  function setMode(m: Mode) {
    if (tx.current || editing) return
    tool(m)
    select(undefined)
    setEditing(undefined)
    error('')
  }
  function saveText() {
    if (!editing || !doc || !editing.value.trim()) return
    const e: TextObject = {
      type: 'text',
      id: editing.id || crypto.randomUUID(),
      at: editing.at,
      value: editing.value.trim(),
      size: editing.size,
      color: editing.color,
    }
    const height = drawingText(e).length * e.size * 1.2
    if (height > H) {
      error('テキストが描画面に収まりません。文字を小さくするか、分けて追加してください。')
      return
    }
    e.at = point(e.at[0], Math.min(e.at[1], H - height))
    if (commit(editing.id ? doc.items.map((i) => (i.id === e.id ? e : i)) : [...doc.items, e])) {
      select(e.id)
      tool('select')
      setEditing(undefined)
    }
  }
  function resize(delta: number) {
    if (!current) return
    if (current.type === 'text') {
      const e = { ...current, size: Math.max(20, Math.min(96, current.size + delta * 8)) }
      const h = drawingText(e).length * e.size * 1.2
      if (h > H) {
        error('テキストが描画面に収まりません。')
        return
      }
      e.at = point(e.at[0], Math.min(e.at[1], H - h))
      replace(e)
      return
    }
    if (current.type === 'pen') {
      replace({ ...current, width: Math.max(2, Math.min(18, current.width + delta * 2)) })
      return
    }
    const b = bounds(current),
      k = delta > 0 ? 1.15 : 0.85
    const scale = (p: Pt) => point(b.x + (p[0] - b.x) * k, b.y + (p[1] - b.y) * k)
    replace({ ...current, a: scale(current.a), b: scale(current.b) })
  }
  if (!doc) return <p role="alert">手書きメモを読み込めませんでした。</p>
  return (
    <div className="handwriting-editor">
      <div className="handwriting-tools">
        {writable && (
          <>
            <div className="handwriting-group" role="group" aria-label="描画ツール">
              {(Object.keys(marks) as Mode[]).map((m) => {
                const M = marks[m]
                return (
                  <Icon key={m} label={labels[m]} aria-pressed={mode === m} onClick={() => setMode(m)}>
                    <M />
                  </Icon>
                )
              })}
            </div>
            <div className="handwriting-group" role="group" aria-label="色と線幅">
              <label className="sr-only" htmlFor="ink-color">
                色
              </label>
              <select
                id="ink-color"
                value={color}
                onChange={(e) => {
                  const c = e.target.value as Element['color']
                  setColor(c)
                  if (current && mode === 'select') replace({ ...current, color: c })
                }}
              >
                {Object.entries(colorNames).map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
              <label className="sr-only" htmlFor="ink-width">
                線幅
              </label>
              <select id="ink-width" value={width} onChange={(e) => setWidth(Number(e.target.value))}>
                {[2, 4, 6, 10, 14, 18].map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div className="handwriting-group" role="group" aria-label="履歴">
              <Icon
                label="元に戻す"
                disabled={!!editing || !undo.current.length}
                onClick={() => go('undo')}
              >
                <ArrowCounterClockwise />
              </Icon>
              <Icon
                label="やり直す"
                disabled={!!editing || !redo.current.length}
                onClick={() => go('redo')}
              >
                <ArrowClockwise />
              </Icon>
            </div>
          </>
        )}
        <div className="handwriting-group" role="group" aria-label="表示倍率">
          <Icon label="縮小" disabled={zoom <= 100} onClick={() => setZoom((v) => v - 25)}>
            <Minus />
          </Icon>
          <Button variant="ghost" onClick={() => setZoom(100)}>
            {zoom}%
          </Button>
          <Icon label="拡大" disabled={zoom >= 200} onClick={() => setZoom((v) => v + 25)}>
            <Plus />
          </Icon>
        </div>
      </div>
      {writable && mode === 'select' && current && !editing && (
        <div className="handwriting-selection" role="group" aria-label="選択中の要素">
          {current.type === 'text' && (
            <Icon
              label="テキストを編集"
              onClick={() =>
                setEditing({
                  at: current.at,
                  id: current.id,
                  value: current.value,
                  size: current.size,
                  color: current.color,
                })
              }
            >
              <Pencil />
            </Icon>
          )}
          <Icon label="選択した要素を小さくする" onClick={() => resize(-1)}>
            <Minus />
          </Icon>
          <Icon label="選択した要素を大きくする" onClick={() => resize(1)}>
            <Plus />
          </Icon>
          <Icon label="選択した要素を削除" onClick={() => remove(current.id)}>
            <Trash />
          </Icon>
        </div>
      )}
      {editing && writable && (
        <div className="handwriting-text-form">
          <label htmlFor="handwriting-text">テキスト</label>
          <textarea
            id="handwriting-text"
            maxLength={1000}
            autoFocus
            value={editing.value}
            onChange={(e) => setEditing({ ...editing, value: e.target.value })}
          />
          <div className="handwriting-group">
            <label>
              文字サイズ{' '}
              <select
                value={editing.size}
                onChange={(e) => setEditing({ ...editing, size: Number(e.target.value) })}
              >
                {Array.from({ length: 10 }, (_, i) => 24 + i * 8)
                  .concat(editing.size)
                  .filter((x, i, a) => a.indexOf(x) === i)
                  .sort((a, b) => a - b)
                  .map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
              </select>
            </label>
            <Button variant="ghost" onClick={() => setEditing(undefined)}>
              キャンセル
            </Button>
            <Button disabled={!editing.value.trim()} onClick={saveText}>
              <Check />
              {editing.id ? '保存' : '追加'}
            </Button>
          </div>
        </div>
      )}
      {issue && <p role="alert">{issue}</p>}
      <div className="handwriting-viewport">
        <svg
          ref={svg}
          className="handwriting-canvas"
          aria-label="手書きメモの描画面"
          role="group"
          data-drawing={writable && mode !== 'pan'}
          viewBox={`0 0 ${W} ${H}`}
          style={{ width: zoom + '%' }}
          onPointerDown={down}
          onPointerMove={advance}
          onPointerUp={(e) => end(e)}
          onPointerCancel={(e) => end(e, true)}
          onLostPointerCapture={(e) => end(e, true)}
        >
          {doc.items.map((i) => {
            const e = ghost?.id === i.id ? ghost : i
            const b = bounds(e)
            return (
              <g
                key={i.id}
                data-mark-id={i.id}
                data-mark-type={i.type}
                aria-label={i.type === 'text' ? i.value : labels[i.type]}
                tabIndex={writable && mode === 'select' ? 0 : undefined}
                role={writable && mode === 'select' ? 'button' : undefined}
                onFocus={() => {
                  if (mode === 'select') select(i.id)
                }}
                onKeyDown={(ev) => {
                  if (!writable || mode !== 'select') return
                  if (ev.key === 'Delete' || ev.key === 'Backspace') {
                    ev.preventDefault()
                    remove(i.id)
                  } else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(ev.key)) {
                    ev.preventDefault()
                    replace(
                      move(
                        i,
                        ev.key === 'ArrowLeft' ? -10 : ev.key === 'ArrowRight' ? 10 : 0,
                        ev.key === 'ArrowUp' ? -10 : ev.key === 'ArrowDown' ? 10 : 0,
                      ),
                    )
                  }
                }}
              >
                <Mark element={e} />
                {selected === i.id && mode === 'select' && (
                  <rect
                    x={Math.max(0, b.x - 5)}
                    y={Math.max(0, b.y - 5)}
                    width={Math.max(12, b.w + 10)}
                    height={Math.max(12, b.h + 10)}
                    stroke="var(--brand)"
                    strokeWidth={2}
                    fill="none"
                    strokeDasharray="6 5"
                    pointerEvents="none"
                  />
                )}
              </g>
            )
          })}
          {ghost && !doc.items.some((i) => i.id === ghost.id) && (
            <g pointerEvents="none">
              <Mark element={ghost} />
            </g>
          )}
        </svg>
      </div>
    </div>
  )
}
