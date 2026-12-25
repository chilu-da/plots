import { DrivePicker } from './drive-picker'
import { useEffect, useRef, useState } from 'react'
import {
  CaretLeft,
  CaretRight,
  Check,
  Cloud,
  FigmaLogo,
  GearSix,
  GithubLogo,
  GoogleDriveLogo,
  Plus,
  Stack,
} from '@phosphor-icons/react'
import { services, uid, type Entry } from '../shared/model'
import { figmaFileKey } from '../shared/figma'
import type { Resource, ResourcePage, Service } from '../shared/resources'
import { api, Problem, message, save, session } from './data'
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
  const [rows, set] = useState<Resource[]>([]),
    [filter, search] = useState(''),
    [next, page] = useState<string>(),
    [more, loadMore] = useState(''),
    [error, show] = useState(''),
    [busy, loading] = useState(false),
    [saving, saveRow] = useState('')
  const generation = useRef(0),
    savingRef = useRef(false),
    selectionRequest = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => selectionRequest.current?.abort(), [])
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
        (service === 'figma' || more
          ? '?' +
            new URLSearchParams({
              ...(service === 'figma' ? { view: 'works' } : {}),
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
  }, [service, more, connected, session.generation, session.workspace, session.user])
  const alreadyAdded = (row: Resource) =>
    existing.some(
      (i) =>
        i.provider === service &&
        (i.target === row.target ||
          (service === 'figma' &&
            !!figmaFileKey(row.target) &&
            figmaFileKey(i.target) === figmaFileKey(row.target))),
    )
  async function add(row: Resource) {
    if (!service || savingRef.current) return
    if (alreadyAdded(row)) {
      if (service === 'figma') show('この作品は追加済みです。')
      return
    }
    const fileKey = service === 'figma' ? figmaFileKey(row.target) : undefined
    if (service === 'figma' && !fileKey) {
      show('Figmaの作品URLを確認してください。')
      return
    }
    const controller = new AbortController()
    selectionRequest.current = controller
    savingRef.current = true
    saveRow(row.target)
    show('')
    try {
      // Verify current access and use the file's actual name, for URL entry and
      // listed works alike. Project folders are never saved by this picker.
      const selected = fileKey
        ? await api<Resource>('figma-picker/file/' + encodeURIComponent(fileKey), {
            signal: controller.signal,
          })
        : row
      if (controller.signal.aborted) return
      if (fileKey && figmaFileKey(selected.target) !== fileKey)
        throw new Problem('作品の識別情報が一致しません。')
      if (alreadyAdded(selected)) return
      const [i] = await save({
        id: uid(),
        kind: 'connection',
        project: project.id,
        provider: service,
        name: selected.name,
        target: selected.target,
      })
      location.hash = base + '?select=' + i.id
    } catch (e) {
      if (!controller.signal.aborted) show(message(e))
    } finally {
      if (selectionRequest.current === controller) selectionRequest.current = undefined
      savingRef.current = false
      if (!controller.signal.aborted) saveRow('')
    }
  }
  const matches = rows.filter(
    (row) =>
      (row.name + ' ' + row.target + (service === 'figma' ? ' ' + (row.detail || '') : ''))
        .toLowerCase()
        .includes(filter.toLowerCase()) &&
      (service !== 'figma' || !!figmaFileKey(row.target)),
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
      <h2>{service === 'figma' ? 'Figmaの作品' : service ? services[service] : '連携先を追加'}</h2>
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
          <Search
            label={service === 'figma' ? '作品を絞り込む' : '連携先を絞り込む'}
            value={filter}
            change={search}
          />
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
              const used = alreadyAdded(row)
              return (
                <li key={row.target}>
                  <button
                    className="resource-choice"
                    type="button"
                    disabled={!!saving || used}
                    onClick={() => void add(row)}
                    aria-label={row.name + (used ? '（追加済み）' : 'を追加')}
                  >
                    <span>
                      <strong>{row.name}</strong>
                      {row.detail && <small>{row.detail}</small>}
                    </span>
                    {used ? <Check /> : <Plus />}
                  </button>
                </li>
              )
            })}
          </ul>
          {busy && <p role="status">連携先を読み込み中</p>}
          {error && <p role="alert">{error}</p>}
          {!busy && !error && !matches.length && (
            <p>
              {service === 'figma'
                ? filter
                  ? '表示中の一覧に一致する作品はありません。'
                  : next
                    ? 'この範囲に作品はありません。'
                    : '追加できる作品はありません。'
                : filter
                  ? '一致する連携先はありません。'
                  : '追加できる連携先はありません。'}
            </p>
          )}
          {next && (
            <Button variant="secondary" disabled={busy} onClick={() => loadMore(next)}>
              {service === 'figma' ? '次の作品を表示' : '次の候補を表示'}
            </Button>
          )}
          {service === 'figma' && (
            <details className="mt-4">
              <summary className="cursor-pointer">作品URLで追加</summary>
              <form
                className="mt-3 flex flex-wrap items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  const target = figmaLink.trim()
                  if (!figmaFileKey(target)) {
                    show('Figmaの作品URLを確認してください。')
                    return
                  }
                  void add({ name: '', target })
                }}
              >
                <label className="min-w-0 flex-1">
                  <span className="mb-2 block">Figmaの作品URL</span>
                  <Input
                    aria-label="Figmaの作品URL"
                    type="url"
                    value={figmaLink}
                    onChange={(e) => setFigmaLink(e.target.value)}
                    required
                  />
                </label>
                <Button type="submit" disabled={!!saving} variant="secondary">
                  追加
                </Button>
              </form>
            </details>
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
