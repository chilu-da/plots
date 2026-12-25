import { DrivePicker } from './drive-picker'
import { useEffect, useRef, useState } from 'react'
import {
  CaretLeft,
  CaretRight,
  Check,
  Cloud,
  FigmaLogo,
  GearSix,
  Folder,
  GithubLogo,
  GoogleDriveLogo,
  Plus,
  Stack,
} from '@phosphor-icons/react'
import { services, uid, validService, type Entry } from '../shared/model'
import type { Resource, ResourcePage, Service } from '../shared/resources'
import { api, message, save, session } from './data'
import { Button, Search, Input } from './ui'

export const providerIcons = {
  github: GithubLogo,
  figma: FigmaLogo,
  drive: GoogleDriveLogo,
  pages: Stack,
  worker: Cloud,
}
export const settingsURL = (p: Service) =>
  '#/settings/connections/' + (p === 'pages' || p === 'worker' ? 'cloudflare' : p)
export function ResourcePicker({
  project,
  existing,
  base,
  service,
}: {
  project: Entry
  existing: Entry[]
  base: string
  service?: Service
}) {
  const [figmaLink, setFigmaLink] = useState('')
  const [figmaFolder, setFigmaFolder] = useState<Resource>()
  const [rows, set] = useState<Resource[]>([]),
    [filter, search] = useState(''),
    [next, page] = useState<string>(),
    [more, loadMore] = useState(''),
    [error, show] = useState(''),
    [busy, loading] = useState(false),
    [saving, saveRow] = useState('')
  const generation = useRef(0),
    savingRef = useRef(false)
  const connected = service && session.connections.includes(service)
  useEffect(() => {
    const order = ++generation.current
    show('')
    if (!more) {
      set([])
      page(undefined)
    }
    if (!service || !connected) {
      loading(false)
      return
    }
    const controller = new AbortController()
    loading(true)
    api<ResourcePage>(
      'resources/' +
        service +
        (figmaFolder || more
          ? '?' +
            new URLSearchParams({
              ...(figmaFolder ? { folder: figmaFolder.target.split('/').at(-1)! } : {}),
              ...(more ? { cursor: more } : {}),
            }).toString()
          : ''),
      { signal: controller.signal },
    )
      .then((data) => {
        if (!controller.signal.aborted && order === generation.current) {
          set((old) => [
            ...new Map([...(more ? old : []), ...data.items].map((row) => [row.target, row])).values(),
          ])
          page(data.next)
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted && order === generation.current) {
          // A failed authorization or page read must not leave prior candidates visible.
          set([])
          page(undefined)
          show(message(e))
        }
      })
      .finally(() => {
        if (order === generation.current) loading(false)
      })
    return () => controller.abort()
  }, [service, more, connected, figmaFolder, session.generation, session.workspace, session.user])
  const alreadyAdded = (row: Resource) =>
    existing.some(
      (i) =>
        i.provider === service &&
        (i.target === row.target ||
          (service === 'figma' &&
            i.target &&
            !i.target.includes('/files/project/') &&
            new URL(i.target).pathname.split('/')[2] === new URL(row.target).pathname.split('/')[2])),
    )
  async function add(row: Resource) {
    if (
      !service ||
      (service === 'figma' && row.target.includes('/files/project/')) ||
      savingRef.current ||
      alreadyAdded(row)
    )
      return
    savingRef.current = true
    saveRow(row.target)
    show('')
    try {
      const [i] = await save({
        id: uid(),
        kind: 'connection',
        project: project.id,
        provider: service,
        name: row.name,
        target: row.target,
      })
      location.hash = base + '?select=' + i.id
    } catch (e) {
      show(message(e))
    } finally {
      savingRef.current = false
      saveRow('')
    }
  }
  const matches = rows.filter((row) =>
    (row.name + ' ' + row.target).toLowerCase().includes(filter.toLowerCase()),
  )
  return (
    <section className="resource-editor">
      <a
        className="back"
        href={base + (service ? '?add=1' : '')}
        aria-label={service ? 'サービスの選択に戻る' : '連携先に戻る'}
      >
        <CaretLeft />
      </a>
      <h2>{service ? services[service] : '連携先を追加'}</h2>
      {!service ? (
        <div className="resource-list">
          {(Object.keys(services) as Service[]).map((key) => {
            const I = providerIcons[key]
            return (
              <a className={'resource-choice accent-' + key} key={key} href={base + '?add=' + key}>
                <I />
                <span>{services[key]}</span>
                <CaretRight />
              </a>
            )
          })}
        </div>
      ) : !connected ? (
        <div className="resource-empty">
          <p>{services[service]}は未接続です。</p>
          <Button asChild variant="secondary">
            <a href={settingsURL(service)}>
              <GearSix />
              接続設定を開く
            </a>
          </Button>
        </div>
      ) : (
        <>
          {service === 'figma' && (
            <form
              className="flex gap-2 items-center"
              onSubmit={(e) => {
                e.preventDefault()
                const target = figmaLink.trim()
                if (
                  !validService('figma', target) ||
                  !/^https:\/\/(www\.)?figma\.com\/(file|design|board|proto)\//.test(target)
                ) {
                  show('FigmaのファイルURLを確認してください。')
                  return
                }
                const url = new URL(target)
                let name = url.pathname.split('/')[3] || 'Figmaファイル'
                try {
                  name = decodeURIComponent(name)
                } catch {}
                name = name.slice(0, 255)
                void add({
                  name,
                  target: url.origin + '/' + url.pathname.split('/').slice(1, 4).join('/'),
                })
              }}
            >
              <Input
                aria-label="FigmaファイルURL"
                placeholder="FigmaファイルURL"
                type="url"
                value={figmaLink}
                onChange={(e) => setFigmaLink(e.target.value)}
                required
              />
              <Button type="submit" disabled={!!saving} variant="secondary">
                追加
              </Button>
            </form>
          )}
          {service === 'figma' && figmaFolder && (
            <div className="tools">
              <Button
                variant="ghost"
                onClick={() => {
                  setFigmaFolder(undefined)
                  loadMore('')
                  search('')
                }}
              >
                <CaretLeft />
                {figmaFolder.name}
              </Button>
            </div>
          )}
          <Search label="連携先を絞り込む" value={filter} change={search} />
          {service === 'drive' && session.storage !== 'gas' && <DrivePicker add={add} />}
          {service === 'drive' && (
            <p className="resource-hint">
              {session.storage === 'gas'
                ? 'Plot専用フォルダへ同期した記録です。'
                : 'Plotで作成したファイルと、Plotに許可したファイルを表示します。'}
            </p>
          )}
          <ul className="resource-list">
            {matches.map((row) => {
              const folder = service === 'figma' && row.target.includes('/files/project/')
              const used = !folder && alreadyAdded(row)
              return (
                <li key={row.target}>
                  <button
                    className="resource-choice"
                    type="button"
                    disabled={!!saving || used}
                    onClick={() => {
                      if (folder) {
                        setFigmaFolder(row)
                        loadMore('')
                        search('')
                      } else void add(row)
                    }}
                    aria-label={row.name + (folder ? 'を開く' : used ? '（追加済み）' : 'を追加')}
                  >
                    {folder && <Folder />}
                    <span>
                      <strong>{row.name}</strong>
                      {row.detail && <small>{row.detail}</small>}
                    </span>
                    {folder ? <CaretRight /> : used ? <Check /> : <Plus />}
                  </button>
                </li>
              )
            })}
          </ul>
          {busy && <p role="status">連携先を読み込み中</p>}
          {error && <p role="alert">{error}</p>}
          {!busy && !error && !matches.length && (
            <p>{filter ? '一致する連携先はありません。' : '追加できる連携先はありません。'}</p>
          )}
          {next && (
            <Button variant="secondary" disabled={busy} onClick={() => loadMore(next)}>
              次の候補を表示
            </Button>
          )}
          {error && (
            <a href={settingsURL(service)} className="underline">
              接続設定を開く
            </a>
          )}
        </>
      )}
    </section>
  )
}
