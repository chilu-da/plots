import { useEffect, useRef, useState } from 'react'
import { EnvelopeSimple, SignOut, PencilSimple, Trash } from '@phosphor-icons/react'
import { ProfileAvatar, profileImage } from './profile-avatar'
import { api, session, message, post, problem, Problem } from './data'
import { Button, Form, Icon, Input, value } from './ui'
import { Brand } from './brand'
import { GoogleMark, GitHubMark } from './login-marks'
import { Popover } from 'radix-ui'
import { integrationNames, type Connection } from './integrations'

export function AccountMenu({ route }: { route: string }) {
  const [icon, setIcon] = useState<string>()
  useEffect(() => {
    let active = true
    const reload = () =>
      api<{ icon?: string }>('account')
        .then((r) => {
          if (active) setIcon(r.icon)
        })
        .catch(() => {})
    void reload()
    window.addEventListener('plot:profile-changed', reload)
    return () => {
      active = false
      window.removeEventListener('plot:profile-changed', reload)
    }
  }, [])
  return (
    <Popover.Root key={route}>
      <Popover.Trigger asChild>
        <Icon label="アカウント">
          <ProfileAvatar src={icon} size={24} />
        </Icon>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="search-panel account-menu"
          align="end"
          sideOffset={12}
          aria-label="アカウント"
        >
          <Popover.Close asChild>
            <a href="#/settings/account">アカウント情報</a>
          </Popover.Close>
          <Popover.Close asChild>
            <a href="#/settings/connections">連携サービス</a>
          </Popover.Close>
          <Popover.Close asChild>
            <a href="#/settings">設定</a>
          </Popover.Close>
          {session.storage !== 'local' && (
            <form method="post" action="/auth/logout">
              <button type="submit" className="text-destructive">
                ログアウト
              </button>
            </form>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
type Role = 'owner' | 'editor' | 'viewer'
const roles: Record<Role, string> = { owner: '所有者', editor: '編集者', viewer: '閲覧者' }

type AuthOptions = {
  enabled: boolean
  provider?: 'github' | 'access'
  github?: boolean
  access?: boolean
  signup?: boolean
  firebase?: { apiKey: string; authDomain: string; projectId: string; appId: string }
}
const labels = { login: 'メールでログイン', register: 'アカウントを作成', reset: 'パスワードを再設定' }
export function Login({ error }: { error: unknown }) {
  const [options, set] = useState<AuthOptions>()
  const [mode, setMode] = useState<keyof typeof labels>()
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [googleLogin, setGoogleLogin] = useState<() => Promise<void>>()
  useEffect(() => {
    fetch('/auth/status', { redirect: 'error' })
      .then((r) => r.json())
      .then(set)
      .catch(() => set({ enabled: false }))
  }, [])
  useEffect(() => {
    if (!options?.firebase) return
    let active = true
    const config = options.firebase
    // Initialize Firebase's popup resolver before the click needs user activation.
    import('./firebase-auth')
      .then((auth) => auth.prepareGoogleLogin(config))
      .then((login) => {
        if (active) setGoogleLogin(() => login)
      })
      .catch(() => {
        if (active) setStatus('Google ログインの準備に失敗しました。ページを再読み込みしてください。')
      })
    return () => {
      active = false
    }
  }, [options?.firebase])
  function failure(error: unknown) {
    const code = (error as { code?: string })?.code
    if (code === 'auth/email-already-in-use') return 'このメールアドレスは登録済みです。'
    if (code === 'auth/too-many-requests') return 'しばらく時間をおいて再試行してください。'
    if (code === 'auth/invalid-credential') return 'メールアドレスかパスワードを確認してください。'
    if (code === 'auth/popup-blocked')
      return 'このサイトのポップアップを許可してから再試行してください。'
    if (code === 'auth/popup-closed-by-user') return ''
    if (error instanceof Problem) return error.message
    if (code && /^auth\/[a-z-]+$/.test(code))
      return 'ログインサービスに接続できませんでした。 (' + code + ')'
    return 'ログインサービスに接続できませんでした。'
  }
  return (
    <main className="login">
      <div className="login-brand">
        <Brand size={40} />
      </div>
      <h1>{mode === 'register' ? '新規登録' : 'ログイン'}</h1>
      {options?.enabled && (
        <div className="login-methods">
          {(options.github ?? options.provider === 'github') && (
            <Button asChild variant="outline" className="login-provider login-github">
              <a href="/auth/github/start">
                <GitHubMark />
                GitHub でログイン
              </a>
            </Button>
          )}
          {options.firebase && (
            <>
              <Button
                variant="outline"
                className="login-provider login-google"
                disabled={busy || !googleLogin}
                onClick={async () => {
                  if (!googleLogin) return
                  setBusy(true)
                  setStatus('')
                  try {
                    await googleLogin()
                  } catch (e) {
                    setStatus(failure(e))
                  } finally {
                    setBusy(false)
                  }
                }}
              >
                <GoogleMark />
                Google でログイン
              </Button>
              <Button variant="outline" onClick={() => setMode('login')}>
                <EnvelopeSimple aria-hidden="true" focusable="false" />
                メールでログイン
              </Button>
              {options.signup && (
                <Button variant="ghost" onClick={() => setMode('register')}>
                  新規アカウント作成
                </Button>
              )}
            </>
          )}
          {options.signup && !options.firebase && options.github && (
            <Button asChild variant="ghost">
              <a href="/auth/github/start">GitHub で新規登録</a>
            </Button>
          )}
          {(options.access ??
            (!options.github && !options.firebase && options.provider !== 'github')) && (
            <Button asChild variant="secondary">
              <a href="/auth/enter">Cloudflare Access でログイン</a>
            </Button>
          )}
        </div>
      )}
      {mode && options?.firebase && (
        <Form
          title={labels[mode]}
          action={mode === 'reset' ? '再設定メールを送る' : labels[mode]}
          close={() => setMode(undefined)}
          submit={async (f) => {
            setStatus('')
            try {
              setStatus(
                (await (
                  await import('./firebase-auth')
                ).emailLogin(
                  options.firebase!,
                  mode,
                  value(f, 'email'),
                  String(f.get('password') || ''),
                )) || '',
              )
            } catch (e) {
              problem(failure(e))
            }
          }}
        >
          <label>
            メールアドレス
            <Input type="email" name="email" autoComplete="email" required />
          </label>
          {mode !== 'reset' && (
            <label>
              パスワード
              <Input
                type="password"
                name="password"
                required
                minLength={mode === 'register' ? 8 : undefined}
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
              />
            </label>
          )}
          {mode === 'login' && (
            <Button type="button" variant="ghost" onClick={() => setMode('reset')}>
              パスワードを忘れた場合
            </Button>
          )}
        </Form>
      )}
      {status && <p role="status">{status}</p>}
      {!status && options?.enabled === false && <p role="status">この環境のログインは準備中です。</p>}
      {!status && options?.enabled && location.hash === '#login' && (
        <p role="status">ログインを完了できませんでした。もう一度お試しください。</p>
      )}
      {!options && error instanceof Problem && error.status !== 401 && (
        <p role="status">{message(error)}</p>
      )}
    </main>
  )
}
export function Account() {
  const [info, setInfo] = useState<{
    email?: string
    workspace?: string
    role: Role
    name?: string
    icon?: string
    provider: 'local' | 'github' | 'access' | 'google' | 'email'
  }>()
  const [connections, setConnections] = useState<Connection[]>([])
  const [editingName, setEditingName] = useState(false)
  const [iconBusy, setIconBusy] = useState(false)
  const iconInput = useRef<HTMLInputElement>(null)
  const [error, show] = useState('')
  async function saveIcon(file: File | null) {
    setIconBusy(true)
    show('')
    try {
      const icon = file ? await profileImage(file) : null
      const result = await post<{ icon: string | null }>('account/icon', { icon })
      setInfo((previous) => previous && { ...previous, icon: result.icon || undefined })
      window.dispatchEvent(new Event('plot:profile-changed'))
    } catch (e) {
      show(message(e))
    } finally {
      setIconBusy(false)
      if (iconInput.current) iconInput.current.value = ''
    }
  }
  const remote = session.storage !== 'local'
  async function reload() {
    const [profile, services] = await Promise.all([
      api<typeof info>('account'),
      api<Connection[]>('integrations'),
    ])
    setInfo(profile)
    setConnections(services)
  }
  useEffect(() => {
    reload().catch((e) => show(message(e)))
  }, [])
  return (
    <>
      <div className="line">
        ワークスペース<span>{info?.workspace}</span>
      </div>
      <div className="line">
        <div className="profile-icon-setting">
          <ProfileAvatar src={info?.icon} size={56} />
          アイコン
        </div>
        <div className="profile-icon-setting">
          <input
            type="file"
            hidden
            accept="image/*"
            aria-label="プロフィール画像"
            ref={iconInput}
            onChange={(e) => {
              const file = e.currentTarget.files?.[0]
              if (file) void saveIcon(file)
            }}
          />
          <Icon
            label="アイコンを変更"
            onClick={() => iconInput.current?.click()}
            disabled={iconBusy || !info}
          >
            <PencilSimple />
          </Icon>
          {info?.icon && (
            <Icon label="アイコンを削除" disabled={iconBusy} onClick={() => void saveIcon(null)}>
              <Trash />
            </Icon>
          )}
        </div>
      </div>
      <div className="line">
        <div>
          名前<small>{info?.name || '未設定'}</small>
        </div>
        <Button variant="ghost" onClick={() => setEditingName(true)}>
          名前を編集
        </Button>
      </div>
      {editingName && (
        <Form
          title="名前を編集"
          action="保存"
          close={() => setEditingName(false)}
          submit={async (f) => {
            const { name } = await post<{ name: string }>('account', { name: value(f, 'name') })
            setInfo((previous) => previous && { ...previous, name })
          }}
        >
          <label>
            名前
            <Input name="name" defaultValue={info?.name} required maxLength={80} />
          </label>
        </Form>
      )}
      <div className="line">
        メールアドレス<span>{info?.email || '未設定'}</span>
      </div>
      {info?.provider === 'github' && (
        <div className="line">
          <div>
            パスワード<small>GitHub アカウントで管理</small>
          </div>
          <Button asChild variant="ghost">
            <a href="https://github.com/settings/security" rel="noreferrer" target="_blank">
              GitHub で管理
            </a>
          </Button>
        </div>
      )}
      {info?.provider === 'google' && (
        <div className="line">
          <div>
            パスワード<small>Google アカウントで管理</small>
          </div>
          <Button asChild variant="ghost">
            <a href="https://myaccount.google.com/security" rel="noreferrer" target="_blank">
              Google で管理
            </a>
          </Button>
        </div>
      )}
      {info?.provider === 'email' && (
        <div className="line">
          <div>
            パスワード<small>再設定はメールで本人確認</small>
          </div>
          <Button
            variant="ghost"
            onClick={async () => {
              try {
                const config = ((await fetch('/auth/status').then((r) => r.json())) as AuthOptions)
                  .firebase
                if (config && info.email)
                  show(
                    (await (
                      await import('./firebase-auth')
                    ).emailLogin(config, 'reset', info.email, '')) || '',
                  )
              } catch (e) {
                show(message(e))
              }
            }}
          >
            再設定メールを送る
          </Button>
        </div>
      )}
      {info?.provider === 'access' && (
        <div className="line">
          パスワード<span>ログインに使ったアカウントで管理</span>
        </div>
      )}
      <div className="line">
        <div>
          連携済みサービス
          <small>
            {connections
              .filter((item) => item.connected)
              .map((item) => integrationNames[item.provider])
              .join('、') || 'なし'}
          </small>
        </div>
        <Button asChild variant="ghost">
          <a href="#/settings/connections">連携を管理</a>
        </Button>
      </div>
      <div className="line">
        権限<span>{roles[session.role]}</span>
      </div>
      {remote && (
        <div className="line">
          <form method="post" action="/auth/logout">
            <Button type="submit" variant="secondary" className="text-destructive">
              <SignOut />
              ログアウト
            </Button>
          </form>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  )
}
