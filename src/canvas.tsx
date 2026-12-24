import { projectHref } from './shared-route'
import { useRef, useState, useEffect, type PointerEvent } from 'react'
import {
  ArrowCounterClockwise,
  ArrowClockwise,
  Minus,
  Plus,
  PencilSimple,
  Trash,
  ArrowUpRight,
  CornersOut,
} from '@phosphor-icons/react'
import { content, shapes, uid, type Item, type Entry, safeURL } from '../shared/model'
import { editable, save, problem, type Data, type Draft } from './data'
import { available, Button, Form, Icon, Input, link, Textarea, value, Remove } from './ui'
import { Picture, picture } from './files'

function NoteForm({
  i,
  d,
  close,
  commit,
}: {
  i: Draft
  d: Data
  close: () => void
  commit: (i: Draft) => Promise<void>
}) {
  const refs = available(d).filter(
    (x) =>
      x.project === i.project &&
      (i.shape === 'image'
        ? x.kind === 'file' && picture(x)
        : ['task', 'file', 'connection'].includes(x.kind)),
  )
  const reference = i.shape === 'reference' || i.shape === 'image'
  const linkNote = i.shape === 'link'
  const graphic = ['box', 'circle', 'arrow'].includes(i.shape!)
  return (
    <Form
      title={shapes[i.shape!] + (i.version ? 'を編集' : 'を追加')}
      action={i.version ? '保存' : '追加'}
      close={close}
      submit={async (f) => {
        const ref = reference ? d.map.get(value(f, 'ref')) : undefined
        if (reference && !ref) problem('このプロジェクトに参照先を追加してください。')
        const name = value(f, 'name') || ref?.name || shapes[i.shape!]
        if (linkNote && !safeURL(value(f, 'url'))) problem('https で始まる URL を入力してください。')
        const numbers = Object.fromEntries(['x', 'y', 'w', 'h'].map((k) => [k, Number(f.get(k))]))
        await commit({
          ...i,
          name,
          body: value(f, 'body'),
          ref: ref?.id,
          url: linkNote ? value(f, 'url') : undefined,
          ...numbers,
        })
      }}
    >
      {reference ? (
        <label>
          参照先
          <select name="ref" defaultValue={i.ref} required>
            {refs.length ? (
              refs.map((x) => (
                <option value={x.id} key={x.id}>
                  {x.name}
                </option>
              ))
            ) : (
              <option value="">該当する項目がありません</option>
            )}
          </select>
        </label>
      ) : (
        <>
          <label>
            {graphic ? 'ラベル' : 'タイトル'}
            <Input name="name" maxLength={255} required={!graphic} defaultValue={i.name} />
          </label>
          {linkNote && (
            <label>
              URL
              <Input type="url" required name="url" defaultValue={i.url} />
            </label>
          )}
          {!graphic && (
            <label>
              内容
              <Textarea name="body" maxLength={12000} defaultValue={i.body} />
            </label>
          )}
        </>
      )}
      <details>
        <summary>位置とサイズ</summary>
        <div className="fieldrow mt-3">
          {(['x', 'y', 'w', 'h'] as const).map((k, j) => (
            <label key={k}>
              {['横位置', '縦位置', '幅', '高さ'][j]}
              <Input
                name={k}
                type="number"
                required
                min={j < 2 ? -1000000 : 48}
                max={j < 2 ? 1000000 : 6000}
                defaultValue={i[k]}
              />
            </label>
          ))}
        </div>
      </details>
    </Form>
  )
}
type Action = { before: Item; after: Item }
type Point = { x: number; y: number }
export function Canvas({
  d,
  p,
  selected,
  boardId,
}: {
  d: Data
  p: Entry
  selected: string
  boardId?: string
}) {
  const items = available(d).filter(
    (i) => i.project === p.id && i.kind === 'note' && !i.noteFormat && i.board === boardId,
  )
  const [removeBoard, setRemoveBoard] = useState(false)
  const [pan, move] = useState<Point>({ x: 0, y: 0 }),
    [zoom, scale] = useState(1)
  const [shape, choose] = useState<NonNullable<Item['shape']>>('sticky')
  const [focus, select] = useState(selected),
    [editing, edit] = useState<Draft>()
  const [ghost, preview] = useState<Entry>()
  useEffect(() => {
    if (ghost && !drag.current && d.map.get(ghost.id)?.version !== ghost.version) preview(undefined)
  }, [ghost, d.map])
  const [undo, setUndo] = useState<Action[]>([]),
    [redo, setRedo] = useState<Action[]>([])
  const [busy, lock] = useState(false)
  const board = useRef<HTMLDivElement>(null)
  const drag = useRef<{
    id: number
    origin: Point
    start: Point
    item?: Entry
    resize: boolean
    next?: Entry
  } | null>(null)
  const current = items.find((i) => i.id === focus)
  function center(i?: Entry) {
    const box = board.current!
    if (!i) {
      move({ x: 0, y: 0 })
      scale(1)
      return
    }
    move({
      x: box.clientWidth / 2 - (i.x! + i.w! / 2) * zoom,
      y: box.clientHeight / 2 - (i.y! + i.h! / 2) * zoom,
    })
  }
  function magnify(next: number) {
    const rect = board.current!
    const x = rect.clientWidth / 2,
      y = rect.clientHeight / 2
    move({ x: x - ((x - pan.x) * next) / zoom, y: y - ((y - pan.y) * next) / zoom })
    scale(next)
  }
  async function change(i: Draft) {
    if (busy) return
    lock(true)
    try {
      const before = d.map.get(i.id)
      const [saved] = await save(i)
      const after = content(saved)
      setUndo((u) => [
        ...u.slice(-99),
        { before: before ? content(before) : { ...after, deleted: true }, after },
      ])
      setRedo([])
      select(i.deleted ? '' : i.id)
    } finally {
      lock(false)
    }
  }
  async function step(back: boolean) {
    const action = (back ? undo : redo).at(-1)
    if (!action || busy) return
    const old = d.map.get(action.after.id)
    if (!old || JSON.stringify(content(old)) !== JSON.stringify(back ? action.after : action.before))
      problem('別の変更があるため、操作を取り消せません。')
    lock(true)
    try {
      await save({ ...(back ? action.before : action.after), version: old.version })
      if (back) {
        setUndo(undo.slice(0, -1))
        setRedo([...redo, action])
      } else {
        setRedo(redo.slice(0, -1))
        setUndo([...undo, action])
      }
    } finally {
      lock(false)
    }
  }
  function begin(e: PointerEvent, item?: Entry, resize = false) {
    if (drag.current || e.button !== 0 || busy) return
    e.stopPropagation()
    select(item?.id || '')
    if (item && !editable()) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { id: e.pointerId, origin: { x: e.clientX, y: e.clientY }, start: pan, item, resize }
  }
  function update(e: PointerEvent) {
    const m = drag.current
    if (!m || m.id !== e.pointerId) return
    const x = e.clientX - m.origin.x,
      y = e.clientY - m.origin.y
    if (!m.item) {
      move({ x: m.start.x + x, y: m.start.y + y })
      return
    }
    const i = m.item,
      dx = Math.round(x / zoom),
      dy = Math.round(y / zoom)
    m.next = m.resize
      ? { ...i, w: Math.min(6000, Math.max(76, i.w! + dx)), h: Math.min(6000, Math.max(56, i.h! + dy)) }
      : { ...i, x: i.x! + dx, y: i.y! + dy }
    preview(m.next)
  }
  function finish(e: PointerEvent, cancel = false) {
    if (drag.current?.id !== e.pointerId) return
    const m = drag.current
    drag.current = null
    if (!cancel && m.next && JSON.stringify(m.next) !== JSON.stringify(m.item))
      void change(m.next).catch((error) => {
        preview(undefined)
        throw error
      })
    else preview(undefined)
  }
  function create() {
    const n = (items.length % 6) * 16
    const w = Math.min(232, board.current!.clientWidth - 40)
    edit({
      id: uid(),
      kind: 'note',
      name: '',
      project: p.id,
      board: boardId,
      x: Math.round((32 - pan.x) / zoom + n),
      y: Math.round((32 - pan.y) / zoom + n),
      w,
      h: shape === 'arrow' ? 68 : 164,
      shape,
    })
  }
  return (
    <>
      <div className="bar canvasbar">
        {editable() && (
          <>
            <div className="tools">
              <select
                aria-label="メモの種類"
                value={shape}
                onChange={(e) => choose(e.target.value as typeof shape)}
              >
                {Object.entries(shapes).map(([key, text]) => (
                  <option value={key} key={key}>
                    {text}
                  </option>
                ))}
              </select>
              <Button onClick={create}>
                <Plus />
                追加
              </Button>
            </div>
            <div className="tools gap-0">
              <Icon disabled={busy || !undo.length} label="元に戻す" onClick={() => step(true)}>
                <ArrowCounterClockwise />
              </Icon>
              <Icon disabled={busy || !redo.length} label="やり直す" onClick={() => step(false)}>
                <ArrowClockwise />
              </Icon>
            </div>
          </>
        )}
        {!!items.length && (
          <select
            aria-label="メモを選択"
            value={current?.id || ''}
            onChange={(e) => {
              select(e.target.value)
              center(d.map.get(e.target.value))
            }}
          >
            <option value="">メモを選択</option>
            {items.map((i) => (
              <option value={i.id} key={i.id}>
                {i.name}
              </option>
            ))}
          </select>
        )}
        {current && editable() && (
          <div className="tools gap-0">
            <Icon label="メモを編集" onClick={() => edit(current)}>
              <PencilSimple />
            </Icon>
            <Icon label="メモをゴミ箱に移す" onClick={() => change({ ...current, deleted: true })}>
              <Trash />
            </Icon>
          </div>
        )}
        {editable() && (boardId || items.length > 0) && (
          <Button variant="ghost" onClick={() => setRemoveBoard(true)}>
            <Trash />
            ボードを削除
          </Button>
        )}
        <div className="tools ml-auto gap-0">
          <Icon label="縮小" disabled={zoom <= 0.25} onClick={() => magnify(zoom - 0.25)}>
            <Minus />
          </Icon>
          <Button variant="ghost" onClick={() => center()}>
            {Math.round(zoom * 100)}%
          </Button>
          <Icon label="拡大" disabled={zoom >= 3} onClick={() => magnify(zoom + 0.25)}>
            <Plus />
          </Icon>
        </div>
      </div>
      {removeBoard && (
        <Remove
          items={boardId ? [d.map.get(boardId)!] : items}
          close={() => setRemoveBoard(false)}
          after={() => {
            location.hash = projectHref(p.id, '/notes')
          }}
        />
      )}
      <div
        className="board"
        tabIndex={0}
        aria-label="キャンバス"
        role="region"
        ref={board}
        onPointerDown={(e) => begin(e)}
        onPointerMove={update}
        onPointerUp={(e) => finish(e)}
        onPointerCancel={(e) => finish(e, true)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'z') {
            e.preventDefault()
            void step(!e.shiftKey)
            return
          }
          const delta: Record<string, number[]> = {
            ArrowLeft: [-20, 0],
            ArrowRight: [20, 0],
            ArrowUp: [0, -20],
            ArrowDown: [0, 20],
          }
          if (delta[e.key]) {
            e.preventDefault()
            const [x, y] = delta[e.key]
            move({ x: pan.x - x, y: pan.y - y })
          }
        }}
      >
        <div
          className="plane"
          style={{ transform: 'translate(' + pan.x + 'px,' + pan.y + 'px) scale(' + zoom + ')' }}
        >
          {items.map((original) => {
            const i = original.id === ghost?.id && original.version === ghost.version ? ghost : original
            const ref = i.ref ? d.map.get(i.ref) : undefined
            const url = ref && !ref.deleted ? link(ref) : i.url
            return (
              <div
                key={i.id}
                data-selected={focus === i.id}
                className={'node ' + i.shape}
                style={{ left: i.x, top: i.y, width: i.w, height: i.h }}
              >
                <button
                  className="nodebody"
                  aria-label={i.name}
                  onFocus={() => select(i.id)}
                  onClick={(e) => {
                    if (!e.detail) {
                      select(i.id)
                      center(i)
                    }
                  }}
                  onPointerDown={(e) => begin(e, i)}
                  onDoubleClick={() => editable() && edit(i)}
                >
                  {i.shape === 'image' && ref && !ref.deleted ? (
                    <Picture file={ref} />
                  ) : (
                    <>
                      {i.shape === 'arrow' && (
                        <svg viewBox="0 0 100 30" preserveAspectRatio="none">
                          <path
                            d="M1 15H96M84 3L96 15L84 27"
                            stroke="currentColor"
                            vectorEffect="non-scaling-stroke"
                            strokeWidth="2"
                            fill="none"
                          />
                        </svg>
                      )}
                      {i.name !== shapes[i.shape!] && (
                        <span>{ref?.deleted ? '参照先はゴミ箱にあります' : ref?.name || i.name}</span>
                      )}
                      {i.body && <small>{i.body}</small>}
                      {ref?.state && <small>{ref.state}</small>}
                    </>
                  )}
                </button>
                {url && (
                  <a
                    className="openref"
                    href={url}
                    aria-label="参照先を開く"
                    onPointerDown={(e) => e.stopPropagation()}
                    rel="noreferrer"
                    target={i.url ? '_blank' : undefined}
                  >
                    <ArrowUpRight />
                  </a>
                )}
                {editable() && focus === i.id && (
                  <button
                    className="resizeHandle"
                    aria-label="サイズを変更"
                    onClick={(e) => {
                      if (!e.detail) edit(i)
                    }}
                    onPointerDown={(e) => begin(e, i, true)}
                  >
                    <CornersOut />
                  </button>
                )}
              </div>
            )
          })}
        </div>
      </div>
      {editing && <NoteForm i={editing} d={d} close={() => edit(undefined)} commit={change} />}
    </>
  )
}
