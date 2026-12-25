import { Account } from './account'
import { updateSystemFavicon } from './brand'
import { IntegrationSettings } from './integrations'
import { useEffect, useState } from 'react'
import {
  Archive,
  ArrowClockwise,
  ArrowsClockwise,
  CaretRight,
  Check,
  CircleHalf,
  ClockCounterClockwise,
  HardDrive,
  Gear,
  ShieldCheck,
  UserCircle,
} from '@phosphor-icons/react'
import { type Entry } from '../shared/model'
import { BackLink, Button, date, Empty, size } from './ui'
import { session, sync, syncState, isOwner, message, resolveConflict, api, type Data } from './data'

export const sections = {
  appearance: '外観',
  sync: '同期',
  storage: 'ストレージ',
  backup: 'バックアップ',
  account: 'アカウント',
  connections: '連携',
  permissions: '権限',
  audit: '変更履歴',
} as const
const sectionIcons = {
  appearance: CircleHalf,
  sync: ArrowsClockwise,
  storage: HardDrive,
  backup: Archive,
  account: UserCircle,
  connections: Gear,
  permissions: ShieldCheck,
  audit: ClockCounterClockwise,
} satisfies Record<keyof typeof sections, typeof CircleHalf>
const groups: { name: string; keys: (keyof typeof sections)[] }[] = [
  { name: '表示', keys: ['appearance'] },
  { name: 'データ', keys: ['storage', 'sync', 'backup'] },
  { name: 'ワークスペース', keys: ['connections', 'account', 'permissions', 'audit'] },
]
const themes = { system: 'システム設定', light: 'ライト', dark: 'ダーク' }
type Theme = keyof typeof themes
const system = matchMedia('(prefers-color-scheme: dark)')
const getTheme = () => (localStorage.getItem('theme') || 'system') as Theme
export function applyTheme() {
  const theme = getTheme()
  const dark = theme === 'dark' || (theme === 'system' && system.matches)
  document.documentElement.classList.toggle('dark', dark)
  // Browser chrome follows the device scheme independently of Plot’s appearance.
  updateSystemFavicon(system.matches)
}
system.addEventListener('change', applyTheme)
function Conflict({ i, remote }: { i: Entry; remote: Entry }) {
  return (
    <div className="my-5">
      <div className="fieldrow">
        {[i, remote].map((row, j) => (
          <div className="min-w-0" key={j}>
            <h3>{j ? 'サーバー' : 'この端末'}</h3>
            <pre className="whitespace-pre-wrap text-sm">{JSON.stringify(row, null, 2)}</pre>
          </div>
        ))}
      </div>
      <div className="tools mt-5">
        <Button onClick={() => resolveConflict(i, 'copy')}>端末の内容をコピーとして保存</Button>
        <Button
          variant="ghost"
          onClick={() => {
            if (confirm('サーバーの内容を端末の内容で上書きしますか？')) void resolveConflict(i, 'mine')
          }}
        >
          端末の変更を優先
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            if (confirm('未送信の変更を破棄しますか？')) void resolveConflict(i, 'server')
          }}
        >
          端末の変更を破棄
        </Button>
      </div>
    </div>
  )
}
type Log = { action: string; stamp: number; outcome: string; target: string }
function Audit({ d }: { d: Data }) {
  const [rows, set] = useState<Log[]>(),
    [error, show] = useState('')
  useEffect(() => {
    api<Log[]>('audit')
      .then(set)
      .catch((e) => show(message(e)))
  }, [])
  return !rows?.length ? (
    <Empty>{error || (rows ? '変更履歴はありません' : '読み込み中')}</Empty>
  ) : (
    rows.map((x, j) => (
      <div className="line" key={j}>
        <span>
          {d.map.get(x.target)?.name || '項目'}
          <small>
            {x.action}　{x.outcome}
          </small>
        </span>
        <time>{date(x.stamp)}</time>
      </div>
    ))
  )
}
function Backup({ d }: { d: Data }) {
  const [file, set] = useState<File>(),
    [busy, lock] = useState(false),
    [result, show] = useState('')
  async function run(restore: boolean) {
    lock(true)
    show('')
    try {
      if (restore && file) {
        const { restoreArchive } = await import('./backup')
        const n = await restoreArchive(file)
        show(n + '件を端末に復元しました。')
        set(undefined)
      } else {
        const { exportArchive } = await import('./backup')
        await exportArchive(d.all)
      }
    } catch (e) {
      show(
        e instanceof Error && e.name === 'Error'
          ? 'バックアップの形式と内容を確認してください。'
          : message(e),
      )
    } finally {
      lock(false)
    }
  }
  return (
    <div className="space-y-6">
      <p>
        ゴミ箱とファイル本体を含む最大96 MiB。担当者、変更履歴、認証情報は含みません。ZIP
        は暗号化されません。
      </p>
      <Button disabled={busy || !d.all.length} onClick={() => run(false)}>
        ZIP をダウンロード
      </Button>
      <h2>復元</h2>
      <input
        aria-label="バックアップを選択"
        type="file"
        accept=".zip"
        onChange={(e) => set(e.target.files?.[0])}
      />
      {file && (
        <Button
          disabled={busy}
          onClick={() => {
            if (confirm('「' + file.name + '」の全項目をコピーとして追加し、保存先に送信しますか？'))
              void run(true)
          }}
        >
          コピーとして復元
        </Button>
      )}
      {busy && <p role="status">処理中</p>}
      {result && <p role="status">{result}</p>}
    </div>
  )
}
export function Settings({ d, section }: { d: Data; section?: string }) {
  const [theme, set] = useState(getTheme)
  const [used, estimate] = useState<number>()
  useEffect(() => {
    navigator.storage?.estimate().then((x) => estimate(x.usage))
  }, [])
  const role = { owner: '所有者', viewer: '閲覧者', editor: '編集者' }[session.role]
  const storage = {
    local: 'この Mac',
    gas: 'Google Drive（Apps Script）',
    drive: 'Google Drive',
    none: 'Google Drive 未接続',
  }[session.storage]
  const values: Record<string, string> = {
    appearance: themes[theme],
    storage,
    permissions: role,
    sync: d.pending.length ? '未送信 ' + d.pending.length + '件' : d.last ? date(d.last) : '',
  }
  const title = sections[section as keyof typeof sections]
  const provider = location.hash.split('?')[0].split('/')[3]
  const deeper = !!provider && (section === 'connections' || section === 'storage')
  return (
    <div className="narrow">
      <BackLink
        href={deeper ? '#/settings/' + section : title ? '#/settings' : '#/projects'}
        label={deeper ? title + 'に戻る' : title ? '設定に戻る' : 'プロジェクト一覧に戻る'}
      />
      {!title &&
        groups.map((group) => {
          const keys = group.keys.filter((k) => isOwner() || !['audit', 'backup'].includes(k))
          return (
            <section className="settings-group" key={group.name}>
              <h2>{group.name}</h2>
              {keys.map((k) => {
                const SectionIcon = sectionIcons[k]
                return (
                  <a className="line" data-area={k} key={k} href={'#/settings/' + k}>
                    <span className="setting-name">
                      <SectionIcon size={21} aria-hidden="true" />
                      {sections[k]}
                    </span>
                    <span className="tools">
                      {values[k]}
                      <CaretRight aria-hidden="true" />
                    </span>
                  </a>
                )
              })}
            </section>
          )
        })}
      {section === 'appearance' &&
        Object.entries(themes).map(([v, l]) => (
          <button
            className="line"
            key={v}
            aria-pressed={v === theme}
            onClick={() => {
              localStorage.setItem('theme', v)
              applyTheme()
              set(v as Theme)
            }}
          >
            {l}
            {v === theme && <Check />}
          </button>
        ))}
      {section === 'sync' && (
        <>
          <div className="line">
            保存先<span>{storage}</span>
          </div>
          <div className="line">
            最終受信<span>{d.last ? date(d.last) : '記録なし'}</span>
          </div>
          <div className="line">
            未送信 {d.pending.length}件
            <Button variant="secondary" disabled={syncState.busy} onClick={() => sync(true)}>
              <ArrowClockwise />
              {d.pending.length ? '再試行' : '更新'}
            </Button>
          </div>
          {d.pending.map((p) => (
            <div className="my-4" key={p.op}>
              <div className="line">
                {p.data.name}
                <small>{p.conflict ? '競合' : p.error || '送信待ち'}</small>
              </div>
              {p.conflict && d.server.has(p.data.id) && (
                <Conflict i={d.map.get(p.data.id)!} remote={d.server.get(p.data.id)!} />
              )}
            </div>
          ))}
        </>
      )}
      {section === 'storage' && deeper && <IntegrationSettings only="drive" />}
      {section === 'storage' && !deeper && (
        <>
          {session.storage === 'local' ? (
            <div className="line">
              保存先<span>{storage}</span>
            </div>
          ) : (
            <IntegrationSettings only="drive" />
          )}
          <div className="line">
            ファイルの合計（ゴミ箱を含む）
            <span>{size(d.all.reduce((sum, i) => sum + (i.bytes || 0), 0))}</span>
          </div>
          {used !== undefined && (
            <div className="line">
              ブラウザの使用量<span>{size(used)}</span>
            </div>
          )}
        </>
      )}
      {section === 'backup' && isOwner() && <Backup d={d} />}
      {section === 'audit' && isOwner() && <Audit d={d} />}
      {section === 'account' && <Account />}
      {section === 'permissions' && (
        <>
          <div className="line">
            権限<span>{role}</span>
          </div>
          <div className="line">
            外部操作<span>{session.actions ? '許可' : '無効'}</span>
          </div>
        </>
      )}
      {section === 'connections' && <IntegrationSettings />}
    </div>
  )
}
