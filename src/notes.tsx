import { useEffect, useRef, useState } from 'react'
import { FileText, TextT, TextAa, FileCode, SquaresFour, Plus, CaretRight } from '@phosphor-icons/react'
import { noteFormats, type NoteFormat, uid, type Entry } from '../shared/model'
import {
  available,
  Actions,
  date,
  Empty,
  Form,
  Button,
  Input,
  Textarea,
  Search,
  useFilter,
  value,
  link,
  go,
} from './ui'
import { editable, message, save, type Data } from './data'
import { Canvas } from './canvas'
import { Markdown } from './note-markdown'
import { RichEditor } from './note-rich'
import './note-style.css'
const icons = { standard: FileText, plain: TextT, rich: TextAa, markdown: FileCode, board: SquaresFour }
const legacyTitle = 'ボード'
function notePath(project: string) {
  return '#/p/' + project + '/notes'
}
function legacyCards(d: Data, p: Entry) {
  return available(d).filter(
    (i) => i.project === p.id && i.kind === 'note' && !i.noteFormat && !i.noteBoard,
  )
}
export function noteFrame(d: Data, p: Entry, hash: string) {
  const [path, q] = hash.split('?')
  const selected = new URLSearchParams(q).get('select') || ''
  const target =
    path.split('/')[4] ||
    (selected
      ? d.map.get(selected)?.noteFormat
        ? selected
        : d.map.get(selected)?.noteBoard || 'legacy'
      : '')
  if (!target) return
  if (target === 'legacy') return { title: legacyTitle }
  const note = available(d).find(
    (i) => i.id === target && i.project === p.id && i.kind === 'note' && !!i.noteFormat,
  )
  return { title: note?.name || 'メモ' }
}
export function Notes({ d, p }: { d: Data; p: Entry }) {
  const [creating, setCreating] = useState(false)
  const [search, setSearch] = useFilter('notes:' + p.id)
  const memos = available(d).filter((i) => i.project === p.id && i.kind === 'note' && !!i.noteFormat)
  const legacy = legacyCards(d, p)
  const term = search.trim().normalize('NFKC').toLowerCase()
  const matching = (text: string) => text.normalize('NFKC').toLowerCase().includes(term)
  const rows = memos.filter((i) => matching(i.name + ' ' + noteFormats[i.noteFormat!]))
  const showLegacy =
    legacy.length > 0 && matching(legacyTitle + ' ' + legacy.map((i) => i.name).join(' '))
  return (
    <>
      <div className="bar note-listbar">
        <Search value={search} change={setSearch} label="メモを検索" />
        {editable() && (
          <Button onClick={() => setCreating(true)}>
            <Plus />
            新規作成
          </Button>
        )}
      </div>
      {rows.length > 0 || showLegacy ? (
        <div className="note-list">
          {showLegacy && (
            <div className="note-list-row">
              <a className="note-row-link" href={notePath(p.id) + '/legacy'}>
                <SquaresFour />
                <span className="note-row-name">{legacyTitle}</span>
                <small>ボード</small>
                <time>{date(Math.max(...legacy.map((i) => i.modified)))}</time>
                <CaretRight />
              </a>
            </div>
          )}
          {rows.map((i) => {
            const Mark = icons[i.noteFormat!]
            return (
              <div className="note-list-row" key={i.id}>
                <a href={link(i)} className="note-row-link">
                  <Mark />
                  <span className="note-row-name">{i.name}</span>
                  <small>{noteFormats[i.noteFormat!]}</small>
                  <time>{date(i.modified)}</time>
                  <CaretRight />
                </a>
                <Actions i={i} d={d} />
              </div>
            )
          })}
        </div>
      ) : (
        <Empty>{term ? '条件に合うメモはありません' : 'メモはありません'}</Empty>
      )}
      {creating && (
        <Form
          title="メモを作成"
          action="作成"
          close={() => setCreating(false)}
          submit={async (f) => {
            const format = value(f, 'format') as NoteFormat
            if (!Object.hasOwn(noteFormats, format)) throw new Error('形式を選択してください')
            const [saved] = await save({
              id: uid(),
              kind: 'note',
              project: p.id,
              name: value(f, 'name'),
              noteFormat: format,
              body: '',
            })
            setCreating(false)
            go(notePath(p.id).slice(1) + '/' + saved.id)
          }}
        >
          <label>
            メモ名
            <Input name="name" required maxLength={255} autoFocus />
          </label>
          <fieldset className="note-format-options">
            <legend>形式</legend>
            {Object.entries(noteFormats).map(([key, label]) => {
              const Mark = icons[key as NoteFormat]
              return (
                <label key={key}>
                  <input name="format" type="radio" value={key} defaultChecked={key === 'standard'} />
                  <Mark />
                  <span>{label}</span>
                </label>
              )
            })}
          </fieldset>
        </Form>
      )}
    </>
  )
}
export function NotePage({
  d,
  p,
  noteId,
  selected,
}: {
  d: Data
  p: Entry
  noteId: string
  selected: string
}) {
  if (noteId === 'legacy') return <Canvas d={d} p={p} selected={selected} />
  const note = available(d).find(
    (i) => i.id === noteId && i.kind === 'note' && i.project === p.id && !!i.noteFormat,
  )
  if (!note) return <Empty>メモが見つかりません。</Empty>
  if (note.noteFormat === 'board') return <Canvas d={d} p={p} selected={selected} boardId={note.id} />
  return <Document note={note} />
}
function Document({ note }: { note: Entry }) {
  const format = note.noteFormat!
  const [draft, setDraft] = useState(note.body || '')
  const [saved, setSaved] = useState(note.body || '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const state = useRef({
    entry: note,
    draft: note.body || '',
    saved: note.body || '',
    busy: false,
    mounted: true,
  })
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const dirty = draft !== saved
  async function flush() {
    const s = state.current
    if (!editable() || s.busy || s.saved === s.draft) return !s.busy
    if (s.draft.length > 12000) {
      if (s.mounted)
        setError(
          format === 'standard' || format === 'rich'
            ? '書式を含む本文が長すぎます。文章を分けてください。'
            : '本文が長すぎます。12,000文字以内にしてください。',
        )
      return false
    }
    s.busy = true
    const input = s.draft
    if (s.mounted) {
      setBusy(true)
      setError('')
    }
    try {
      const [result] = await save({ ...s.entry, body: input })
      s.entry = result
      s.saved = input
      if (s.mounted) setSaved(input)
      return true
    } catch (e) {
      if (s.mounted) setError(message(e))
      return false
    } finally {
      s.busy = false
      if (s.mounted) setBusy(false)
      if (s.mounted && s.draft !== input && timer.current === undefined) queue()
    }
  }
  function queue() {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      timer.current = undefined
      void flush()
    }, 700)
  }
  function change(input: string) {
    state.current.draft = input
    setDraft(input)
    queue()
  }
  useEffect(() => {
    const s = state.current
    if (!s.busy && s.draft === s.saved && note.version > s.entry.version) {
      s.entry = note
      s.draft = note.body || ''
      s.saved = s.draft
      setDraft(s.draft)
      setSaved(s.saved)
    }
  }, [note.version, note.body, busy])
  useEffect(() => {
    const s = state.current
    s.mounted = true
    const before = (e: BeforeUnloadEvent) => {
      if (s.saved !== s.draft || s.busy) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    const route = location.hash
    const leave = (e: Event) => {
      if (location.hash === route || (!s.busy && s.saved === s.draft)) return
      e.stopImmediatePropagation()
      const destination = location.hash
      history.replaceState(null, '', route)
      const next = async () => {
        while (s.busy) await new Promise((resolve) => setTimeout(resolve, 25))
        if ((await flush()) && s.saved === s.draft) go(destination.slice(1))
        else if (!s.busy && confirm('保存できていない変更を破棄しますか？')) {
          s.saved = s.draft
          go(destination.slice(1))
        }
      }
      void next()
    }
    window.addEventListener('beforeunload', before)
    window.addEventListener('hashchange', leave, true)
    window.addEventListener('projects:navigate', leave, true)
    return () => {
      window.removeEventListener('beforeunload', before)
      window.removeEventListener('hashchange', leave, true)
      window.removeEventListener('projects:navigate', leave, true)
      clearTimeout(timer.current)
      timer.current = undefined
      s.mounted = false
    }
  }, [])
  return (
    <section className="note-document" aria-label={note.name}>
      <div className="note-document-bar">
        <span>{noteFormats[format]}</span>
        {editable() && (
          <div className="tools">
            {(dirty || busy) && <small aria-live="polite">{busy ? '保存中' : '未保存'}</small>}
            <Button
              disabled={!dirty || busy}
              onClick={() => {
                clearTimeout(timer.current)
                timer.current = undefined
                void flush()
              }}
            >
              保存
            </Button>
          </div>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {format === 'standard' || format === 'rich' ? (
        <RichEditor
          standard={format === 'standard'}
          value={draft}
          revision={note.version}
          readOnly={!editable()}
          onChange={change}
        />
      ) : format === 'markdown' ? (
        <div className="note-markdown">
          {editable() && (
            <div className="note-source">
              <label htmlFor="markdown-source">Markdown</label>
              <Textarea
                id="markdown-source"
                value={draft}
                maxLength={12000}
                onChange={(e) => change(e.target.value)}
              />
            </div>
          )}
          <div className="note-preview" aria-label="プレビュー">
            {draft ? <Markdown source={draft} /> : <small>本文はありません</small>}
          </div>
        </div>
      ) : (
        <Textarea
          aria-label="本文"
          className="note-plain"
          readOnly={!editable()}
          value={draft}
          maxLength={12000}
          onChange={(e) => change(e.target.value)}
        />
      )}
    </section>
  )
}
