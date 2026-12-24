import { createRoot } from 'react-dom/client'
import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from 'react'
import {
  SidebarSimple,
  Tray,
  ClockCounterClockwise,
  Star,
  Trash,
  House,
  Folder,
  FileText,
  CheckSquare,
  NotePencil,
  CloudWarning,
  IconContext,
  CaretRight,
  CaretLeft,
  SquaresFour,
  Plugs,
  ChatCircle,
  Users,
} from '@phosphor-icons/react'
import '@fontsource-variable/noto-sans-jp'
import './style.css'
import {
  start,
  useData,
  session,
  message,
  watch,
  sync,
  syncState,
  type Data,
  isOwner,
  setSharedData,
} from './data'
import { Settings, applyTheme, sections as settingsSections } from './settings'
import { Button, Empty, Heading, Icon, link, available } from './ui'
import { Dialog, DialogContent, DialogTitle } from './components/ui/dialog'
import { Collection, Overview, Projects, Tasks, sections } from './lists'
import { Files } from './files'
import { Canvas } from './canvas'
import { Notes } from './notes'
import { ProjectMark } from './project-appearance'
import { ProjectMenu } from './project-menu'
const NoteEditor = lazy(() => import('./note-editor').then((m) => ({ default: m.NoteEditor })))
import { Connections } from './services'
import { integrationNames } from './integrations'
import { HeaderSearch } from './search'
import { AccountMenu, Login } from './account'
import { Brand } from './brand'
import {
  ProjectCollaboration,
  JoinedProjects,
  Chat,
  Members,
  useStateInfo,
  login,
  joinShared,
  type State,
} from './collaboration'

import { projectHref, scopedPath, sharedRoute } from './shared-route'

applyTheme()
const nav = { projects: 'プロジェクト', files: 'ファイル', tasks: 'タスク', notes: 'メモ' }
const navIcons = { projects: Folder, files: FileText, tasks: CheckSquare, notes: NotePencil }
const tabs = {
  overview: '概要',
  files: 'ファイル',
  tasks: 'タスク',
  notes: 'メモ',
  connections: '連携',
  chat: 'チャット',
  members: 'メンバー',
}
const tabIcons = {
  overview: SquaresFour,
  files: FileText,
  tasks: CheckSquare,
  notes: NotePencil,
  connections: Plugs,
  chat: ChatCircle,
  members: Users,
}
const home = '#/projects'
const pages = [
  ['projects', 'ホーム', House],
  ['inbox', '受信箱', Tray],
  ['star', 'スター', Star],
  ['settings/audit', '変更履歴', ClockCounterClockwise],
  ['trash', 'ゴミ箱', Trash],
] as const
function Side({ d, hash, project }: { d: Data; hash: string; project: boolean }) {
  return (
    <nav className="side" aria-label="サブメニュー">
      {pages
        .filter(([path]) => isOwner() || path !== 'settings/audit')
        .map(([path, title, I]) => (
          <a
            key={path}
            href={'#/' + path}
            aria-label={project && path === 'projects' ? 'プロジェクト一覧に戻る' : undefined}
            aria-current={
              hash === '/' + path || (path === 'projects' && hash === '/') ? 'page' : undefined
            }
          >
            <I size={21} />
            {title}
          </a>
        ))}
      {available(d)
        .filter((i) => i.kind === 'project' && i.star)
        .map((i) => (
          <a className="starlink" key={i.id} href={link(i)}>
            <ProjectMark item={i} size={19} />
            {i.name}
          </a>
        ))}
    </nav>
  )
}
function FrameNav({ d, project, path }: { d: Data; project?: string; path: string }) {
  const [, area, , tab = 'overview'] = path.split('/')
  const links = project ? Object.entries(tabs) : Object.entries(nav)
  return (
    <nav className="topnav" aria-label={project ? 'プロジェクト内' : 'メイン'}>
      {links.map(([key, label]) => {
        if (
          project &&
          key === 'connections' &&
          !isOwner() &&
          !available(d).some((i) => i.kind === 'connection' && i.project === project)
        )
          return null
        const Mark = project
          ? tabIcons[key as keyof typeof tabIcons]
          : navIcons[key as keyof typeof navIcons]
        const active = project ? tab === key : (area || 'projects') === key
        return (
          <a
            key={key}
            data-area={key}
            aria-current={active ? 'page' : undefined}
            href={project ? projectHref(project, '/' + key) : '#/' + key}
          >
            <Mark size={18} aria-hidden="true" />
            {label}
          </a>
        )
      })}
    </nav>
  )
}
type SharedFrame = { access: string; state: State; refresh: () => Promise<void> }
function Page({ d, hash, shared }: { d: Data; hash: string; shared?: SharedFrame }) {
  const [path, query] = hash.split('?')
  const params = new URLSearchParams(query)
  const selected = params.get('select') || ''
  const [, area, id, tab = 'overview', sub] = path.split('/')
  const p = area === 'p' ? available(d).find((i) => i.id === id && i.kind === 'project') : undefined
  if (area === 'p' && !p)
    return (
      <Empty>
        プロジェクトが見つかりません。<a href="#/projects">一覧に戻る</a>
      </Empty>
    )
  if (area === 'settings') return <Settings d={d} section={id} />
  if (Object.hasOwn(sections, area) || (shared && tab === 'search'))
    return (
      <Collection
        d={d}
        which={(shared && tab === 'search' ? 'search' : area) as keyof typeof sections}
        query={new URLSearchParams(query).get('q') || ''}
      />
    )
  const section = p ? tab : area
  const folderId = p ? sub : id
  const folder = folderId
    ? available(d).find((i) => i.id === folderId && i.kind === 'folder' && (!p || i.project === p.id))
    : undefined
  return (
    <>
      {!p && ['files', 'tasks'].includes(section) && (
        <Heading title={nav[section as keyof typeof nav]} />
      )}
      {section === 'tasks' ? (
        <Tasks d={d} p={p} selected={selected} />
      ) : section === 'files' ? (
        folderId && !folder ? (
          <Empty>フォルダが見つかりません</Empty>
        ) : (
          <Files
            d={d}
            p={p}
            folder={folder}
            selected={selected}
            previewId={params.get('preview') || ''}
          />
        )
      ) : p ? (
        section === 'notes' ? (
          sub === 'legacy' || (!sub && selected && !d.map.get(selected)?.noteFormat) ? (
            <Canvas d={d} p={p} selected={selected} />
          ) : sub || selected ? (
            (() => {
              const note = available(d).find(
                (i) =>
                  i.id === (sub || selected) && i.kind === 'note' && i.project === p.id && i.noteFormat,
              )
              return note ? (
                note.noteFormat === 'board' ? (
                  <Canvas d={d} p={p} selected={selected} boardId={note.id} />
                ) : (
                  <Suspense fallback={<Empty>読み込み中</Empty>}>
                    <NoteEditor i={note} d={d} />
                  </Suspense>
                )
              ) : (
                <Empty>メモが見つかりません</Empty>
              )
            })()
          ) : (
            <Notes d={d} p={p} />
          )
        ) : section === 'chat' || section === 'members' ? (
          shared ? (
            section === 'chat' ? (
              <Chat access={shared.access} state={shared.state} />
            ) : (
              <Members access={shared.access} state={shared.state} refresh={shared.refresh} />
            )
          ) : (
            <ProjectCollaboration project={p.id} tab={section} />
          )
        ) : section === 'connections' ? (
          <Connections d={d} p={p} />
        ) : (
          <Overview d={d} i={p} />
        )
      ) : section === 'notes' ? (
        <Notes d={d} />
      ) : (
        <>
          <Projects d={d} />
          <JoinedProjects />
        </>
      )}
    </>
  )
}
const current = () => location.hash.slice(1) || '/projects'
function frameKey(hash: string) {
  const [path, query] = hash.split('?')
  const params = new URLSearchParams(query)
  params.delete('preview')
  // Keep the connections frame mounted while switching lists and details.
  if (/^\/p\/[^/]+\/connections$/.test(path)) return path
  return path + (params.size ? '?' + params.toString() : '')
}
const narrow = matchMedia('(max-width: 820px)')
function WorkspaceApp() {
  const d = useData()
  useSyncExternalStore(watch, () => syncState.counter)
  return <App d={d} />
}
function SharedApp({ access }: { access: string }) {
  const { state, error, load } = useStateInfo(access)
  if (!state) return <Empty>{error || '読み込み中'}</Empty>
  setSharedData(access, state.role, state.signedIn, state.project.id, load)
  const all = [state.project, ...state.items.filter((i) => i.id !== state.project.id)].sort(
    (a, b) => b.modified - a.modified,
  )
  const map = new Map(all.map((i) => [i.id, i]))
  return (
    <App d={{ all, map, server: map, pending: [], last: 1 }} shared={{ access, state, refresh: load }} />
  )
}
function App({ d, shared }: { d?: Data; shared?: SharedFrame }) {
  const [rawHash, set] = useState(current),
    [mobile, resize] = useState(narrow.matches),
    [side, toggle] = useState(false)
  const [error, flash] = useState('')
  const hash = shared ? scopedPath(rawHash, shared.state.project.id) : rawHash
  useEffect(() => {
    const change = () => {
      set(current())
      if (narrow.matches) toggle(false)
      flash('')
    }
    const update = () => {
      resize(narrow.matches)
      toggle(false)
    }
    const reject = (e: PromiseRejectionEvent) => {
      flash(message(e.reason))
      e.preventDefault()
    }
    window.addEventListener('unhandledrejection', reject)
    window.addEventListener('hashchange', change)
    window.addEventListener('projects:navigate', change)
    narrow.addEventListener('change', update)
    return () => {
      window.removeEventListener('hashchange', change)
      window.removeEventListener('projects:navigate', change)
      narrow.removeEventListener('change', update)
      window.removeEventListener('unhandledrejection', reject)
    }
  }, [])
  useEffect(() => {
    if (!d) return
    const id = requestAnimationFrame(() => {
      window.scrollTo(0, Number(sessionStorage.getItem('scroll:' + rawHash) || 0))
      if (hash === '/search') document.querySelector<HTMLInputElement>('main input')?.focus()
      if (hash.includes('?select=') && !hash.includes('preview='))
        document.querySelector('main [data-selected=true]')?.scrollIntoView({ block: 'center' })
      else {
        const nav = document.querySelector<HTMLElement>('.topnav')
        const active = nav?.querySelector<HTMLElement>('a[aria-current]')
        if (nav && active) nav.scrollLeft = active.offsetLeft - nav.offsetLeft - 12
      }
    })
    const record = () => sessionStorage.setItem('scroll:' + rawHash, String(window.scrollY))
    window.addEventListener('scroll', record)
    return () => {
      cancelAnimationFrame(id)
      window.removeEventListener('scroll', record)
    }
  }, [hash, !!d])
  if (!d) return <Empty>読み込み中</Empty>
  const path = hash.split('?')[0]
  const [, here, id, child, sub] = path.split('/')
  const project =
    here === 'p' ? available(d).find((i) => i.kind === 'project' && i.id === id) : undefined
  const selectedNote = new URLSearchParams(hash.split('?')[1]).get('select')
  const noteFrame = !!project && child === 'notes' && !!(sub || selectedNote)
  const note = noteFrame
    ? available(d).find((i) => i.kind === 'note' && i.project === id && i.id === (sub || selectedNote))
    : undefined
  const settings = here === 'settings'
  const providerTitle = ['connections', 'storage'].includes(id)
    ? integrationNames[child as keyof typeof integrationNames]
    : undefined
  const frameTitle =
    (noteFrame
      ? note?.noteFormat
        ? note.name
        : sub === 'legacy' || selectedNote
          ? '既存ボード'
          : 'メモ'
      : project?.name) ??
    (settings ? providerTitle || settingsSections[id as keyof typeof settingsSections] || '設定' : '')
  const frame = noteFrame ? 'note' : project ? 'project' : settings ? 'settings' : 'workspace'
  const tabKey = project ? child || 'overview' : settings ? id || 'overview' : here || 'projects'
  const failure = syncState.error || d.pending.find((i) => i.error)?.error
  return (
    <>
      <header className="app-header" data-frame={frame} data-area={tabKey}>
        <div className="brand">
          {noteFrame ? (
            <Icon
              label="メモ一覧に戻る"
              onClick={() => {
                location.hash =
                  !shared && new URLSearchParams(hash.split('?')[1]).get('from') === 'all'
                    ? '#/notes'
                    : projectHref(id, '/notes')
              }}
            >
              <CaretLeft size={22} />
            </Icon>
          ) : (
            <Icon
              label={side ? 'サイドバーを閉じる' : 'サイドバーを開く'}
              aria-expanded={side}
              onClick={() => toggle(!side)}
            >
              <SidebarSimple size={22} />
            </Icon>
          )}
          {project && !noteFrame ? (
            <ProjectMenu key={hash} project={project} d={d} />
          ) : frameTitle ? (
            <h1 className="frame-title" title={frameTitle}>
              <span className="project-name-text">{frameTitle}</span>
            </h1>
          ) : (
            side &&
            !mobile && (
              <a href={home}>
                <Brand />
              </a>
            )
          )}
        </div>
        {!settings && !noteFrame && <FrameNav d={d} project={project?.id} path={path} />}
        <div className="tools gap-0 justify-end">
          {!noteFrame && <HeaderSearch d={d} key={hash} />}
          {!shared || shared.state.signedIn ? (
            <AccountMenu route={rawHash} />
          ) : (
            <Button variant="ghost" onClick={login}>
              ログイン
            </Button>
          )}
          {!!d.pending.length && !failure && (
            <a
              className="pending notice"
              aria-label={'送信待ち ' + d.pending.length + '件'}
              title={'送信待ち ' + d.pending.length + '件'}
              href="#/settings/sync"
            >
              {d.pending.length}
            </a>
          )}
        </div>
      </header>
      <div className={'shell ' + (side && !mobile && !noteFrame ? 'expanded' : '')}>
        {!mobile && !noteFrame && (
          <aside className="workspace-sidebar" inert={!side}>
            {!!frameTitle && side && (
              <a className="sidebar-brand" href={home}>
                <Brand />
              </a>
            )}
            <Side d={d} hash={hash} project={!!project} />
          </aside>
        )}
        {mobile && !noteFrame && (
          <Dialog open={side} onOpenChange={toggle}>
            <DialogContent className="drawer" aria-describedby={undefined}>
              <DialogTitle>
                <Brand />
              </DialogTitle>
              <div onClick={() => toggle(false)}>
                <Side d={d} hash={hash} project={!!project} />
              </div>
            </DialogContent>
          </Dialog>
        )}
        <main tabIndex={-1} data-frame={frame} data-area={tabKey}>
          {(session.role === 'viewer' || (shared && shared.state.role === 'viewer')) && (
            <small>閲覧専用</small>
          )}
          {shared?.state.invite && shared.state.role !== 'owner' && (
            <Button variant="outline" onClick={() => joinShared(shared.access, shared.state.signedIn)}>
              <Users /> メンバーに参加
            </Button>
          )}
          {error && (
            <div role="alert">
              {error}
              <Button variant="ghost" onClick={() => flash('')}>
                閉じる
              </Button>
            </div>
          )}
          {failure && (
            <a href="#/settings/sync" role="status" className="notice">
              <CloudWarning size={20} />
              {failure}
              <CaretRight />
            </a>
          )}
          {!d.last && !d.all.length && syncState.error ? (
            <Empty>
              <Button onClick={() => sync(true)}>再試行</Button>
            </Empty>
          ) : (
            <Page key={frameKey(hash)} d={d} hash={hash} shared={shared} />
          )}
        </main>
      </div>
    </>
  )
}
const root = createRoot(document.getElementById('root')!)
root.render(<Empty>読み込み中</Empty>)
const pendingShare = sessionStorage.getItem('plot-share-return')
if (!location.hash && pendingShare && /^#\/(share|shared)\//.test(pendingShare)) {
  sessionStorage.removeItem('plot-share-return')
  location.hash = pendingShare
}
const shared = sharedRoute()
if (shared) {
  root.render(
    <IconContext.Provider value={{ size: 20, 'aria-hidden': true }}>
      <SharedApp access={(shared[1] === 'share' ? 'link' : 'member') + '/' + shared[2]} />
    </IconContext.Provider>,
  )
} else
  start()
    .then(() =>
      root.render(
        <IconContext.Provider value={{ size: 20, 'aria-hidden': true }}>
          <WorkspaceApp />
        </IconContext.Provider>,
      ),
    )
    .catch((e) => root.render(<Login error={e} />))

window.addEventListener('hashchange', () => {
  if (sharedRoute()?.[0] !== shared?.[0]) location.reload()
})
