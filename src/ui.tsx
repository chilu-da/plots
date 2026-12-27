import { projectHref, sharedRoute } from './shared-route'
import { useEffect, useState, useRef, type ReactNode, type ComponentProps } from 'react'
import {
  CaretLeft,
  MagnifyingGlass,
  Star,
  Trash,
  PencilSimple,
  FolderSimple,
  ArrowCounterClockwise,
  Plus,
  X,
} from '@phosphor-icons/react'
import { Button } from './components/ui/button'
import { ProjectAppearance } from './project-appearance'
import { AssigneeInput } from './assignee'
import type { DraftReference } from './chat-mentions'
import { Dialog, DialogContent, DialogTitle } from './components/ui/dialog'
import { Input } from './components/ui/input'
import { Textarea } from './components/ui/textarea'
import {
  kinds,
  uid,
  visible,
  folderScopeOf,
  folderScopeFor,
  type Entry,
  type Item,
} from '../shared/model'
import { folderLocation, folderMoveTargets, folderSuffix } from './folder-tree'
import { editable, isOwner, isShared, message, save, type Draft, type Data } from './data'
export { Button, Input, Textarea }
export const go = (path: string) => {
  history.pushState(
    null,
    '',
    sharedRoute() && path.startsWith('/search') ? sharedRoute()![0] + path : '#' + path,
  )
  window.dispatchEvent(new Event('projects:navigate'))
}
export const link = (i: Item) => {
  if (i.kind === 'project') return projectHref(i.id)
  const base = i.project ? projectHref(i.project, '/') : '#/'
  if (i.kind === 'folder') return base.slice(0, -1) + folderSuffix(folderScopeOf(i) || 'file', i.id)
  if (i.kind === 'note')
    return base + 'notes/' + (i.noteFormat ? i.id : (i.board || 'legacy') + '?select=' + i.id)
  if (i.kind === 'file') return base + 'files/' + (i.parent || '') + '?select=' + i.id
  if (i.kind === 'task') return base + 'tasks' + (i.parent ? '/' + i.parent : '') + '?select=' + i.id
  return base + 'connections?select=' + i.id
}
export const date = (n: number) =>
  new Date(n).toLocaleString('ja-JP', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
export const size = (n: number) =>
  n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB'
export const matches = (i: Item, q: string) =>
  [i.name, i.body, i.noteContent, i.assignee, i.target, ...(i.tags || [])]
    .join(' ')
    .normalize('NFKC')
    .toLowerCase()
    .includes(q.trim().normalize('NFKC').toLowerCase())
export const available = (d: Data) => d.all.filter((i) => visible(i, d.map))
export function Icon({ label, children, ...props }: ComponentProps<typeof Button> & { label: string }) {
  return (
    <Button type="button" variant="ghost" size="icon" title={label} aria-label={label} {...props}>
      {children}
    </Button>
  )
}
export function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <a className="back" href={href} aria-label={label} title={label}>
      <CaretLeft size={20} aria-hidden="true" />
    </a>
  )
}
export function Heading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="heading">
      <h1>{title}</h1>
      <div className="tools">{children}</div>
    </div>
  )
}
export function Add({ label, onClick }: { label: string; onClick: () => void }) {
  return editable() ? (
    <Button onClick={onClick}>
      <Plus />
      {label}
    </Button>
  ) : null
}
export function Search({
  value,
  label,
  change,
}: {
  value: string
  label: string
  change: (v: string) => void
}) {
  return (
    <div className="search">
      <MagnifyingGlass size={20} />
      <Input
        type="search"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
    </div>
  )
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>
}
export function useFilter(key: string, initial = '') {
  const name = location.pathname + ':' + key
  const [value, set] = useState(() => sessionStorage.getItem(name) ?? initial)
  return [
    value,
    (v: string) => {
      sessionStorage.setItem(name, v)
      set(v)
    },
  ] as const
}
export function Modal({
  title,
  close,
  children,
  busy = false,
  dirty = false,
  className,
  allowLeave,
}: {
  allowLeave?: { current: boolean }
  className?: string
  title: string
  close: () => void
  children: ReactNode
  busy?: boolean
  dirty?: boolean
}) {
  const [before] = useState(() => document.activeElement as HTMLElement | null)
  const route = useRef(location.hash)
  useEffect(() => {
    const check = (e: BeforeUnloadEvent) => {
      if (dirty && !allowLeave?.current) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    const leave = (e: HashChangeEvent) => {
      if (allowLeave?.current || !dirty || route.current === location.hash) return
      if (busy || !confirm('入力した変更を破棄しますか？')) {
        e.stopImmediatePropagation()
        history.replaceState(null, '', route.current || location.pathname)
      }
    }
    window.addEventListener('hashchange', leave, true)
    window.addEventListener('beforeunload', check)
    return () => {
      window.removeEventListener('beforeunload', check)
      window.removeEventListener('hashchange', leave, true)
    }
  }, [dirty, busy, allowLeave])
  function cancel() {
    if (!busy && (!dirty || confirm('入力した変更を破棄しますか？'))) close()
  }
  return (
    <Dialog open onOpenChange={(v) => !v && cancel()}>
      <DialogContent
        className={className}
        showCloseButton={false}
        aria-describedby={undefined}
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          if (before?.isConnected) before.focus()
          else document.querySelector('main')?.focus()
        }}
      >
        <div className="flex items-center justify-between gap-3">
          <DialogTitle>{title}</DialogTitle>
          <Icon label="閉じる" onClick={cancel} disabled={busy}>
            <X />
          </Icon>
        </div>
        {children}
      </DialogContent>
    </Dialog>
  )
}
export function Form({
  title,
  close,
  submit,
  action,
  children,
  danger = false,
  className,
  inline = false,
}: {
  inline?: boolean
  className?: string
  title: string
  close: () => void
  submit: (f: FormData) => Promise<unknown>
  action: string
  children: ReactNode
  danger?: boolean
}) {
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [dirty, setDirty] = useState(false)
  const lock = useRef(false)
  const route = useRef(location.hash)
  const allowLeave = useRef(false)
  const finish = () => {
    allowLeave.current = true
    close()
  }
  useEffect(() => {
    if (!inline) return
    const leave = (e: Event) => {
      if (allowLeave.current || route.current === location.hash || (!dirty && !busy)) return
      if (busy || !confirm('入力した変更を破棄しますか？')) {
        e.stopImmediatePropagation()
        history.replaceState(null, '', route.current)
      }
    }
    const unload = (e: BeforeUnloadEvent) => {
      if (!allowLeave.current && (dirty || busy)) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    window.addEventListener('hashchange', leave, true)
    window.addEventListener('projects:navigate', leave, true)
    window.addEventListener('beforeunload', unload)
    return () => {
      window.removeEventListener('hashchange', leave, true)
      window.removeEventListener('projects:navigate', leave, true)
      window.removeEventListener('beforeunload', unload)
    }
  }, [inline, dirty, busy])
  const form = (
    <form
      className={inline ? 'project-settings-form' : undefined}
      onChange={() => setDirty(true)}
      onClick={(e) => {
        if ((e.target as Element).closest('button[data-dirty]')) setDirty(true)
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing && e.key === 'Enter') e.stopPropagation()
      }}
      onSubmit={async (e) => {
        e.preventDefault()
        if (lock.current) return
        lock.current = true
        setBusy(true)
        setError('')
        try {
          await submit(new FormData(e.currentTarget))
          finish()
        } catch (e) {
          setError(message(e))
        } finally {
          setBusy(false)
          lock.current = false
        }
      }}
    >
      {children}
      {error && <p role="alert">{error}</p>}
      <footer className="tools justify-end">
        <Button
          type="button"
          disabled={busy}
          variant="ghost"
          onClick={() => {
            if (!dirty || confirm('入力した変更を破棄しますか？')) finish()
          }}
        >
          キャンセル
        </Button>
        <Button disabled={busy} variant={danger ? 'destructive' : 'default'}>
          {busy ? '処理中' : action}
        </Button>
      </footer>
    </form>
  )
  return inline ? (
    form
  ) : (
    <Modal
      title={title}
      close={close}
      busy={busy}
      dirty={dirty}
      className={className}
      allowLeave={allowLeave}
    >
      {form}
    </Modal>
  )
}
export const value = (f: FormData, key: string) => String(f.get(key) || '').trim()
export function Editor({
  d,
  item,
  close,
  after,
  title,
  className,
  inline = false,
}: {
  inline?: boolean
  title?: string
  className?: string
  d: Data
  item: Draft
  close: () => void
  after?: (i: Entry) => void
}) {
  const { kind } = item
  const [taskProject, setTaskProject] = useState(item.project || '')
  const [assignee, setAssignee] = useState(item.assignee || '')
  const [assigneeRefs, setAssigneeRefs] = useState<DraftReference[]>(() =>
    (item.assigneeMentions || []).map((r) => ({
      ...r,
      kind: 'person',
      name: (item.assignee || '').slice(r.start + 1, r.end),
    })),
  )
  const label = {
    project: 'プロジェクト名',
    task: 'タスク名',
    file: 'ファイル名',
    folder: 'フォルダ名',
    connection: '表示名',
    note: 'タイトル',
  }[kind]
  return (
    <Form
      close={close}
      title={
        title || kinds[kind] + (item.version ? 'を編集' : kind === 'connection' ? 'を追加' : 'を作成')
      }
      className={className}
      inline={inline}
      action={item.version ? '保存' : kind === 'connection' ? '追加' : '作成'}
      submit={async (f) => {
        const i: Draft = { ...item, name: value(f, 'name') }
        if (f.has('body')) i.body = value(f, 'body')
        if (f.has('tags'))
          i.tags = [
            ...new Set(
              value(f, 'tags')
                .split(/[,、\s]+/)
                .filter(Boolean),
            ),
          ]
        if (kind === 'task')
          Object.assign(i, {
            state: value(f, 'state'),
            priority: value(f, 'priority'),
            due: value(f, 'due') || undefined,
            assignee: assignee.trim(),
            assigneeMentions:
              taskProject && assigneeRefs.length
                ? assigneeRefs.map(({ id, start, end }) => ({
                    id,
                    start: start - (assignee.length - assignee.trimStart().length),
                    end: end - (assignee.length - assignee.trimStart().length),
                  }))
                : undefined,
            project: taskProject || undefined,
            // A project transfer retains the old behavior but cannot carry a foreign folder.
            parent: (taskProject || undefined) === item.project ? item.parent : undefined,
          })
        if (kind === 'project') i.state = value(f, 'state') as Item['state']
        if (f.has('projectIcon')) {
          i.projectIcon = value(f, 'projectIcon') || undefined
          i.projectColor = value(f, 'projectColor').toUpperCase() || undefined
        }
        const [saved] = await save(i)
        after?.(saved)
      }}
    >
      <label>
        {label}
        <Input
          name="name"
          autoFocus={!inline}
          required
          maxLength={255}
          pattern=".*\S.*"
          defaultValue={item.name}
        />
      </label>
      <ProjectAppearance item={item} />
      {(kind === 'project' || kind === 'task') && (
        <>
          <label>
            {kind === 'project' ? '概要' : '内容'}
            <Textarea name="body" defaultValue={item.body} maxLength={12000} />
          </label>
          {kind === 'task' && (
            <label>
              プロジェクト
              <select
                name="project"
                disabled={!!item.parent && !item.version}
                value={taskProject}
                onChange={(e) => {
                  setTaskProject(e.target.value)
                  setAssigneeRefs([])
                }}
              >
                {!isShared() && <option value="">受信箱</option>}
                {available(d)
                  .filter((i) => i.kind === 'project')
                  .map((i) => (
                    <option value={i.id} key={i.id}>
                      {i.name}
                    </option>
                  ))}
              </select>
              {item.parent && item.version && taskProject !== (item.project || '') && (
                <small>移動先のプロジェクトの最上位に移ります。</small>
              )}
            </label>
          )}
          <div className="fieldrow">
            <label>
              状態
              <select
                name="state"
                defaultValue={item.state || (kind === 'project' ? '進行中' : '未着手')}
              >
                {['未着手', '進行中', '保留', '完了'].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            {kind === 'task' && (
              <label>
                優先度
                <select name="priority" defaultValue={item.priority || '中'}>
                  <option>高</option>
                  <option>中</option>
                  <option>低</option>
                </select>
              </label>
            )}
          </div>
          {kind === 'task' && (
            <div className="fieldrow">
              <label>
                期日
                <Input type="date" name="due" defaultValue={item.due} />
              </label>
              <label>
                担当者
                <AssigneeInput
                  project={taskProject}
                  body={assignee}
                  refs={assigneeRefs}
                  change={(body, refs) => {
                    setAssignee(body)
                    setAssigneeRefs(refs)
                  }}
                />
              </label>
            </div>
          )}
        </>
      )}
      {kind !== 'connection' && (
        <label>
          タグ
          <Input name="tags" defaultValue={item.tags?.join(' ')} placeholder="スペース区切り" />
        </label>
      )}
    </Form>
  )
}
export function Remove({
  items,
  close,
  after,
}: {
  items: Entry[]
  close: () => void
  after?: () => void
}) {
  return (
    <Form
      title={
        (items.length > 1 ? items.length + '件' : '「' + items[0].name + '」') + 'をゴミ箱に移しますか？'
      }
      close={close}
      action="ゴミ箱に移す"
      danger
      submit={async () => {
        await save(...items.map((i) => ({ ...i, deleted: true })))
        after?.()
      }}
    >
      {items.some((i) => ['project', 'folder'].includes(i.kind) || i.noteFormat === 'board') && (
        <p>中の項目も一覧から消えます。ゴミ箱から復元できます。</p>
      )}
    </Form>
  )
}
/** Move a note, task or their folder inside its existing project/scope. */
function MoveScopedItem({
  i,
  d,
  close,
  after,
}: {
  i: Entry
  d: Data
  close: () => void
  after?: () => void
}) {
  const folders = folderMoveTargets(i, d.map)
  return (
    <Form
      title={'「' + i.name + '」を移動'}
      action="移動"
      close={close}
      submit={async (f) => {
        const dest = value(f, 'dest') || undefined
        if (dest && !folderMoveTargets(i, d.map).some((folder) => folder.id === dest))
          throw new Error('移動先のフォルダが見つかりません。')
        if (dest !== i.parent) await save({ ...i, parent: dest })
        after?.()
      }}
    >
      <label>
        移動先
        <select name="dest" defaultValue={i.parent || ''}>
          <option value="">{i.project ? '最上位' : '受信箱（最上位）'}</option>
          {folders.map((folder) => (
            <option key={folder.id} value={folder.id}>
              {[folderLocation(folder, d.map, false), folder.name].filter(Boolean).join(' / ')}
            </option>
          ))}
        </select>
      </label>
    </Form>
  )
}
export function Actions({
  i,
  d,
  after,
  star = true,
}: {
  i: Entry
  d: Data
  after?: () => void
  star?: boolean
}) {
  const [mode, set] = useState('')
  const scope = folderScopeFor(i)
  if (!editable() || (i.kind === 'connection' && !isOwner())) return null
  if (i.deleted)
    return (
      <Button
        variant="secondary"
        aria-label={i.name + 'を復元'}
        onClick={() => save({ ...i, deleted: false })}
      >
        <ArrowCounterClockwise />
        復元
      </Button>
    )
  return (
    <div className="actions">
      {star && (
        <Icon
          label={i.name + (i.star ? 'のスターを外す' : 'にスターを付ける')}
          aria-pressed={!!i.star}
          onClick={() => save({ ...i, star: !i.star })}
        >
          <Star weight={i.star ? 'fill' : 'regular'} />
        </Icon>
      )}
      {(scope === 'note' || scope === 'task') && (
        <Icon label={i.name + 'を移動'} onClick={() => set('move')}>
          <FolderSimple />
        </Icon>
      )}
      <Icon label={i.name + 'を編集'} onClick={() => set('edit')}>
        <PencilSimple />
      </Icon>
      {(!isShared() || i.kind !== 'project') && (
        <Icon label={i.name + 'をゴミ箱に移す'} onClick={() => set('remove')}>
          <Trash />
        </Icon>
      )}
      {mode === 'move' && <MoveScopedItem i={i} d={d} after={after} close={() => set('')} />}
      {mode === 'edit' && <Editor item={i} d={d} close={() => set('')} />}
      {mode === 'remove' && <Remove items={[i]} after={after} close={() => set('')} />}
    </div>
  )
}
export function Create({
  kind,
  d,
  project,
  parent,
  label,
  after,
}: {
  kind: Item['kind']
  d: Data
  project?: string
  parent?: string
  label: string
  after?: (i: Entry) => void
}) {
  const [item, set] = useState<Draft>()
  return (
    <>
      <Add label={label} onClick={() => set({ id: uid(), kind, name: '', project, parent })} />
      {item && <Editor d={d} item={item} close={() => set(undefined)} after={after} />}
    </>
  )
}
