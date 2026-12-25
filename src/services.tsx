import { projectHref } from './shared-route'
import { useEffect, useState } from 'react'
import {
  ArrowClockwise,
  ArrowSquareOut,
  FilePlus,
  CaretRight,
  GearSix,
  LinkBreak,
  NotePencil,
  Plus,
} from '@phosphor-icons/react'
import { services, uid, driveFileURL, linkedDriveFile, type Entry } from '../shared/model'
import { match, type Remote } from '../shared/service'
import type { Service, ServiceDetail } from '../shared/resources'
import { api, Problem, type Data, session, isOwner, post, message, save } from './data'
import { available, Button, Form, date, link } from './ui'
import { DetailPane } from './side-detail'
import { providerIcons, ResourcePicker, settingsURL } from './resource-picker'
import './resource-style.css'
import { clearRemoteCache } from './remote-cache'
import { DrivePreview } from './drive-preview'
import { FigmaViewer } from './figma-viewer'

const githubKinds = ['PR', 'Issue', 'ブランチ', 'コミット']
const rowKey = (r: Remote) => r.id || r.sha || r.label
function groupId(r: Remote) {
  return r.type === 'ブランチ' ? r.label : rowKey(r)
}
function ReadDetails({
  i,
  row,
  deploys,
  onMerge,
  onAccessLost,
}: {
  i: Entry
  row: Remote
  deploys: Remote[]
  onMerge: (row: Remote) => void
  onAccessLost: (error: string) => void
}) {
  const [data, set] = useState<ServiceDetail>(),
    [error, show] = useState('')
  const ref = groupId(row)
  useEffect(() => {
    const ctrl = new AbortController()
    set(undefined)
    show('')
    if (i.provider === 'github')
      api<ServiceDetail>(
        'services/' + i.id + '/detail?' + new URLSearchParams({ kind: row.type, ref }),
        { signal: ctrl.signal },
      )
        .then((x) => {
          if (!ctrl.signal.aborted) set(x)
        })
        .catch((e) => {
          if (ctrl.signal.aborted) return
          if (e instanceof Problem && [401, 403, 409, 412].includes(e.status)) onAccessLost(message(e))
          else show(message(e))
        })
    return () => ctrl.abort()
  }, [i.id, i.provider, i.version, row.type, ref, session.generation, session.workspace, session.user])
  const { preview, production } = match(row, deploys)
  return (
    <>
      <p className="resource-hint">{row.type}</p>
      <h3>{data?.title || row.label}</h3>
      {row.date && <p>{date(Date.parse(row.date))}</p>}
      {i.provider === 'github' && !data && !error && <p role="status">詳細を読み込み中</p>}
      {error && <p role="alert">{error}</p>}
      {row.state && <p>{row.state}</p>}
      <dl className="resource-facts">
        {data?.facts
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
      </dl>
      {data?.body && <p className="resource-body">{data.body}</p>}
      {!!data?.files?.length && (
        <>
          <h4>変更ファイル</h4>
          <ul>
            {data.files.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </>
      )}
      {(data?.checks || row.checks) && <p>{data?.checks || row.checks}</p>}
      {data?.action === 'merge' && session.actions && data.sha && data.base && (
        <Button
          variant="secondary"
          onClick={() =>
            onMerge({ ...row, sha: data.sha, base: data.base, action: 'merge', checks: data.checks })
          }
        >
          マージを確認
        </Button>
      )}
      {preview?.url && preview.state === 'success' && (
        <a className="underline" href={preview.url} target="_blank" rel="noreferrer">
          デプロイ先を開く <ArrowSquareOut />
        </a>
      )}
      {production?.state === 'success' && <p>本番デプロイ成功</p>}
    </>
  )
}
export function Connections({ d, p }: { d: Data; p: Entry }) {
  const connections = available(d).filter((i) => i.project === p.id && i.kind === 'connection')
  const base = projectHref(p.id, '/connections')
  const q = new URLSearchParams(location.hash.split('?')[1])
  const current = connections.find((i) => i.id === q.get('select')) || connections[0]
  const id = current?.id
  const selectedKind =
    current?.provider === 'github'
      ? githubKinds.find((g) => g === q.get('group')) || githubKinds[0]
      : undefined
  const remote = current?.provider && session.connections.includes(current.provider) && isOwner()
  const depIds = connections
    .filter((i) => i.provider === 'pages' && i.id !== id)
    .map((i) => i.id)
    .join(',')
  const [loaded, set] = useState<{ key: string; rows: Remote[] }>(),
    [deploys, otherDeploy] = useState<Remote[]>([]),
    [error, show] = useState(''),
    [version, refresh] = useState(0)
  const [action, ask] = useState<{ row: Remote; i: Entry; op: string }>(),
    [remove, unlink] = useState<Entry>()
  const [saved, note] = useState(''),
    [saving, submit] = useState(false)
  const pending = d.pending.some((op) => op.data.id === id)
  const adding = q.has('add')
  const requestKey = JSON.stringify([
    session.generation,
    session.workspace,
    session.user,
    session.role,
    id,
    current?.target,
    current?.version,
    selectedKind,
    version,
    !!remote,
    pending,
    adding,
  ])
  const all = loaded?.key === requestKey ? loaded.rows : undefined
  useEffect(() => {
    const ctrl = new AbortController()
    set(undefined)
    show('')
    note('')
    if (
      !id ||
      !remote ||
      pending ||
      adding ||
      (current?.provider === 'figma' &&
        !current.target?.startsWith('https://www.figma.com/files/project/'))
    )
      return
    api<Remote[]>('services/' + id, {
      method: 'POST',
      body: JSON.stringify({ kind: selectedKind }),
      headers: { 'Content-Type': 'application/json' },
      signal: ctrl.signal,
    })
      .then((rows) => {
        if (!ctrl.signal.aborted) set({ key: requestKey, rows })
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) show(message(e))
      })
    return () => ctrl.abort()
  }, [requestKey])
  // Pages metadata is needed for an actual selected PR or commit only.
  const wantDeploys =
    (selectedKind === 'PR' || selectedKind === 'コミット') &&
    !!all?.some((r) => r.type === selectedKind && !!r.sha && groupId(r) === q.get('detail'))
  useEffect(() => {
    const ctrl = new AbortController()
    otherDeploy([])
    if (
      !id ||
      !remote ||
      pending ||
      adding ||
      !wantDeploys ||
      !session.connections.includes('pages') ||
      !depIds
    )
      return
    void Promise.all(
      depIds
        .split(',')
        .slice(0, 4)
        .map((x) =>
          api<Remote[]>('services/' + x, {
            method: 'POST',
            body: '{}',
            headers: { 'Content-Type': 'application/json' },
            signal: ctrl.signal,
          }).catch(() => []),
        ),
    ).then((arr) => {
      if (!ctrl.signal.aborted) otherDeploy(arr.flat())
    })
    return () => ctrl.abort()
  }, [requestKey, depIds, wantDeploys])
  if (q.has('add') && isOwner()) {
    const service = q.get('add') || ''
    return (
      <ResourcePicker
        key={JSON.stringify([
          service,
          session.generation,
          session.workspace,
          session.user,
          session.role,
          session.connections,
        ])}
        base={base}
        project={p}
        existing={connections}
        service={Object.hasOwn(services, service) ? (service as Service) : undefined}
      />
    )
  }
  const groups =
    current?.provider === 'github' ? githubKinds : [...new Set((all || []).map((r) => r.type))]
  const group = groups.find((g) => g === q.get('group')) || groups[0]
  const rows = (all || []).filter((r) => r.type === group)
  const selected = rows.find((r) => groupId(r) === q.get('detail'))
  const href = (group: string, detail?: string) =>
    base + '?' + new URLSearchParams({ select: id || '', group, ...(detail ? { detail } : {}) })
  async function addNote(r: Remote) {
    if (!r.url || saving) return
    submit(true)
    show('')
    try {
      await save({
        kind: 'note',
        project: p.id,
        id: uid(),
        name: r.label.slice(0, 255),
        noteFormat: 'markdown',
        noteContent: r.url,
      })
      note('メモに追加しました。')
    } catch (e) {
      show(message(e))
    } finally {
      submit(false)
    }
  }
  const foundFile =
    current?.provider === 'drive' &&
    available(d).find((i) => linkedDriveFile(i) && i.project === p.id && i.target === current.target)
  async function addDriveFile(r: Remote) {
    if (current?.provider !== 'drive' || !current.target || r.type !== 'ファイル' || saving || foundFile)
      return
    submit(true)
    show('')
    try {
      const [i] = await save({
        kind: 'file',
        project: p.id,
        id: uid(),
        name: r.label.slice(0, 255),
        provider: 'drive',
        target: current.target,
        url: driveFileURL(current.target),
      })
      location.hash = link(i)
    } catch (e) {
      show(message(e))
    } finally {
      submit(false)
    }
  }
  return (
    <div className={'split-view' + (selected ? ' has-detail' : '')}>
      <div className="split-primary">
        <div className="resource-heading">
          <h2>連携先</h2>
          {isOwner() && (
            <Button asChild>
              <a href={base + '?add=1'}>
                <Plus />
                連携先を追加
              </a>
            </Button>
          )}
        </div>
        {!connections.length && <p>連携先はまだありません。</p>}
        {!!connections.length && (
          <nav aria-label="連携先" className="resource-strip">
            {connections.map((i) => {
              const I = providerIcons[i.provider!]
              return (
                <a
                  href={base + '?select=' + i.id}
                  key={i.id}
                  aria-current={i.id === id ? 'page' : undefined}
                  className={'accent-' + i.provider}
                >
                  <I />
                  {i.name}
                </a>
              )
            })}
          </nav>
        )}
        {current && (
          <>
            <div className="resource-heading">
              <h3>{current.name}</h3>
              {remote &&
                (current.provider !== 'figma' ||
                  current.target?.startsWith('https://www.figma.com/files/project/')) && (
                  <Button
                    variant="ghost"
                    aria-label="連携先を更新"
                    onClick={() => refresh((v) => v + 1)}
                  >
                    <ArrowClockwise />
                  </Button>
                )}
              {isOwner() && (
                <Button
                  variant="ghost"
                  aria-label={current.name + 'をこのプロジェクトから外す'}
                  onClick={() => unlink(current)}
                >
                  <LinkBreak />
                  連携先から外す
                </Button>
              )}
            </div>
            {!remote ? (
              isOwner() ? (
                <div className="resource-empty">
                  <p>{services[current.provider!]}は未接続です。</p>
                  <a href={settingsURL(current.provider!)}>
                    <GearSix />
                    接続設定を開く
                  </a>
                </div>
              ) : (
                <p>連携先の内容はワークスペース所有者が確認できます。</p>
              )
            ) : (
              <>
                {current.provider === 'figma' ? (
                  pending ? (
                    <p role="status">連携先を保存中</p>
                  ) : (
                    <FigmaViewer key={current.id} connection={current} rows={all} />
                  )
                ) : (
                  <>
                    {groups.length > 0 && (
                      <nav aria-label="連携先の項目" className="resource-strip">
                        {groups.map((g) => (
                          <a key={g} aria-current={group === g ? 'page' : undefined} href={href(g)}>
                            {g}
                          </a>
                        ))}
                      </nav>
                    )}
                    {!all && !error && <p role="status">連携先を読み込み中</p>}
                    {all && !rows.length && <p>{group || '項目'}はありません。</p>}
                    <ul className="resource-list">
                      {rows.map((r) => (
                        <li key={groupId(r)}>
                          <a
                            className="resource-choice"
                            href={href(r.type, groupId(r))}
                            aria-current={r === selected ? 'true' : undefined}
                          >
                            <span>
                              <strong>{r.label.split('\n')[0]}</strong>
                              <small>
                                {[r.state, r.date && date(Date.parse(r.date))]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </small>
                            </span>
                            <CaretRight />
                          </a>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        {error && !all && (
          <Button variant="secondary" onClick={() => refresh((v) => v + 1)}>
            再読み込み
          </Button>
        )}
      </div>
      {current && current.provider !== 'figma' && selected && (
        <DetailPane
          title={current.name}
          onClose={() => {
            location.hash = href(group)
          }}
        >
          <ReadDetails
            key={current.id + ':' + groupId(selected) + ':' + version}
            i={current}
            row={selected}
            deploys={deploys}
            onMerge={(row) => ask({ row, i: current, op: uid() })}
            onAccessLost={(err) => {
              set(undefined)
              otherDeploy([])
              show(err)
            }}
          />
          {remote && current.provider === 'drive' && selected.type === 'ファイル' && (
            <DrivePreview
              key={current.id + ':' + current.version}
              id={current.id}
              name={selected.label}
            />
          )}
          {isOwner() &&
            current.provider === 'drive' &&
            selected.type === 'ファイル' &&
            (foundFile ? (
              <Button asChild variant="secondary">
                <a href={link(foundFile)}>
                  <FilePlus />
                  ファイルを表示
                </a>
              </Button>
            ) : (
              <Button variant="secondary" disabled={saving} onClick={() => void addDriveFile(selected)}>
                <FilePlus />
                ファイルに追加
              </Button>
            ))}
          {isOwner() && selected.url && (
            <Button variant="secondary" disabled={saving} onClick={() => void addNote(selected)}>
              <NotePencil />
              メモに追加
            </Button>
          )}
          {saved && <p role="status">{saved}</p>}
          {selected.action === 'retry' && session.actions && (
            <Button variant="secondary" onClick={() => ask({ row: selected, i: current, op: uid() })}>
              再デプロイを確認
            </Button>
          )}
        </DetailPane>
      )}
      {remove && (
        <Form
          title="連携先を外す"
          action="外す"
          close={() => unlink(undefined)}
          submit={async () => {
            await save({ ...remove, deleted: true })
            location.hash = base
          }}
        >
          <p>
            {remove.name}を「{p.name}」から外します。外部サービスのデータは削除されません。
          </p>
        </Form>
      )}
      {action && (
        <Form
          title={action.row.action === 'merge' ? 'マージの確認' : '再デプロイの確認'}
          action={action.row.action === 'merge' ? 'マージする' : '再デプロイする'}
          close={() => ask(undefined)}
          submit={async () => {
            const { row, i, op } = action
            await post('services/' + i.id + '/execute', {
              op,
              version: i.version,
              id: row.id,
              action: row.action,
              sha: row.sha,
              base: row.base || row.environment,
              checks: row.checks || '',
              confirmed: true,
            })
            clearRemoteCache()
            refresh((v) => v + 1)
          }}
        >
          <p>
            {action.i.target}　{action.row.label}
          </p>
          <p>
            {action.row.branch} → {action.row.base || action.row.environment}
          </p>
          <p>{action.row.sha}</p>
          <p>{action.row.checks}</p>
        </Form>
      )}
    </div>
  )
}
