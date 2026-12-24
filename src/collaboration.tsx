import { useEffect, useId, useRef, useState, type FormEvent, type PointerEvent } from 'react'
import { flushSync } from 'react-dom'
import {
  Users,
  LinkSimple,
  Paperclip,
  PencilSimple,
  Trash,
  DownloadSimple,
  ArrowBendUpLeft,
  Image as ImageIcon,
  ListNumbers,
  X,
  Copy,
  Check,
  GearSix,
  PaperPlaneTilt,
} from '@phosphor-icons/react'
import { Button, Empty, Form, Icon, Input, Textarea, size, value } from './ui'
import {
  mentionQuery,
  rebaseReferences,
  insertReference,
  normalizeMention,
  type ChatReference,
  type DraftReference,
  type MentionQuery,
} from './chat-mentions'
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
import { ProfileAvatar } from './profile-avatar'

type State = {
  project: Entry
  role: 'owner' | 'editor' | 'viewer'
  signedIn: boolean
  invite: boolean
  items: Entry[]
  members: Member[]
  ownerIconVersion?: string
}
const endpoint = (access: string, path: string) => '/api/collab/' + access + '/' + path
const avatar = (access: string, version?: string) =>
  version ? endpoint(access, 'icon/' + version) : undefined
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
  const issuing = useRef(false)
  const [links, set] = useState<ProjectLink[]>([]),
    [role, choose] = useState<Member['role']>('viewer'),
    [invite, setInvite] = useState(false),
    [url, setUrl] = useState(''),
    [manage, setManage] = useState(false),
    [copied, setCopied] = useState(false),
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
  useEffect(() => {
    if (copied) {
      const timer = setTimeout(() => setCopied(false), 3000)
      return () => clearTimeout(timer)
    }
  }, [copied])
  async function issueLink() {
    if (busy || issuing.current) return
    issuing.current = true
    setCopied(false)
    setUrl('')
    // Create one link; start the clipboard write inside the click gesture for Safari.
    const created = request<{ token: string }>(access, 'links', json('POST', { role, invite })).then(
      (result) => location.origin + '/#/share/' + result.token,
    )
    let automatic: Promise<boolean> | undefined
    if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
      try {
        automatic = navigator.clipboard
          .write([
            new ClipboardItem({
              'text/plain': created.then((link) => new Blob([link], { type: 'text/plain' })),
            }),
          ])
          .then(
            () => true,
            () => false,
          )
      } catch {
        /* Fall back to writeText after issuance. */
      }
    }
    await action(async () => {
      const link = await created
      let copiedOK = await automatic
      if (!copiedOK) {
        try {
          await navigator.clipboard.writeText(link)
          copiedOK = true
        } catch {
          copiedOK = false
        }
      }
      setCopied(!!copiedOK)
      if (!copiedOK) setUrl(link)
    })
    issuing.current = false
  }
  return (
    <section className="collab-pane">
      {state.role === 'owner' && (
        <div className="collab-members-block">
          <div className="collab-share-heading">
            <h2>共有リンク</h2>
            {!!links.length && (
              <Icon label="共有リンクを管理" aria-expanded={manage} onClick={() => setManage(!manage)}>
                <GearSix />
              </Icon>
            )}
          </div>
          <div className="collab-share-controls">
            <label className="collab-share-role">
              リンクを知っている人
              <select
                aria-label="リンクを知っている人の権限"
                value={role}
                onChange={(e) => choose(e.target.value as Member['role'])}
              >
                <option value="viewer">閲覧のみ（ログイン不要）</option>
                <option value="editor">編集可能（編集はログイン必須）</option>
              </select>
            </label>
            <label className="collab-inline">
              <input type="checkbox" checked={invite} onChange={(e) => setInvite(e.target.checked)} />
              メンバー招待（参加はログイン必須）
            </label>
          </div>
          <div className="collab-inline">
            <Button disabled={busy || copied} onClick={issueLink}>
              {copied ? <Check /> : <LinkSimple />}
              {copied ? 'コピー済み' : 'リンクを発行'}
            </Button>
          </div>
          {url && (
            <div className="collab-inline">
              <Input readOnly value={url} aria-label="共有リンク" onFocus={(e) => e.target.select()} />
              <Icon
                label={copied ? 'コピー済み' : 'リンクをコピー'}
                onClick={() =>
                  navigator.clipboard
                    .writeText(url)
                    .then(() => {
                      setCopied(true)
                    })
                    .catch(() => fail('リンクをコピーできませんでした。'))
                }
              >
                {copied ? <Check /> : <Copy />}
              </Icon>
            </div>
          )}
          {manage &&
            links.map((l) => (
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
                      setCopied(false)
                    })
                  }
                >
                  無効化
                </Button>
              </div>
            ))}
        </div>
      )}
      <div className="collab-members-block">
        {state.role === 'owner' && <h2>メンバー</h2>}
        <div className="collab-row">
          <span className="collab-person">
            <ProfileAvatar src={avatar(access, state.ownerIconVersion)} />
            プロジェクト所有者
          </span>
        </div>
        {state.members.map((m) => (
          <div className="collab-row" key={m.id}>
            <span className="collab-person">
              <ProfileAvatar src={avatar(access, m.iconVersion)} />
              {m.name}
            </span>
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
          tabIndex={draw ? 0 : undefined}
          role={draw ? 'group' : undefined}
          aria-label={
            draw ? '画像のマークアップ。矢印で移動、Shiftと矢印でサイズ変更、Deleteで解除' : undefined
          }
          onKeyDown={(e) => {
            if (!draw) return
            if (e.key === 'Delete' || e.key === 'Backspace') {
              e.preventDefault()
              draw(undefined)
              return
            }
            if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return
            e.preventDefault()
            const rect = annotation || { x: 0.25, y: 0.25, w: 0.5, h: 0.5 }
            const dx = e.key === 'ArrowRight' ? 0.02 : e.key === 'ArrowLeft' ? -0.02 : 0
            const dy = e.key === 'ArrowDown' ? 0.02 : e.key === 'ArrowUp' ? -0.02 : 0
            const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))
            draw(
              e.shiftKey
                ? {
                    ...rect,
                    w: clamp(rect.w + dx, 0.02, 1 - rect.x),
                    h: clamp(rect.h + dy, 0.02, 1 - rect.y),
                  }
                : {
                    ...rect,
                    x: clamp(rect.x + dx, 0, 1 - rect.w),
                    y: clamp(rect.y + dy, 0, 1 - rect.h),
                  },
            )
          }}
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
    [refs, setRefs] = useState<DraftReference[]>([]),
    [query, setQuery] = useState<MentionQuery>(),
    [choice, setChoice] = useState(0),
    [linePicker, showLines] = useState(false),
    [from, setFrom] = useState(''),
    [to, setTo] = useState(''),
    [reply, setReply] = useState(''),
    [annotation, annotate] = useState<CommentInput['annotation']>(),
    [file, attach] = useState<File>(),
    [error, fail] = useState(''),
    [busy, lock] = useState(false),
    [loaded, setLoaded] = useState(false)
  const cursor = useRef(0),
    fileInput = useRef<HTMLInputElement>(null),
    editor = useRef<HTMLTextAreaElement>(null),
    composing = useRef(false),
    sending = useRef(false),
    candidatesId = useId()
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
      setLoaded(true)
    } catch (e) {
      fail(errorText(e))
    }
  }
  useEffect(() => {
    cursor.current = 0
    set([])
    setLoaded(false)
    void pull()
    const timer = setInterval(() => void pull(), 10000)
    return () => clearInterval(timer)
  }, [access])
  const people = [
    { id: state.project.id, name: '所有者', iconVersion: state.ownerIconVersion },
    ...state.members,
  ]
  const target = refs.find((r) => r.kind === 'item')
  const quote = refs.find((r) => r.kind === 'image')
  const selected = state.items.find((i) => i.id === target?.id)
  const quoted = messages.find((m) => m.id === quote?.id)
  const lines =
    selected?.kind === 'note' && selected.noteFormat !== 'board' ? noteLines(selected) : undefined
  const writable = state.signedIn && state.role !== 'viewer'
  const allCandidates: ChatReference[] = [
    ...people.map((p): ChatReference => ({
      kind: 'person',
      id: p.id,
      name: p.name,
      detail: 'メンバー',
    })),
    ...state.items
      .filter((i) => i.id !== state.project.id && (!target || target.id === i.id))
      .map((i): ChatReference => ({ kind: 'item', id: i.id, name: i.name, detail: kinds[i.kind] })),
    ...messages
      .filter((m) => imageMime(m.attachment?.mime) && (!quote || quote.id === m.id))
      .map((m): ChatReference => ({
        kind: 'image',
        id: m.id,
        name: m.attachment!.name,
        detail: m.name,
      })),
  ]
  const needle = normalizeMention(query?.text || '')
  const candidates = query
    ? allCandidates
        .filter((c) => normalizeMention(c.name + ' ' + c.detail).includes(needle))
        .slice(0, 30)
    : []
  const active = Math.min(choice, candidates.length - 1)
  function updateQuery(next: string, at: number, nextRefs = refs) {
    if (composing.current) return
    setQuery(mentionQuery(next, at, nextRefs))
    setChoice(0)
  }
  function change(next: string, caret: number) {
    const nextRefs = rebaseReferences(body, next, refs)
    write(next)
    setRefs(nextRefs)
    if (quote && !nextRefs.some((r) => r.kind === 'image' && r.id === quote.id)) annotate(undefined)
    if (target && !nextRefs.some((r) => r.kind === 'item' && r.id === target.id)) showLines(false)
    updateQuery(next, caret, nextRefs)
  }
  function selectReference(entry: ChatReference, range = query) {
    if (
      entry.kind === 'person' &&
      !refs.some((r) => r.kind === 'person' && r.id === entry.id) &&
      new Set(refs.filter((r) => r.kind === 'person').map((r) => r.id)).size >= 30
    ) {
      fail('メンションは30人までです。')
      return
    }
    if (!range) {
      const at = editor.current?.selectionStart ?? body.length
      range = { start: at, end: editor.current?.selectionEnd ?? at, text: '' }
    }
    const result = insertReference(body, refs, range, entry)
    if (result.body.length > 4000) {
      fail('メッセージは4000文字までです。')
      return
    }
    // Commit the inserted reference before moving the caret. A delayed frame
    // can otherwise override a user's next text selection or rapid edit.
    flushSync(() => {
      write(result.body)
      setRefs(result.refs)
      setQuery(undefined)
      setChoice(0)
    })
    editor.current?.focus()
    editor.current?.setSelectionRange(result.caret, result.caret)
  }
  function quoteImage(m: ProjectMessage) {
    if (quote && quote.id !== m.id) {
      fail('引用する画像は1件までです。')
      return
    }
    if (!quote) selectReference({ kind: 'image', id: m.id, name: m.attachment!.name, detail: m.name })
    annotate(undefined)
  }
  function clearQuote() {
    if (!quote) return
    change(body.slice(0, quote.start) + body.slice(quote.end), quote.start)
    setQuery(undefined)
  }
  function chooseLines() {
    setFrom(String(target?.from ?? ''))
    setTo(String(target?.to ?? ''))
    setQuery(undefined)
    showLines(!linePicker)
  }
  function saveLines() {
    if (!target || !lines) return
    const first = Number(from),
      last = Number(to || from)
    if (
      from &&
      (!Number.isInteger(first) ||
        !Number.isInteger(last) ||
        first < 1 ||
        last < first ||
        last > lines.length)
    ) {
      fail('1〜' + lines.length + '行の範囲を指定してください。')
      return
    }
    setRefs((old) =>
      old.map((r) =>
        r === target ? { ...r, from: from ? first : undefined, to: from ? last : undefined } : r,
      ),
    )
    showLines(false)
    fail('')
    editor.current?.focus()
  }
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (composing.current || sending.current || (!body.trim() && !file && !quote)) return
    sending.current = true
    lock(true)
    fail('')
    try {
      const comment: CommentInput = {
        body,
        mentions: [...new Set(refs.filter((r) => r.kind === 'person').map((r) => r.id))],
        target: target?.id,
        from: target?.from,
        to: target?.to,
        reply: reply || undefined,
        quoteImage: quote?.id,
        annotation,
      }
      const form = new FormData()
      form.set('comment', JSON.stringify(comment))
      if (file) form.set('file', file)
      await request(access, 'messages', { method: 'POST', body: form })
      write('')
      setRefs([])
      setQuery(undefined)
      showLines(false)
      setReply('')
      annotate(undefined)
      attach(undefined)
      if (fileInput.current) fileInput.current.value = ''
      await pull()
    } catch (e) {
      fail(errorText(e))
    } finally {
      sending.current = false
      lock(false)
    }
  }
  return (
    <section className="collab-pane collab-chat">
      <div className="collab-messages">
        {!loaded && !error && <small role="status">読み込み中</small>}
        {loaded && !messages.length && !writable && <Empty>メッセージはありません</Empty>}
        {messages.map((m) => {
          const referred = state.items.find((i) => i.id === m.target),
            q = messages.find((x) => x.id === m.quoteImage),
            r = messages.find((x) => x.id === m.reply)
          const mentionNames = m.mentions.map(
            (id) => people.find((p) => p.id === id)?.name || '退会済みメンバー',
          )
          const missingNames = mentionNames.filter((name) => !m.body.includes('@' + name))
          const oldVersion = referred && m.targetVersion !== referred.version
          const showTarget =
            m.target && (!referred || !m.body.includes('@' + referred.name) || m.from || oldVersion)
          return (
            <article className="collab-message" key={m.id}>
              <div className="collab-message-header">
                <ProfileAvatar src={avatar(access, m.iconVersion)} />
                <strong>{m.name}</strong>
                <small>{new Date(m.created).toLocaleString('ja-JP')}</small>
                {writable && (
                  <div className="collab-message-actions">
                    <Icon
                      label="返信"
                      onClick={() => {
                        setReply(m.id)
                        editor.current?.focus()
                      }}
                    >
                      <ArrowBendUpLeft />
                    </Icon>
                    {imageMime(m.attachment?.mime) && (
                      <Icon label="画像を引用・マークアップ" onClick={() => quoteImage(m)}>
                        <PencilSimple />
                      </Icon>
                    )}
                  </div>
                )}
              </div>
              {r && (
                <blockquote>
                  {r.name}：{r.body}
                </blockquote>
              )}
              {showTarget && (
                <small className="collab-target">
                  {referred?.name || '削除済み項目'}
                  {m.from ? ' · ' + m.from + '〜' + m.to + '行' : ''}
                  {oldVersion ? '（旧版へのコメント）' : ''}
                </small>
              )}
              {!!missingNames.length && (
                <div className="collab-mentions">
                  {missingNames.map((name, i) => (
                    <span key={i}>@{name}</span>
                  ))}
                </div>
              )}
              <div className="collab-body">{m.body}</div>
              {m.attachment && <AttachmentView access={access} m={m} />}
              {q?.attachment && <AttachmentView access={access} m={q} annotation={m.annotation} />}
            </article>
          )
        })}
      </div>
      {writable ? (
        <form className="collab-composer" onSubmit={submit}>
          {reply && (
            <div className="collab-draft-item">
              <ArrowBendUpLeft />
              <span>{messages.find((m) => m.id === reply)?.body.slice(0, 120)}</span>
              <Icon label="返信を解除" onClick={() => setReply('')}>
                <X />
              </Icon>
            </div>
          )}
          {quoted?.attachment && (
            <div className="collab-draft-quote">
              <AttachmentView access={access} m={quoted} annotation={annotation} draw={annotate} />
              <Icon label="引用を解除" onClick={clearQuote}>
                <X />
              </Icon>
            </div>
          )}
          {file && (
            <div className="collab-draft-item">
              <Paperclip />
              <span>{file.name}</span>
              <small>{size(file.size)}</small>
              <Icon
                label="添付を解除"
                onClick={() => {
                  attach(undefined)
                  if (fileInput.current) fileInput.current.value = ''
                }}
              >
                <X />
              </Icon>
            </div>
          )}
          <div className="collab-composer-field">
            {query && (
              <div
                className="collab-suggestions"
                id={candidatesId}
                role="listbox"
                aria-label="メンション候補"
              >
                {candidates.length ? (
                  candidates.map((c, i) => {
                    const item = c.kind === 'item' && state.items.find((x) => x.id === c.id)
                    return (
                      <button
                        key={c.kind + c.id}
                        id={candidatesId + '-' + i}
                        type="button"
                        role="option"
                        aria-selected={active === i}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => selectReference(c)}
                      >
                        {item ? (
                          <ProjectMark item={item} />
                        ) : c.kind === 'image' ? (
                          <ImageIcon />
                        ) : (
                          <ProfileAvatar
                            src={avatar(access, people.find((p) => p.id === c.id)?.iconVersion)}
                            size={24}
                          />
                        )}
                        <span>{c.name}</span>
                        <small>{c.detail}</small>
                      </button>
                    )
                  })
                ) : (
                  <small className="collab-no-results">該当なし</small>
                )}
              </div>
            )}
            <Textarea
              ref={editor}
              aria-label="メッセージ"
              aria-autocomplete="list"
              aria-controls={query ? candidatesId : undefined}
              aria-activedescendant={query && active >= 0 ? candidatesId + '-' + active : undefined}
              value={body}
              onChange={(e) => change(e.target.value, e.target.selectionStart)}
              onClick={(e) => updateQuery(e.currentTarget.value, e.currentTarget.selectionStart)}
              onKeyUp={(e) => {
                if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key))
                  updateQuery(e.currentTarget.value, e.currentTarget.selectionStart)
              }}
              onCompositionStart={() => {
                composing.current = true
                setQuery(undefined)
              }}
              onCompositionEnd={(e) => {
                composing.current = false
                updateQuery(e.currentTarget.value, e.currentTarget.selectionStart)
              }}
              onKeyDown={(e) => {
                if (composing.current || e.nativeEvent.isComposing) return
                if (query && e.key === 'Escape') {
                  e.preventDefault()
                  setQuery(undefined)
                  return
                }
                if (
                  query &&
                  candidates.length &&
                  ['ArrowDown', 'ArrowUp', 'Enter', 'Tab'].includes(e.key)
                ) {
                  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    e.preventDefault()
                    setChoice(
                      (active + (e.key === 'ArrowDown' ? 1 : candidates.length - 1)) % candidates.length,
                    )
                    requestAnimationFrame(() =>
                      document
                        .getElementById(
                          candidatesId +
                            '-' +
                            ((active + (e.key === 'ArrowDown' ? 1 : candidates.length - 1)) %
                              candidates.length),
                        )
                        ?.scrollIntoView({ block: 'nearest' }),
                    )
                  } else {
                    e.preventDefault()
                    selectReference(candidates[active])
                  }
                }
              }}
              placeholder="メッセージ"
              maxLength={4000}
              rows={2}
              disabled={busy}
            />
            <div className="collab-composer-tools">
              <input
                ref={fileInput}
                hidden
                type="file"
                aria-label="添付ファイル"
                onChange={(e) => {
                  const chosen = e.currentTarget.files?.[0]
                  if (chosen && chosen.size > 8 * 1024 * 1024) {
                    fail('添付は8 MBまでです。')
                    e.currentTarget.value = ''
                    return
                  }
                  if (chosen) {
                    attach(chosen)
                    fail('')
                  }
                }}
              />
              <Icon
                label="ファイルを添付（8 MBまで）"
                disabled={busy}
                onClick={() => {
                  setQuery(undefined)
                  fileInput.current?.click()
                }}
              >
                <Paperclip />
              </Icon>
              {lines && (
                <Icon
                  label="行範囲を指定"
                  aria-expanded={linePicker}
                  disabled={busy}
                  onClick={chooseLines}
                >
                  <ListNumbers />
                </Icon>
              )}
              {target?.from && (
                <small>
                  {target.from}〜{target.to}行
                </small>
              )}
              <span className="collab-spacer" />
              <Button
                size="icon"
                aria-label="送信"
                title="送信"
                disabled={busy || (!body.trim() && !file && !quote)}
                type="submit"
              >
                <PaperPlaneTilt />
              </Button>
            </div>
            {linePicker && lines && (
              <div className="collab-suggestions collab-line-picker">
                <div className="collab-range">
                  <label>
                    開始行
                    <Input
                      type="number"
                      min={1}
                      max={lines.length}
                      value={from}
                      onChange={(e) => setFrom(e.target.value)}
                    />
                  </label>
                  <label>
                    終了行
                    <Input
                      type="number"
                      min={1}
                      max={lines.length}
                      value={to}
                      onChange={(e) => setTo(e.target.value)}
                    />
                  </label>
                  <Icon label="閉じる" onClick={() => showLines(false)}>
                    <X />
                  </Icon>
                </div>
                <div className="collab-line-preview">
                  {lines.map((line, i) => (
                    <button
                      type="button"
                      key={i}
                      data-selected={!!from && i + 1 >= Number(from) && i + 1 <= Number(to || from)}
                      onClick={() => {
                        if (from && !to && i + 1 >= Number(from)) setTo(String(i + 1))
                        else {
                          setFrom(String(i + 1))
                          setTo('')
                        }
                      }}
                    >
                      <span>{i + 1}</span>
                      {line || ' '}
                    </button>
                  ))}
                </div>
                <div className="collab-range-actions">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setFrom('')
                      setTo('')
                      setRefs((old) =>
                        old.map((r) => (r === target ? { ...r, from: undefined, to: undefined } : r)),
                      )
                      showLines(false)
                    }}
                  >
                    解除
                  </Button>
                  <Button type="button" onClick={saveLines}>
                    適用
                  </Button>
                </div>
              </div>
            )}
          </div>
          {error && <p role="alert">{error}</p>}
        </form>
      ) : null}
      {!writable && error && <p role="alert">{error}</p>}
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
