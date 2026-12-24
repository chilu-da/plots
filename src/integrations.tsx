import { useEffect, useRef, useState } from 'react'
import {
  ArrowClockwise,
  ArrowSquareOut,
  GearSix,
  CaretRight,
  CheckCircle,
  Cloud,
  FigmaLogo,
  GithubLogo,
  GoogleDriveLogo,
  Plugs,
  WarningCircle,
} from '@phosphor-icons/react'
import { api, isOwner, message, post, session } from './data'
import { clearRemoteCache } from './remote-cache'
import { Button } from './ui'
export const integrationNames = {
  github: 'GitHub',
  figma: 'Figma',
  cloudflare: 'Cloudflare',
  drive: 'Google Drive',
}
type Provider = keyof typeof integrationNames
export type Connection = {
  provider: Provider
  ready: boolean
  connected: boolean
  mode?: 'gas'
  gasChecked?: number
  gasSuccess?: number
  oauthReady?: boolean
  paused?: boolean
  access?: 'public-read'
  selectionSetup?: 'figma-projects'
  restriction?: 'local' | 'personal'
}
const serviceIcons = { github: GithubLogo, figma: FigmaLogo, cloudflare: Cloud, drive: GoogleDriveLogo }
const setup = {
  github: {
    url: 'https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app',
    name: 'GitHub App の登録方法',
    instruction: 'GitHub App の Setup URL に次の URL を登録します。',
    variables: 'GITHUB_APP_SLUG、GITHUB_APP_ID、GITHUB_APP_PRIVATE_KEY、GITHUB_INSTALL_ACCOUNT',
  },
  figma: {
    url: 'https://developers.figma.com/docs/rest-api/oauth-apps/',
    name: 'Figma のアプリ登録方法',
    instruction:
      'Figma の OAuth アプリに次のリダイレクト URL と file_content:read を登録します。プロジェクトを選ぶには folder_metadata:read、チーム内で一覧表示する場合は private OAuth と folders:read が必要です。',
    variables: 'FIGMA_CLIENT_ID、FIGMA_CLIENT_SECRET、FIGMA_PROJECT_IDS または FIGMA_TEAM_IDS',
  },
  cloudflare: {
    url: 'https://developers.cloudflare.com/fundamentals/oauth/',
    name: 'Cloudflare のアプリ登録方法',
    instruction: 'Cloudflare の OAuth クライアントに次のリダイレクト URL を設定します。',
    variables: 'CLOUDFLARE_OAUTH_ACCOUNT、CLOUDFLARE_OAUTH_CLIENT_ID、CLOUDFLARE_OAUTH_CLIENT_SECRET',
  },
  drive: {
    url: 'https://developers.google.com/workspace/drive/api/quickstart/js',
    name: 'Google Drive API の設定方法',
    instruction:
      'Google Cloud で Drive API を有効にし、ウェブアプリ用の OAuth クライアントに次のリダイレクト URL を登録します。',
    variables:
      'DRIVE_CLIENT_ID、DRIVE_CLIENT_SECRET、DRIVE_TIER（standard）。既存ファイルの選択には DRIVE_PICKER_API_KEY、DRIVE_PROJECT_NUMBER',
  },
} as const

function Setup({ item, retry, busy }: { item: Connection; retry: () => Promise<void>; busy: boolean }) {
  const p = item.provider
  const details = setup[p]
  const repo = 'https://github.com/chilu-da/plots/blob/main/docs/cloud.md'
  return (
    <section aria-label={integrationNames[p] + ' の接続設定'} className="space-y-3">
      {item.restriction === 'local' ? (
        <>
          <p>ローカル版は外部サービスに接続しません。接続するにはクラウド版を開いてください。</p>
          <Button asChild variant="secondary">
            <a
              href="https://plot.chilu.workers.dev/#/settings/connections"
              target="_blank"
              rel="noreferrer"
            >
              クラウド版を開く <ArrowSquareOut aria-hidden="true" />
            </a>
          </Button>
        </>
      ) : item.restriction === 'personal' ? (
        <p>GitHub App との接続は、アプリに登録されたワークスペースでのみ利用できます。</p>
      ) : (
        <>
          <p>Plot の運営者による初期設定が必要です。</p>
          <ol className="list-decimal space-y-3 ps-5">
            <li>
              {details.instruction}
              <code className="block break-all text-sm mt-1">
                {location.origin}/api/integrations/{p}/callback
              </code>
              <a className="underline" href={details.url} target="_blank" rel="noreferrer">
                {details.name}
              </a>
            </li>
            <li>
              Plot を配信する Worker に、次の設定を登録します。
              <code className="block break-all text-sm mt-1">{details.variables}</code>
              <a className="underline" href={repo + '#接続ごとの条件'} target="_blank" rel="noreferrer">
                共通の暗号化キーとサービス別の設定
              </a>
            </li>
          </ol>
          <Button variant="secondary" onClick={() => void retry()} disabled={busy}>
            <ArrowClockwise aria-hidden="true" />
            {busy ? '確認中' : '設定を再確認'}
          </Button>
        </>
      )}
    </section>
  )
}
function stateText(p: Connection) {
  if (p.mode === 'gas')
    return p.paused
      ? '同期を停止中'
      : p.gasSuccess
        ? '最終同期：' + new Date(p.gasSuccess).toLocaleString('ja-JP')
        : p.gasChecked
          ? '接続済み・初回の自動同期待ち'
          : 'Apps Script の初回接続待ち'
  if (p.restriction === 'local') return 'クラウド版のみ'
  if (p.restriction === 'personal') return 'このワークスペースでは利用不可'
  return p.ready ? (p.connected ? '接続済み' : '未接続') : p.connected ? '設定を確認' : '初期設定が必要'
}
export function IntegrationSettings({ only }: { only?: Provider }) {
  const [items, set] = useState<Connection[]>()
  const [busy, setBusy] = useState(false)
  const parts = location.hash.split('?')[0].split('/')
  const deep = parts[3]
  const visibleProvider =
    only || (deep && Object.hasOwn(integrationNames, deep) ? (deep as Provider) : undefined)
  const parentSection = parts[2] === 'storage' ? 'storage' : 'connections'
  const isDetail = !!deep
  const guide = items?.find(
    (i) => i.provider === visibleProvider && !i.ready && i.mode !== 'gas' && isDetail,
  )
  const route = (p: Provider) => '#/settings/' + parentSection + '/' + p
  const [notice, setNotice] = useState('')
  const running = useRef(false)
  const query = new URLSearchParams(location.hash.split('?')[1])
  const status = query.get('status')
  const selected = query.get('provider')
  const [error, show] = useState(
    status === 'failed'
      ? '接続できませんでした。選択したアカウントと連携先の設定を確認してください。'
      : '',
  )
  async function reload() {
    const [rows, current] = await Promise.all([
      api<Connection[]>('integrations'),
      api<typeof session>('session'),
    ])
    Object.assign(session, current)
    set(rows)
    return rows
  }
  useEffect(() => {
    reload().catch((e) => show(message(e)))
  }, [])
  useEffect(() => {
    if (items && selected && Object.hasOwn(integrationNames, selected)) {
      document.getElementById('connect-' + selected)?.focus({ preventScroll: false })
    }
  }, [!!items, selected])
  async function run(fn: () => Promise<void>) {
    if (running.current) return
    running.current = true
    setBusy(true)
    show('')
    setNotice('')
    try {
      await fn()
    } catch (e) {
      show(message(e))
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  function connect(p: Connection) {
    return run(async () => {
      const response = await post<{ url?: string }>('integrations/' + p.provider, { action: 'connect' })
      if (response.url) {
        location.assign(response.url)
        return
      }
      clearRemoteCache()
      await reload()
    })
  }
  function disconnect(p: Connection) {
    if (!confirm(integrationNames[p.provider] + ' との接続を解除しますか？')) return
    void run(async () => {
      await post('integrations/' + p.provider, { action: 'disconnect' })
      clearRemoteCache()
      await reload()
    })
  }
  async function recheck() {
    await run(async () => {
      const rows = await reload()
      const item = rows.find((p) => p.provider === guide?.provider)
      if (item && !item.ready)
        setNotice(integrationNames[item.provider] + ' の初期設定はまだ完了していません。')
    })
    // Return errors to the settings row, not behind a dialog.
  }
  return (
    <>
      {items
        ?.filter((p) => !visibleProvider || p.provider === visibleProvider)
        .map((p) => {
          const ServiceIcon = serviceIcons[p.provider]
          const StateIcon = p.ready ? (p.connected ? CheckCircle : Plugs) : WarningCircle
          const stateColor = p.ready
            ? p.connected
              ? 'var(--success)'
              : 'var(--info)'
            : 'var(--warning)'
          const name = integrationNames[p.provider]
          return (
            <div className="line flex-wrap gap-y-2 py-3" key={p.provider}>
              <div className="flex min-w-0 items-center gap-3">
                <ServiceIcon size={23} aria-hidden="true" />
                <div>
                  {name}
                  <small className="flex! items-center gap-1.5">
                    <StateIcon
                      size={14}
                      weight="fill"
                      style={{ color: stateColor }}
                      aria-hidden="true"
                    />
                    {stateText(p)}
                    {p.access === 'public-read' ? ' · 公開リポジトリの読み取り' : ''}
                  </small>
                </div>
              </div>
              {isOwner() && (
                <div className="tools flex-wrap">
                  {!isDetail ? (
                    <Button asChild variant="secondary">
                      <a
                        id={'connect-' + p.provider}
                        href={route(p.provider)}
                        aria-label={name + ' の接続設定'}
                      >
                        <GearSix />
                        接続設定
                        <CaretRight />
                      </a>
                    </Button>
                  ) : p.mode === 'gas' ? (
                    <>
                      <span>Apps Script · Plot専用フォルダ</span>
                      <span>
                        1ファイル・同期用保存容量 各256 MiBまで、5分ごとに分割同期（Apps
                        Scriptの更新が必要）
                      </span>
                      {p.gasChecked ? (
                        <Button
                          variant="secondary"
                          disabled={busy}
                          onClick={() =>
                            run(async () => {
                              await post('gas-preference', { paused: !p.paused })
                              await reload()
                            })
                          }
                        >
                          {p.paused ? '同期を再開' : '同期を停止'}
                        </Button>
                      ) : null}
                      <Button
                        variant="ghost"
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            await reload()
                          })
                        }
                      >
                        状態を更新
                      </Button>
                      {p.oauthReady && (
                        <Button variant="secondary" disabled={busy} onClick={() => connect(p)}>
                          OAuth で接続
                        </Button>
                      )}
                    </>
                  ) : p.ready ? (
                    <>
                      <Button
                        id={'connect-' + p.provider}
                        aria-label={name + (p.connected ? ' に再接続' : ' と連携する')}
                        variant="secondary"
                        disabled={busy}
                        onClick={() => connect(p)}
                      >
                        <Plugs aria-hidden="true" />
                        {p.connected ? '再接続' : '連携する'}
                      </Button>
                      {p.connected && (
                        <Button
                          variant="ghost"
                          disabled={busy}
                          aria-label={name + ' との連携を解除'}
                          onClick={() => disconnect(p)}
                        >
                          解除
                        </Button>
                      )}
                    </>
                  ) : null}
                </div>
              )}
            </div>
          )
        })}
      {items && !isOwner() && (
        <p className="mt-3 text-sm">接続の変更はワークスペースの所有者が行えます。</p>
      )}
      {!items && !error && <p role="status">接続状況を読み込み中</p>}
      {error && <p role="alert">{error}</p>}
      {error && !items && (
        <Button
          variant="secondary"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await reload()
            })
          }
        >
          再読み込み
        </Button>
      )}
      {notice && <p role="status">{notice}</p>}
      {isDetail &&
        visibleProvider === 'figma' &&
        items?.some((i) => i.provider === 'figma' && i.selectionSetup === 'figma-projects') && (
          <p>
            プロジェクト一覧を使うには、Plotの運営者が対象を登録する必要があります。
            <a
              className="underline"
              href="https://github.com/chilu-da/plots/blob/main/docs/cloud.md#プロジェクトから連携する"
              target="_blank"
              rel="noreferrer"
            >
              プロジェクト候補の設定方法
            </a>
          </p>
        )}
      {guide && isOwner() && <Setup item={guide} retry={recheck} busy={busy} />}
    </>
  )
}
