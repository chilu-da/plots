import { createRoot } from 'react-dom/client'
import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  SidebarSimple,
  Tray,
  ClockCounterClockwise,
  Star,
  Trash,
  House,
  Folder,
  Files as FilesIcon,
  ListChecks,
  NotePencil,
  CloudWarning,
  IconContext,
  CaretRight,
} from '@phosphor-icons/react'
import '@fontsource-variable/noto-sans-jp'
import './style.css'
import { start, useData, session, message, watch, sync, syncState, type Data, isOwner } from './data'
import { Settings, applyTheme } from './settings'
import { BackLink, Button, Empty, Heading, Icon, link, available } from './ui'
import { Dialog, DialogContent, DialogTitle } from './components/ui/dialog'
import { Collection, Overview, Projects, Tasks, sections } from './lists'
import { Files } from './files'
import { Canvas } from './canvas'
import { Connections } from './services'
import { HeaderSearch } from './search'
import { AccountMenu, Login } from './account'
import { Brand } from './brand'

applyTheme()
const nav = { projects: 'プロジェクト', files: 'ファイル', tasks: 'タスク', notes: 'メモ' }
const navIcons = { projects: Folder, files: FilesIcon, tasks: ListChecks, notes: NotePencil }
const tabs = { overview: '概要', files: 'ファイル', tasks: 'タスク', notes: 'メモ', connections: '連携' }
const home = '#/projects'
const pages = [
  ['projects', 'ホーム', House],
  ['inbox', '受信箱', Tray],
  ['star', 'スター', Star],
  ['settings/audit', '変更履歴', ClockCounterClockwise],
  ['trash', 'ゴミ箱', Trash],
] as const
function Side({ d, hash }: { d: Data; hash: string }) {
  return (
    <nav className="side" aria-label="サブメニュー">
      {pages
        .filter(([path]) => isOwner() || path !== 'settings/audit')
        .map(([path, title, I]) => (
          <a
            key={path}
            href={'#/' + path}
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
            <Folder size={19} />
            {i.name}
          </a>
        ))}
    </nav>
  )
}
function Page({ d, hash }: { d: Data; hash: string }) {
  const [path, query] = hash.split('?')
  const selected = new URLSearchParams(query).get('select') || ''
  const [, area, id, tab = 'overview', sub] = path.split('/')
  const p = area === 'p' ? available(d).find((i) => i.id === id && i.kind === 'project') : undefined
  if (area === 'p' && !p)
    return (
      <Empty>
        プロジェクトが見つかりません。<a href="#/projects">一覧に戻る</a>
      </Empty>
    )
  if (area === 'settings') return <Settings d={d} section={id} />
  if (Object.hasOwn(sections, area))
    return (
      <Collection
        d={d}
        which={area as keyof typeof sections}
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
      {p ? (
        <>
          <BackLink href="#/projects" label="プロジェクト一覧に戻る" />
          <Heading title={p.name} />
          <nav className="subnav" aria-label="プロジェクト内">
            {Object.entries(tabs)
              .filter(
                ([v]) =>
                  v !== 'connections' ||
                  isOwner() ||
                  d.all.some((i) => i.kind === 'connection' && i.project === p.id && !i.deleted),
              )
              .map(([v, l]) => (
                <a key={v} href={'#/p/' + id + '/' + v} aria-current={v === tab ? 'page' : undefined}>
                  {l}
                </a>
              ))}
          </nav>
        </>
      ) : (
        ['files', 'tasks'].includes(section) && <Heading title={nav[section as keyof typeof nav]} />
      )}
      {section === 'tasks' ? (
        <Tasks d={d} p={p} selected={selected} />
      ) : section === 'files' ? (
        folderId && !folder ? (
          <Empty>フォルダが見つかりません</Empty>
        ) : (
          <Files d={d} p={p} folder={folder} selected={selected} />
        )
      ) : p ? (
        section === 'notes' ? (
          <Canvas d={d} p={p} selected={selected} />
        ) : section === 'connections' ? (
          <Connections d={d} p={p} />
        ) : (
          <Overview d={d} i={p} />
        )
      ) : (
        <Projects d={d} notes={area === 'notes'} />
      )}
    </>
  )
}
const current = () => location.hash.slice(1) || '/projects'
const narrow = matchMedia('(max-width: 820px)')
function App() {
  const [hash, set] = useState(current),
    [mobile, resize] = useState(narrow.matches),
    [side, toggle] = useState(false)
  const [error, flash] = useState('')
  const d = useData()
  useSyncExternalStore(watch, () => syncState.counter)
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
      window.scrollTo(0, Number(sessionStorage.getItem('scroll:' + hash) || 0))
      if (hash === '/search') document.querySelector<HTMLInputElement>('main input')?.focus()
      if (hash.includes('?select='))
        document.querySelector('main [data-selected=true]')?.scrollIntoView({ block: 'center' })
      else {
        const nav = document.querySelector<HTMLElement>('.topnav')
        const active = nav?.querySelector<HTMLElement>('a[aria-current]')
        if (nav && active) nav.scrollLeft = active.offsetLeft - nav.offsetLeft - 12
      }
    })
    const record = () => sessionStorage.setItem('scroll:' + hash, String(window.scrollY))
    window.addEventListener('scroll', record)
    return () => {
      cancelAnimationFrame(id)
      window.removeEventListener('scroll', record)
    }
  }, [hash, !!d])
  if (!d) return <Empty>読み込み中</Empty>
  const here = hash.split('/')[1]
  const failure = syncState.error || d.pending.find((i) => i.error)?.error
  return (
    <>
      <header>
        <div className="brand">
          <Icon
            label={side ? 'サイドバーを閉じる' : 'サイドバーを開く'}
            aria-expanded={side}
            onClick={() => toggle(!side)}
          >
            <SidebarSimple size={22} />
          </Icon>
          {side && !mobile && (
            <a href={home}>
              <Brand />
            </a>
          )}
        </div>
        <nav className="topnav" aria-label="メイン">
          {Object.entries(nav).map(([path, title]) => {
            const NavIcon = navIcons[path as keyof typeof navIcons]
            return (
              <a
                key={path}
                aria-current={(here === 'p' ? 'projects' : here) === path ? 'page' : undefined}
                href={'#/' + path}
              >
                <NavIcon size={18} aria-hidden="true" />
                {title}
              </a>
            )
          })}
        </nav>
        <div className="tools gap-0 justify-end">
          <HeaderSearch d={d} key={hash} />
          <AccountMenu route={hash} />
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
      <div className={'shell ' + (side && !mobile ? 'expanded' : '')}>
        {!mobile && (
          <aside inert={!side}>
            <Side d={d} hash={hash} />
          </aside>
        )}
        {mobile && (
          <Dialog open={side} onOpenChange={toggle}>
            <DialogContent className="drawer" aria-describedby={undefined}>
              <DialogTitle>
                <Brand />
              </DialogTitle>
              <div onClick={() => toggle(false)}>
                <Side d={d} hash={hash} />
              </div>
            </DialogContent>
          </Dialog>
        )}
        <main tabIndex={-1}>
          {session.role === 'viewer' && <small>閲覧のみ</small>}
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
            <Page key={hash} d={d} hash={hash} />
          )}
        </main>
      </div>
    </>
  )
}
const root = createRoot(document.getElementById('root')!)
root.render(<Empty>読み込み中</Empty>)
start()
  .then(() =>
    root.render(
      <IconContext.Provider value={{ size: 20, 'aria-hidden': true }}>
        <App />
      </IconContext.Provider>,
    ),
  )
  .catch((e) => root.render(<Login error={e} />))
