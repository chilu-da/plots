import { createRoot } from 'react-dom/client'
import {
  Component,
  type ReactNode,
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from 'react'
import {
  SidebarSimple,
  Tray,
  ClockCounterClockwise,
  Star,
  Trash,
  House,
  FileText,
  CheckSquare,
  NotePencil,
  CloudWarning,
  IconContext,
  CaretRight,
  CaretLeft,
  Plugs,
  ChatCircle,
  Users,
} from '@phosphor-icons/react'
import '@fontsource-variable/noto-sans-jp'
import './style.css'
import {
  start,
  Problem,
  useData,
  session,
  message,
  watch,
  sync,
  syncState,
  type Data,
  isOwner,
  editable,
  setSharedData,
} from './data'
import { Settings, applyTheme, sections as settingsSections } from './settings'
import { normalizeLegacySettingsPath } from './settings-route'
import { Button, Empty, Heading, Icon, Editor, available, link } from './ui'
import { Collection, Overview, Projects, Tasks, sections } from './lists'
import { Files } from './files'
import { Canvas } from './canvas'
import { Notes } from './notes'
import { ProjectMenu } from './project-menu'
import { ProjectMark } from './project-appearance'
import { Dialog, DialogContent, DialogTitle } from './components/ui/dialog'
import { Brand } from './brand'
const NoteEditor = lazy(async () => {
  let module: typeof import('./note-editor')
  try {
    module = await import('./note-editor')
  } catch (error) {
    // WebKit can cache a failed module URL across reloads even after reconnecting.
    // Retry only this build's same-origin editor preload, once. CSS failures still
    // go to the note boundary rather than displaying an unstyled editor.
    if (!(error instanceof TypeError)) throw error
    const links = Array.from(
      document.head.querySelectorAll<HTMLLinkElement>('link[rel="modulepreload"]'),
    )
    const url = links
      .map((link) => new URL(link.href))
      .find(
        (url) =>
          url.origin === location.origin &&
          !url.search &&
          /^\/assets\/note-editor-[\w-]+\.js$/.test(url.pathname),
      )
    if (!url) throw error
    url.searchParams.set('retry', Date.now().toString(36))
    module = await import(/* @vite-ignore */ url.href)
  }
  return { default: module.NoteEditor }
})
import { Connections } from './services'
import { integrationNames } from './integrations'
import { HeaderSearch } from './search'
import { AccountMenu, Login } from './account'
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

import { projectHref, scopedPath, sharedRoute, projectSettingsBackHref } from './shared-route'
import { folderScopeOf } from '../shared/model'
import { folderSuffix } from './folder-tree'

applyTheme()
const nav = { projects: 'プロジェクト', files: 'ファイル', tasks: 'タスク', notes: 'メモ' }
const tabs = {
  files: 'ファイル',
  tasks: 'タスク',
  notes: 'メモ',
  connections: '連携',
  chat: 'チャット',
}
const tabIcons = {
  files: FileText,
  tasks: CheckSquare,
  notes: NotePencil,
  connections: Plugs,
  chat: ChatCircle,
}
const narrow = matchMedia('(max-width: 820px)')
const pages = [
  ['projects', 'ホーム', House],
  ['files', 'ファイル', FileText],
  ['tasks', 'タスク', CheckSquare],
  ['notes', 'メモ', NotePencil],
  ['inbox', '受信箱', Tray],
  ['star', 'スター', Star],
  ['settings/audit', '変更履歴', ClockCounterClockwise],
  ['trash', 'ゴミ箱', Trash],
] as const
// A stale home-screen tab can request an editor chunk from an older deployment.
// Keep navigation alive; retry against the current shell without clearing local drafts.
class NoteErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div role="alert" className="empty">
        <p>メモを開けませんでした。</p>
        <Button variant="secondary" onClick={() => window.location.reload()}>
          再読み込み
        </Button>
      </div>
    )
  }
}
function Side({ d, path, close }: { d: Data; path: string; close?: () => void }) {
  return (
    <nav className="side" aria-label="サブメニュー">
      {pages
        .filter(([key]) => isOwner() || key !== 'settings/audit')
        .map(([key, title, Mark]) => (
          <a
            key={key}
            href={'#/' + key}
            onClick={close}
            aria-current={path === '/' + key ? 'page' : undefined}
          >
            <Mark size={21} />
            {title}
          </a>
        ))}
      {available(d)
        .filter((i) => i.kind === 'project' && i.star)
        .map((i) => (
          <a className="starlink" key={i.id} href={link(i)} onClick={close}>
            <ProjectMark item={i} size={19} />
            {i.name}
          </a>
        ))}
    </nav>
  )
}
function FrameNav({ d, project, path }: { d: Data; project: string; path: string }) {
  const [, , , tab = 'overview'] = path.split('/')
  const links = Object.entries(tabs)
  return (
    <nav className="topnav" aria-label="プロジェクト内">
      {links.map(([key, label]) => {
        if (
          key === 'connections' &&
          !isOwner() &&
          !available(d).some((i) => i.kind === 'connection' && i.project === project)
        )
          return null
        const Mark = tabIcons[key as keyof typeof tabIcons]
        const active = tab === key
        return (
          <a
            key={key}
            data-area={key}
            aria-current={active ? 'page' : undefined}
            href={projectHref(project, '/' + key)}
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
  const [, area, id, tab = 'overview', sub, detail] = path.split('/')
  const p = area === 'p' ? available(d).find((i) => i.id === id && i.kind === 'project') : undefined
  if (area === 'p' && !p)
    return (
      <Empty>
        プロジェクトが見つかりません。<a href="#/projects">一覧に戻る</a>
      </Empty>
    )
  if (area === 'settings') return <Settings d={d} section={id} />
  if (p && tab === 'settings') {
    const back = projectSettingsBackHref(p.id, hash)
    return editable() ? (
      <Editor
        item={p}
        d={d}
        title="プロジェクト設定"
        inline
        close={() => {
          location.hash = back
        }}
      />
    ) : (
      <Empty>
        閲覧専用です。<a href={back}>プロジェクトに戻る</a>
      </Empty>
    )
  }
  if (Object.hasOwn(sections, area) || (shared && tab === 'search'))
    return (
      <Collection
        d={d}
        which={(shared && tab === 'search' ? 'search' : area) as keyof typeof sections}
        query={new URLSearchParams(query).get('q') || ''}
      />
    )
  const section = p ? tab : area
  const noteFolderPath = section === 'notes' && (p ? sub === 'folder' : id === 'folder')
  const requestedFolder = noteFolderPath
    ? p
      ? detail
      : tab
    : section === 'files' || section === 'tasks'
      ? p
        ? sub
        : id
      : undefined
  const scope = section === 'notes' ? 'note' : section === 'tasks' ? 'task' : 'file'
  // Legacy direct task-selection links still reveal a task after it is filed.
  const selectedTask =
    section === 'tasks' && !requestedFolder && selected
      ? available(d).find((i) => i.id === selected && i.kind === 'task' && (!p || i.project === p.id))
      : undefined
  const folderId = requestedFolder || selectedTask?.parent
  const folder = folderId
    ? available(d).find(
        (i) =>
          i.id === folderId &&
          folderScopeOf(i) === scope &&
          (!p || i.project === p.id) &&
          (section !== 'tasks' || !!p || !i.project || !!selectedTask),
      )
    : undefined
  const fromAll = !shared && params.get('from') === 'all'
  const folderRoot = p ? projectHref(p.id, '/' + section) : '#/' + section
  const missingFolder = (
    <Empty>
      フォルダが見つかりません。<a href={folderRoot}>一覧に戻る</a>
    </Empty>
  )
  return (
    <>
      {!p && ['files', 'tasks'].includes(section) && (
        <Heading title={nav[section as keyof typeof nav]} />
      )}
      {section === 'tasks' ? (
        folderId && !folder ? (
          missingFolder
        ) : (
          <Tasks d={d} p={p} folder={folder} selected={selected} fromAll={fromAll} />
        )
      ) : section === 'files' ? (
        folderId && !folder ? (
          missingFolder
        ) : (
          <Files
            d={d}
            p={p}
            folder={folder}
            selected={selected}
            previewId={params.get('preview') || ''}
            find={params.get('find') || ''}
          />
        )
      ) : noteFolderPath ? (
        !folder ? (
          missingFolder
        ) : (
          <Notes
            d={d}
            p={p || available(d).find((i) => i.kind === 'project' && i.id === folder.project)}
            folder={folder}
            fromAll={fromAll || !p}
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
                  <NoteErrorBoundary key={note.id}>
                    <Suspense fallback={<Empty>読み込み中</Empty>}>
                      <NoteEditor i={note} d={d} />
                    </Suspense>
                  </NoteErrorBoundary>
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
const current = () => {
  const hash = location.hash.slice(1) || '/projects'
  const next = normalizeLegacySettingsPath(hash)
  if (next !== hash) history.replaceState(history.state, '', '#' + next)
  return next
}
function frameKey(hash: string) {
  const [path, query] = hash.split('?')
  const params = new URLSearchParams(query)
  params.delete('preview')
  params.delete('find')
  // Keep the connections frame mounted while switching lists and details.
  if (/^\/p\/[^/]+\/connections$/.test(path)) return path
  return path + (params.size ? '?' + params.toString() : '')
}
function Startup() {
  return (
    <div className="plot-startup" role="status" aria-label="Plotを読み込み中">
      <Brand size={48} />
    </div>
  )
}
function WorkspaceApp() {
  const d = useData()
  useSyncExternalStore(watch, () => syncState.counter)
  return <App d={d} />
}
function SharedApp({ access }: { access: string }) {
  const { state, error, load } = useStateInfo(access)
  if (!state) return error ? <Empty>{error}</Empty> : <Startup />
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
  const [rawHash, set] = useState(current)
  const [mobile, setMobile] = useState(narrow.matches)
  const [side, toggle] = useState(false)
  const [error, flash] = useState('')
  const hash = shared ? scopedPath(rawHash, shared.state.project.id) : rawHash
  useLayoutEffect(() => {
    const root = document.getElementById('root')
    const viewport = window.visualViewport
    const resize = () => {
      root?.style.setProperty('--app-viewport-height', (viewport?.height ?? window.innerHeight) + 'px')
      root?.style.setProperty('--app-viewport-top', (viewport?.offsetTop ?? 0) + 'px')
    }
    resize()
    window.addEventListener('resize', resize)
    viewport?.addEventListener('resize', resize)
    viewport?.addEventListener('scroll', resize)
    return () => {
      window.removeEventListener('resize', resize)
      viewport?.removeEventListener('resize', resize)
      viewport?.removeEventListener('scroll', resize)
      root?.style.removeProperty('--app-viewport-height')
      root?.style.removeProperty('--app-viewport-top')
    }
  }, [])
  useEffect(() => {
    const change = () => {
      set(current())
      if (narrow.matches) toggle(false)
      flash('')
    }
    const update = () => {
      setMobile(narrow.matches)
      toggle(false)
    }
    narrow.addEventListener('change', update)
    const reject = (e: PromiseRejectionEvent) => {
      flash(message(e.reason))
      e.preventDefault()
    }
    window.addEventListener('unhandledrejection', reject)
    window.addEventListener('hashchange', change)
    window.addEventListener('projects:navigate', change)
    return () => {
      window.removeEventListener('hashchange', change)
      window.removeEventListener('projects:navigate', change)
      narrow.removeEventListener('change', update)
      window.removeEventListener('unhandledrejection', reject)
    }
  }, [])
  useEffect(() => {
    if (!d) return
    const scroll = document.querySelector<HTMLElement>('main')
    const id = requestAnimationFrame(() => {
      scroll?.scrollTo(0, Number(sessionStorage.getItem('scroll:' + rawHash) || 0))
      if (hash === '/search') document.querySelector<HTMLInputElement>('main input')?.focus()
      if (hash.includes('?select=') && !hash.includes('preview='))
        document.querySelector('main [data-selected=true]')?.scrollIntoView({ block: 'center' })
      else {
        const nav = document.querySelector<HTMLElement>('.topnav')
        const active = nav?.querySelector<HTMLElement>('a[aria-current]')
        if (nav && active) nav.scrollLeft = active.offsetLeft - nav.offsetLeft - 12
      }
    })
    const record = () => sessionStorage.setItem('scroll:' + rawHash, String(scroll?.scrollTop || 0))
    scroll?.addEventListener('scroll', record)
    return () => {
      cancelAnimationFrame(id)
      scroll?.removeEventListener('scroll', record)
    }
  }, [hash, !!d])
  if (!d) return <Startup />
  const path = hash.split('?')[0]
  const [, here, id, child, sub] = path.split('/')
  const project =
    here === 'p' ? available(d).find((i) => i.kind === 'project' && i.id === id) : undefined
  const selectedNote = new URLSearchParams(hash.split('?')[1]).get('select')
  const noteFrame = !!project && child === 'notes' && sub !== 'folder' && !!(sub || selectedNote)
  const note = noteFrame
    ? available(d).find((i) => i.kind === 'note' && i.project === id && i.id === (sub || selectedNote))
    : undefined
  const settings = here === 'settings'
  const projectSettings = !!project && child === 'settings'
  const providerTitle = ['connections', 'storage'].includes(id)
    ? integrationNames[child as keyof typeof integrationNames]
    : undefined
  const frameTitle = projectSettings
    ? 'プロジェクト設定'
    : ((noteFrame
        ? note?.noteFormat
          ? note.name
          : sub === 'legacy' || selectedNote
            ? '既存ボード'
            : 'メモ'
        : project?.name) ??
      (settings ? providerTitle || settingsSections[id as keyof typeof settingsSections] || '設定' : ''))
  const frame = noteFrame
    ? 'note'
    : projectSettings
      ? 'project-settings'
      : project
        ? 'project'
        : settings
          ? 'settings'
          : 'workspace'
  const tabKey = project ? child || 'overview' : settings ? id || 'overview' : here || 'projects'
  const canShowSide = !noteFrame && !projectSettings
  const failure = syncState.error || d.pending.find((i) => i.error)?.error
  return (
    <>
      <header className="app-header" data-frame={frame} data-area={tabKey}>
        <div className="brand">
          {noteFrame ? (
            <Icon
              label="メモ一覧に戻る"
              onClick={() => {
                const from = new URLSearchParams(hash.split('?')[1]).get('from')
                const parent = note?.parent
                  ? available(d).find(
                      (i) => i.id === note.parent && folderScopeOf(i) === 'note' && i.project === id,
                    )
                  : undefined
                location.hash =
                  !shared && from === 'all'
                    ? '#/notes'
                    : parent
                      ? projectHref(id, folderSuffix('note', parent.id)) +
                        (!shared && from === 'folder-all' ? '?from=all' : '')
                      : projectHref(id, '/notes')
              }}
            >
              <CaretLeft size={22} />
            </Icon>
          ) : projectSettings ? (
            <Icon
              label="プロジェクトに戻る"
              onClick={() => {
                location.hash = projectSettingsBackHref(id, hash)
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
          {project && !noteFrame && !projectSettings ? (
            <ProjectMenu key={hash} project={project} tab={tabKey} path={hash} />
          ) : noteFrame || projectSettings ? (
            <h1 className="frame-title" title={frameTitle}>
              <span className="project-name-text">{frameTitle}</span>
            </h1>
          ) : frameTitle ? (
            <h1 className="frame-title" title={frameTitle}>
              <span className="project-name-text">{frameTitle}</span>
            </h1>
          ) : null}
        </div>
        {project && !noteFrame && !projectSettings && (
          <FrameNav d={d} project={project.id} path={path} />
        )}
        <div className="tools gap-0 justify-end">
          {!noteFrame && !projectSettings && <HeaderSearch d={d} key={hash} />}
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
      <div className={'shell' + (side && !mobile && canShowSide ? ' expanded' : '')}>
        {!mobile && canShowSide && (
          <aside className="workspace-sidebar" inert={!side}>
            <a className="sidebar-brand" href="#/projects">
              <Brand />
            </a>
            <Side d={d} path={path} />
          </aside>
        )}
        {mobile && canShowSide && (
          <Dialog open={side} onOpenChange={toggle}>
            <DialogContent className="drawer" aria-describedby={undefined}>
              <DialogTitle>
                <Brand />
              </DialogTitle>
              <Side d={d} path={path} close={() => toggle(false)} />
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
root.render(<Startup />)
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
} else {
  const openWorkspace = () => {
    root.render(<Startup />)
    start()
      .then(() =>
        root.render(
          <IconContext.Provider value={{ size: 20, 'aria-hidden': true }}>
            <WorkspaceApp />
          </IconContext.Provider>,
        ),
      )
      .catch((error) => {
        // A failed network request, offline storage or temporary server failure is not a logout.
        if (error instanceof Problem && (error.status === 401 || error.status === 403)) {
          root.render(<Login error={error} />)
        } else {
          root.render(
            <div className="plot-startup">
              <Brand size={48} />
              <div className="plot-startup-error">
                <p role="alert">{message(error)}</p>
                <Button onClick={() => location.reload()}>再読み込み</Button>
              </div>
            </div>,
          )
        }
      })
  }
  openWorkspace()
}

window.addEventListener('hashchange', () => {
  if (sharedRoute()?.[0] !== shared?.[0]) location.reload()
})
