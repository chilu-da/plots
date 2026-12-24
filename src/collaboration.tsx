import { useEffect, useRef, useState, type FormEvent, type PointerEvent } from 'react'
import {
  Users,
  LinkSimple,
  Paperclip,
  PencilSimple,
  Trash,
  DownloadSimple,
  ArrowBendUpLeft,
} from '@phosphor-icons/react'
import { Button, Empty, Form, Input, Textarea, value } from './ui'
import { ProjectAppearance, ProjectMark } from './project-appearance'
import { uid, kinds, type Entry, type Item } from '../shared/model'
import {
  noteLines,
  type Member,
  type ProjectLink,
  type ProjectMessage,
  type CommentInput,
} from '../shared/collaboration'
import { download, Problem } from './data'
import './collaboration.css'

type State = {
  project: Entry
  role: 'owner' | 'editor' | 'viewer'
  signedIn: boolean
  invite: boolean
  items: Entry[]
  members: Member[]
}
const endpoint = (access: string, path: string) => '/api/collab/' + access + '/' + path
async function request<T>(access: string, path: string, init: RequestInit = {}) {
  const r = await fetch(endpoint(access, path), {
    ...init,
    headers: { 'X-Projects': '1', ...init.headers },
    redirect: 'error',
    cache: 'no-store',
  })
  if (!r.ok) throw new Problem((await r.json().catch(() => ({}))).error || '共同作業に接続できません。')
  return (await r.json()) as T
}
const json = (method: string, data: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(data),
})
const errorText = (e: unknown) => (e instanceof Error ? e.message : '操作に失敗しました。')
const roleName = (r: string) => (r === 'owner' ? '所有者' : r === 'editor' ? '編集可能' : '閲覧のみ')
const imageMime = (mime?: string) => /^image\/(png|jpeg|gif|webp)$/.test(mime || '')
function useStateInfo(access: string) {
  const [state, set] = useState<State>(),
    [error, fail] = useState('')
  const load = async () => {
    try {
      set(await request<State>(access, 'state'))
      fail('')
    } catch (e) {
      fail(errorText(e))
      set(undefined)
    }
  }
  useEffect(() => {
    void load()
    const timer = setInterval(() => void load(), 15000)
    return () => clearInterval(timer)
  }, [access])
  return { state, error, load }
}
function login() {
  sessionStorage.setItem('plot-share-return', location.hash)
  location.hash = '#login'
}
export function Members({
  access,
  state,
  refresh,
}: {
  access: string
  state: State
  refresh: () => void
}) {
  const [links, set] = useState<ProjectLink[]>([]),
    [role, choose] = useState<Member['role']>('viewer'),
    [invite, setInvite] = useState(false),
    [url, setUrl] = useState(''),
    [error, fail] = useState(''),
    [busy, lock] = useState(false)
  async function load() {
    if (state.role === 'owner') set(await request<ProjectLink[]>(access, 'links'))
  }
  useEffect(() => {
    void load().catch((e) => fail(errorText(e)))
  }, [access, state.role])
  async function action(f: () => Promise<void>) {
    lock(true)
    fail('')
    try {
      await f()
      await load()
      refresh()
    } catch (e) {
      fail(errorText(e))
    } finally {
      lock(false)
    }
  }
  return (
    <section className="collab-pane">
      <div className="resource-heading">
        <h2>メンバー</h2>
      </div>
      {state.role === 'owner' && (
        <div className="collab-block">
          <h3>リンク共有・招待</h3>
          <label>
            リンクの権限
            <select value={role} onChange={(e) => choose(e.target.value as Member['role'])}>
              <option value="viewer">閲覧のみ</option>
              <option value="editor">編集可能</option>
            </select>
          </label>
          <label className="collab-inline">
            <input type="checkbox" checked={invite} onChange={(e) => setInvite(e.target.checked)} />
            メンバーとして参加するための招待リンク
          </label>
          <p className="collab-muted">
            リンクを知っている人はログインなしで閲覧できます。編集・参加にはログインが必要です。
          </p>
          <Button
            disabled={busy}
            onClick={() =>
              action(async () => {
                const result = await request<{ token: string }>(
                  access,
                  'links',
                  json('POST', { role, invite }),
                )
                setUrl(location.origin + '/#/share/' + result.token)
              })
            }
          >
            <LinkSimple />
            リンクを発行
          </Button>
          {url && (
            <div className="collab-inline">
              <Input readOnly value={url} aria-label="共有リンク" onFocus={(e) => e.target.select()} />
              <Button
                variant="outline"
                onClick={() =>
                  navigator.clipboard
                    .writeText(url)
                    .catch(() => fail('リンク欄を長押ししてコピーしてください。'))
                }
              >
                コピー
              </Button>
            </div>
          )}
          {links.map((l) => (
            <div className="collab-row" key={l.id}>
              <span>
                {l.invite ? '招待' : '共有'} · {roleName(l.role)}
                <small>{new Date(l.created).toLocaleString('ja-JP')}</small>
              </span>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  action(async () => {
                    await request(access, 'links/' + l.id, { method: 'DELETE' })
                    setUrl('')
                  })
                }
              >
                無効化
              </Button>
            </div>
          ))}
        </div>
      )}
      <div className="collab-block">
        <div className="collab-row">
          <span>プロジェクト所有者</span>
          <small>所有者</small>
        </div>
        {state.members.map((m) => (
          <div className="collab-row" key={m.id}>
            <span>{m.name}</span>
            {state.role === 'owner' ? (
              <>
                <select
                  aria-label={m.name + 'の権限'}
                  value={m.role}
                  disabled={busy}
                  onChange={(e) =>
                    action(async () => {
                      await request(access, 'members/' + m.id, json('PATCH', { role: e.target.value }))
                    })
                  }
                >
                  <option value="viewer">閲覧のみ</option>
                  <option value="editor">編集可能</option>
                </select>
                <Button
                  variant="ghost"
                  disabled={busy}
                  aria-label={m.name + 'を削除'}
                  onClick={() => {
                    if (confirm(m.name + 'のメンバー権限を削除しますか？'))
                      void action(async () => {
                        await request(access, 'members/' + m.id, { method: 'DELETE' })
                      })
                  }}
                >
                  <Trash />
                </Button>
              </>
            ) : (
              <small>{roleName(m.role)}</small>
            )}
          </div>
        ))}
        {!state.members.length && <small>追加されたメンバーはいません。</small>}
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
function AttachmentView({
  access,
  m,
  annotation,
  draw,
}: {
  access: string
  m: ProjectMessage
  annotation?: CommentInput['annotation']
  draw?: (a: CommentInput['annotation']) => void
}) {
  const [url, setUrl] = useState(''),
    [error, fail] = useState('')
  const start = useRef<{ x: number; y: number } | null>(null)
  const [temp, setTemp] = useState<CommentInput['annotation']>()
  const file = m.attachment!
  useEffect(() => {
    if (!imageMime(file.mime)) return
    let url = '',
      active = true
    fetch(endpoint(access, 'attachment/' + m.id), { cache: 'no-store' })
      .then(async (r) => {
        if (!r.ok) throw Error('画像を取得できません。')
        url = URL.createObjectURL(new Blob([await r.blob()], { type: file.mime }))
        if (active) setUrl(url)
        else URL.revokeObjectURL(url)
      })
      .catch((e) => {
        if (active) fail(errorText(e))
      })
    return () => {
      active = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [access, m.id])
  function point(e: PointerEvent<HTMLDivElement>) {
    const r = e.currentTarget.getBoundingClientRect()
    return {
      x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
      y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)),
    }
  }
  function rectangle(a: { x: number; y: number }, b: { x: number; y: number }) {
    return {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      w: Math.abs(a.x - b.x),
      h: Math.abs(a.y - b.y),
    }
  }
  const box = temp || annotation
  return (
    <div className="collab-attachment">
      {url && (
        <div
          className={'collab-image ' + (draw ? 'draw' : '')}
          onPointerDown={(e) => {
            if (!draw) return
            start.current = point(e)
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            if (start.current) setTemp(rectangle(start.current, point(e)))
          }}
          onPointerUp={(e) => {
            if (!start.current) return
            const rect = rectangle(start.current, point(e))
            start.current = null
            setTemp(undefined)
            if (rect.w > 0.005 && rect.h > 0.005) draw?.(rect)
          }}
          onPointerCancel={() => {
            start.current = null
            setTemp(undefined)
          }}
        >
          <img src={url} alt={file.name} draggable={false} />
          {box && (
            <span
              className="collab-annotation"
              style={{
                left: box.x * 100 + '%',
                top: box.y * 100 + '%',
                width: box.w * 100 + '%',
                height: box.h * 100 + '%',
              }}
            />
          )}
        </div>
      )}
      {draw && <small>画像内をドラッグして強調範囲を指定できます。</small>}
      <Button
        type="button"
        variant="ghost"
        onClick={async () => {
          try {
            const r = await fetch(endpoint(access, 'attachment/' + m.id))
            if (!r.ok) throw Error('添付を取得できません。')
            download(await r.blob(), file.name)
          } catch (e) {
            fail(errorText(e))
          }
        }}
      >
        <DownloadSimple />
        {file.name}
      </Button>
      {error && <small role="alert">{error}</small>}
    </div>
  )
}
export function Chat({ access, state }: { access: string; state: State }) {
  const [messages, set] = useState<ProjectMessage[]>([]),
    [body, write] = useState(''),
    [target, setTarget] = useState(''),
    [from, setFrom] = useState(''),
    [to, setTo] = useState(''),
    [mentions, setMentions] = useState<string[]>([]),
    [reply, setReply] = useState(''),
    [quote, setQuote] = useState(''),
    [annotation, annotate] = useState<CommentInput['annotation']>(),
    [file, attach] = useState<File>(),
    [error, fail] = useState(''),
    [busy, lock] = useState(false)
  const cursor = useRef(0),
    fileInput = useRef<HTMLInputElement>(null)
  const pull = async () => {
    try {
      let batch: ProjectMessage[]
      do {
        batch = await request<ProjectMessage[]>(access, 'messages?after=' + cursor.current)
        if (batch.length) {
          cursor.current = batch.at(-1)!.cursor
          set((old) => [...old, ...batch.filter((x) => !old.some((y) => x.id === y.id))])
        }
      } while (batch.length === 100)
    } catch (e) {
      fail(errorText(e))
    }
  }
  useEffect(() => {
    cursor.current = 0
    set([])
    void pull()
    const timer = setInterval(() => void pull(), 10000)
    return () => clearInterval(timer)
  }, [access])
  const people = [{ id: state.project.id, name: '所有者' }, ...state.members]
  const selected = state.items.find((i) => i.id === target)
  const quoted = messages.find((m) => m.id === quote)
  const writable = state.signedIn && state.role !== 'viewer'
  async function submit(e: FormEvent) {
    e.preventDefault()
    lock(true)
    fail('')
    try {
      const comment: CommentInput = {
        body,
        mentions,
        target: target || undefined,
        from: from ? Number(from) : undefined,
        to: to ? Number(to) : undefined,
        reply: reply || undefined,
        quoteImage: quote || undefined,
        annotation,
      }
      const form = new FormData()
      form.set('comment', JSON.stringify(comment))
      if (file) form.set('file', file)
      await request(access, 'messages', { method: 'POST', body: form })
      write('')
      setTarget('')
      setFrom('')
      setTo('')
      setMentions([])
      setReply('')
      setQuote('')
      annotate(undefined)
      attach(undefined)
      if (fileInput.current) fileInput.current.value = ''
      await pull()
    } catch (e) {
      fail(errorText(e))
    } finally {
      lock(false)
    }
  }
  return (
    <section className="collab-pane">
      <div className="resource-heading">
        <h2>チャット</h2>
      </div>
      <div className="collab-messages">
        {!messages.length && <Empty>メッセージはありません</Empty>}
        {messages.map((m) => {
          const referred = state.items.find((i) => i.id === m.target),
            q = messages.find((x) => x.id === m.quoteImage),
            r = messages.find((x) => x.id === m.reply)
          return (
            <article className="collab-message" key={m.id}>
              <div className="collab-row">
                <strong>{m.name}</strong>
                <small>{new Date(m.created).toLocaleString('ja-JP')}</small>
              </div>
              {r && (
                <blockquote>
                  {r.name}：{r.body}
                </blockquote>
              )}
              {m.target && (
                <small className="collab-target">
                  {referred?.name || '削除済み項目'}
                  {m.from ? ' · ' + m.from + '〜' + m.to + '行' : ''}
                  {referred && m.targetVersion !== referred.version ? '（旧版へのコメント）' : ''}
                </small>
              )}
              {!!m.mentions.length && (
                <div className="collab-mentions">
                  {m.mentions.map((id) => (
                    <span key={id}>@{people.find((p) => p.id === id)?.name || '退会済みメンバー'}</span>
                  ))}
                </div>
              )}
              <div className="collab-body">{m.body}</div>
              {m.attachment && <AttachmentView access={access} m={m} />}
              {q?.attachment && <AttachmentView access={access} m={q} annotation={m.annotation} />}
              {writable && (
                <div className="collab-inline">
                  <Button variant="ghost" size="sm" onClick={() => setReply(m.id)}>
                    <ArrowBendUpLeft />
                    返信
                  </Button>
                  {imageMime(m.attachment?.mime) && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setQuote(m.id)
                        annotate(undefined)
                      }}
                    >
                      <PencilSimple />
                      画像を引用・マークアップ
                    </Button>
                  )}
                </div>
              )}
            </article>
          )
        })}
      </div>
      {writable ? (
        <form className="collab-block" onSubmit={submit}>
          {reply && (
            <div className="collab-inline">
              <small>返信：{messages.find((m) => m.id === reply)?.body.slice(0, 60)}</small>
              <Button type="button" variant="ghost" onClick={() => setReply('')}>
                解除
              </Button>
            </div>
          )}
          {quoted?.attachment && (
            <>
              <AttachmentView access={access} m={quoted} annotation={annotation} draw={annotate} />
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setQuote('')
                  annotate(undefined)
                }}
              >
                引用を解除
              </Button>
            </>
          )}
          <label>
            コメント対象
            <select
              value={target}
              onChange={(e) => {
                setTarget(e.target.value)
                setFrom('')
                setTo('')
              }}
            >
              <option value="">プロジェクト全体</option>
              {state.items
                .filter((i) => i.id !== state.project.id)
                .map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
            </select>
          </label>
          {selected?.kind === 'note' && selected.noteFormat !== 'board' && (
            <>
              <div className="collab-line-preview">
                {noteLines(selected).map((line, i) => (
                  <div
                    key={i}
                    data-selected={!!from && i + 1 >= Number(from) && i + 1 <= Number(to || from)}
                    onClick={() => {
                      setFrom(String(i + 1))
                      setTo(String(i + 1))
                    }}
                  >
                    <span>{i + 1}</span>
                    {line || ' '}
                  </div>
                ))}
              </div>
              <div className="collab-inline">
                <label>
                  開始行
                  <Input
                    type="number"
                    min="1"
                    max={noteLines(selected).length}
                    value={from}
                    onChange={(e) => setFrom(e.target.value)}
                  />
                </label>
                <label>
                  終了行
                  <Input
                    type="number"
                    min={from || '1'}
                    max={noteLines(selected).length}
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                  />
                </label>
              </div>
            </>
          )}
          <label>
            メンション
            <select
              value=""
              onChange={(e) => {
                if (e.target.value && !mentions.includes(e.target.value))
                  setMentions([...mentions, e.target.value])
              }}
            >
              <option value="">@ メンバーを選択</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <div className="collab-mentions">
            {mentions.map((id) => (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                key={id}
                onClick={() => setMentions(mentions.filter((x) => x !== id))}
              >
                @{people.find((p) => p.id === id)?.name} ×
              </Button>
            ))}
          </div>
          <Textarea
            aria-label="メッセージ"
            value={body}
            onChange={(e) => write(e.target.value)}
            placeholder="メッセージを入力"
            maxLength={4000}
            rows={3}
          />
          <div className="collab-inline">
            <label className="collab-inline">
              <Paperclip />
              <input
                ref={fileInput}
                type="file"
                aria-label="添付ファイル"
                onChange={(e) => attach(e.target.files?.[0])}
              />
            </label>
            <Button disabled={busy || (!body.trim() && !file && !quote)} type="submit">
              送信
            </Button>
          </div>
          <small>添付は1件につき8 MBまで</small>
        </form>
      ) : (
        <p className="collab-muted">閲覧のみ。コメントの送信には編集権限とログインが必要です。</p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
export function ProjectCollaboration({ project, tab }: { project: string; tab: string }) {
  const access = 'project/' + project
  const { state, error, load } = useStateInfo(access)
  return state ? (
    tab === 'chat' ? (
      <Chat access={access} state={state} />
    ) : (
      <Members access={access} state={state} refresh={load} />
    )
  ) : (
    <Empty>{error || '読み込み中'}</Empty>
  )
}
export function JoinedProjects() {
  const [items, set] = useState<Member[]>([])
  useEffect(() => {
    fetch('/api/collab/joined', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : []))
      .then(set)
      .catch(() => {})
  }, [])
  if (!items.length) return null
  return (
    <section className="collab-pane">
      <h2>参加中のプロジェクト</h2>
      {items.map((i) => (
        <a className="collab-row" key={i.id} href={'/#/shared/' + i.id}>
          <span>{i.name}</span>
          <small>{roleName(i.role)}</small>
        </a>
      ))}
    </section>
  )
}
export function SharedProject({ access }: { access: string }) {
  const { state, error, load } = useStateInfo(access)
  const [tab, setTab] = useState('overview'),
    [selected, select] = useState(''),
    [editing, edit] = useState<Item & Partial<Pick<Entry, 'version' | 'modified'>>>(),
    [actionError, fail] = useState('')
  if (!state)
    return (
      <main className="shared-workspace">
        <Empty>
          {error || '読み込み中'} <a href="/">ホーム</a>
        </Empty>
      </main>
    )
  const writable = state.signedIn && state.role !== 'viewer'
  const current = state.items.find((i) => i.id === selected)
  async function saveItem(i: Item & Partial<Pick<Entry, 'version' | 'modified'>>) {
    const { version = 0, modified, ...data } = i
    await request(access, 'edit', json('POST', { base: version, op: uid(), data }))
    await load()
  }
  return (
    <main className="shared-workspace">
      <header className="collab-row">
        <h1>
          <ProjectMark item={state.project} /> {state.project.name}
        </h1>
        <div className="collab-inline">
          <small>{roleName(state.role)}</small>
          {!state.signedIn ? <Button onClick={login}>ログイン</Button> : <a href="/">ホーム</a>}
        </div>
      </header>
      {state.invite && state.role !== 'owner' && (
        <Button
          variant="outline"
          onClick={async () => {
            if (!state.signedIn) {
              login()
              return
            }
            try {
              const m = await request<{ id: string }>(access, 'join', json('POST', {}))
              location.hash = '/shared/' + m.id
              location.reload()
            } catch (e) {
              fail(errorText(e))
            }
          }}
        >
          <Users />
          メンバーに参加
        </Button>
      )}
      <nav className="topnav shared-tabs" aria-label="プロジェクト内">
        {Object.entries({
          overview: '概要',
          files: 'ファイル',
          tasks: 'タスク',
          notes: 'メモ',
          chat: 'チャット',
          members: 'メンバー',
        }).map(([k, v]) => (
          <button
            key={k}
            aria-current={tab === k ? 'page' : undefined}
            onClick={() => {
              setTab(k)
              select('')
            }}
          >
            {v}
          </button>
        ))}
      </nav>
      {tab === 'chat' ? (
        <Chat access={access} state={state} />
      ) : tab === 'members' ? (
        <Members access={access} state={state} refresh={load} />
      ) : tab === 'overview' ? (
        <section className="collab-pane">
          <h2>概要</h2>
          <p className="collab-body">{state.project.body || '概要はありません'}</p>
          {writable && <Button onClick={() => edit(state.project)}>編集</Button>}
        </section>
      ) : (
        <section className="collab-pane">
          <h2>{tab === 'files' ? 'ファイル' : tab === 'tasks' ? 'タスク' : 'メモ'}</h2>
          {writable && (
            <div className="collab-inline">
              {tab === 'files' ? (
                <Button
                  onClick={() =>
                    edit({
                      id: uid(),
                      kind: 'folder',
                      name: '',
                      project: state.project.id,
                      parent: current?.kind === 'folder' ? current.id : undefined,
                    })
                  }
                >
                  フォルダ作成
                </Button>
              ) : (
                <Button
                  onClick={() =>
                    edit({
                      id: uid(),
                      kind: tab === 'tasks' ? 'task' : 'note',
                      name: '',
                      project: state.project.id,
                      ...(tab === 'notes'
                        ? { noteFormat: 'plain' as const, noteContent: '' }
                        : { state: '未着手' as const }),
                    })
                  }
                >
                  新規作成
                </Button>
              )}
            </div>
          )}
          {state.items
            .filter((i) =>
              tab === 'files'
                ? ['file', 'folder'].includes(i.kind)
                : tab === 'tasks'
                  ? i.kind === 'task'
                  : i.kind === 'note' && !!i.noteFormat,
            )
            .map((i) => (
              <div className="collab-row" key={i.id}>
                <button className="collab-inline text-left" onClick={() => select(i.id)}>
                  <ProjectMark item={i} />
                  {i.name}
                </button>
                {writable && (
                  <Button variant="ghost" aria-label={i.name + 'を編集'} onClick={() => edit(i)}>
                    <PencilSimple />
                  </Button>
                )}
              </div>
            ))}
          {current && (
            <div className="collab-block">
              <h3>{current.name}</h3>
              {current.kind === 'file' ? (
                <Button
                  onClick={async () => {
                    try {
                      const r = await fetch(endpoint(access, 'file/' + current.id))
                      if (!r.ok) throw Error('ファイルを取得できません。')
                      download(await r.blob(), current.name)
                    } catch (e) {
                      fail(errorText(e))
                    }
                  }}
                >
                  <DownloadSimple />
                  ダウンロード
                </Button>
              ) : current.kind === 'note' && current.noteFormat === 'board' ? (
                <div className="collab-board">
                  {state.items
                    .filter((i) => i.board === current.id)
                    .map((i) => (
                      <div key={i.id} style={{ left: i.x, top: i.y, width: i.w, height: i.h }}>
                        {i.name}
                        <p>{i.body}</p>
                      </div>
                    ))}
                </div>
              ) : (
                <pre className="collab-body">
                  {current.kind === 'note' ? noteLines(current).join('\n') : current.body || ''}
                </pre>
              )}
              {writable && (
                <Button
                  variant="outline"
                  onClick={async () => {
                    if (!confirm('ゴミ箱に移動しますか？')) return
                    try {
                      await saveItem({ ...current, deleted: true })
                      select('')
                    } catch (e) {
                      fail(errorText(e))
                    }
                  }}
                >
                  ゴミ箱に移す
                </Button>
              )}
            </div>
          )}
        </section>
      )}
      {editing && (
        <Form
          title={kinds[editing.kind] + 'を編集'}
          action="保存"
          close={() => edit(undefined)}
          submit={async (f) => {
            const item = {
              ...editing,
              name: value(f, 'name'),
              projectIcon: value(f, 'projectIcon') || undefined,
              projectColor: value(f, 'projectColor') || undefined,
            }
            if (f.has('body')) item.body = value(f, 'body')
            if (f.has('noteContent')) item.noteContent = String(f.get('noteContent'))
            if (f.has('state')) item.state = value(f, 'state') as Item['state']
            if (f.has('parent')) item.parent = value(f, 'parent') || undefined
            await saveItem(item)
          }}
        >
          <label>
            名前
            <Input name="name" defaultValue={editing.name} required maxLength={255} />
          </label>
          <ProjectAppearance item={editing} />
          {['file', 'folder'].includes(editing.kind) && (
            <label>
              フォルダ
              <select name="parent" defaultValue={editing.parent || ''}>
                <option value="">ルート</option>
                {state.items
                  .filter((i) => i.kind === 'folder' && i.id !== editing.id)
                  .map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {['project', 'task'].includes(editing.kind) && (
            <label>
              内容
              <Textarea name="body" defaultValue={editing.body} />
            </label>
          )}
          {editing.kind === 'task' && (
            <label>
              状態
              <select name="state" defaultValue={editing.state}>
                {['未着手', '進行中', '保留', '完了'].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
          )}
          {editing.kind === 'note' && editing.noteFormat !== 'board' && (
            <label>
              メモ
              {editing.noteFormat !== 'plain' && editing.noteFormat !== 'markdown'
                ? '（HTMLソース）'
                : ''}
              <Textarea name="noteContent" defaultValue={editing.noteContent} rows={8} />
            </label>
          )}
        </Form>
      )}
      {actionError && <p role="alert">{actionError}</p>}
    </main>
  )
}
