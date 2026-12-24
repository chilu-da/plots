import { useEffect, useRef, useState } from 'react'
import {
  EnvelopeSimple,
  EnvelopeSimpleOpen,
  WarningCircle,
  CaretLeft,
  SignOut,
  PencilSimple,
  Trash,
} from '@phosphor-icons/react'
import { ProfileAvatar, profileImage } from './profile-avatar'
import { api, session, message, post, Problem } from './data'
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
const labels = {
  login: 'メールでログイン',
  register: '新規登録',
  reset: 'パスワードを再設定',
  resend: '確認メールを再送',
}
type LoginMode = keyof typeof labels
type Result = 'verification-sent' | 'verification-failed' | 'reset-sent' | 'login-failed'
export function Login({ error }: { error: unknown }) {
  const [options, set] = useState<AuthOptions>()
  const [mode, setMode] = useState<LoginMode>()
  const [result, setResult] = useState<Result | undefined>(() =>
    location.hash === '#login-error' ? 'login-failed' : undefined,
  )
  const navigation = useRef<{ mode?: LoginMode; result?: Result }[]>([])
  const [address, setAddress] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [googleLogin, setGoogleLogin] = useState<() => Promise<void>>()
  const lock = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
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
    import('./firebase-auth')
      .then((auth) => auth.prepareGoogleLogin(config))
      .then((login) => {
        if (active) setGoogleLogin(() => login)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [options?.firebase])
  useEffect(() => {
    heading.current?.focus()
  }, [mode, result])
  function navigate(next?: LoginMode) {
    if (next && (mode || result)) navigation.current.push({ mode, result })
    else navigation.current = []
    if (location.hash === '#login-error') history.replaceState(null, '', '#login')
    setMode(next)
    setResult(undefined)
    setStatus('')
  }
  function back() {
    const previous = navigation.current.pop()
    setMode(previous?.mode)
    setResult(previous?.result)
    setStatus('')
  }
  function failure(error: unknown) {
    const code = (error as { code?: string })?.code
    if (code === 'auth/email-already-in-use')
      return '登録済みです。ログインから確認メールを再送できます。'
    if (code === 'auth/too-many-requests') return 'しばらく時間をおいて再試行してください。'
    if (
      code === 'auth/invalid-credential' ||
      code === 'auth/wrong-password' ||
      code === 'auth/user-not-found'
    )
      return 'メールアドレスかパスワードを確認してください。'
    if (code === 'auth/weak-password') return 'パスワードは8文字以上で入力してください。'
    if (code === 'auth/invalid-email') return 'メールアドレスを確認してください。'
    if (code === 'auth/operation-not-allowed') return 'メールによる登録が現在利用できません。'
    if (code === 'auth/popup-blocked')
      return 'このサイトのポップアップを許可してから再試行してください。'
    if (code === 'auth/popup-closed-by-user') return ''
    if (error instanceof Problem) return error.message
    return 'ログインサービスに接続できませんでした。'
  }
  if (result) {
    const loginFailed = result === 'login-failed'
    const failed = result === 'verification-failed' || loginFailed
    const reset = result === 'reset-sent'
    const Symbol = failed ? WarningCircle : EnvelopeSimpleOpen
    return (
      <main className="login login-result" key={result}>
        <Symbol size={64} weight="light" aria-hidden="true" />
        <h1 ref={heading} tabIndex={-1}>
          {loginFailed
            ? 'ログインを完了できませんでした。'
            : failed
              ? '確認メールを送信できませんでした。'
              : reset
                ? '登録済みの場合は、再設定のメールが届きます。'
                : '確認メールを送りました。メールアドレスを確認してからログインしてください。'}
        </h1>
        <div className="login-methods">
          <Button
            onClick={() => {
              navigation.current = []
              setResult(undefined)
              setStatus('')
              setMode(loginFailed ? undefined : 'login')
            }}
          >
            ログイン
          </Button>
          {!reset && !loginFailed && (
            <Button variant="ghost" onClick={() => navigate('resend')}>
              確認メールを再送
            </Button>
          )}
        </div>
      </main>
    )
  }
  if (mode && options?.firebase) {
    const config = options.firebase
    return (
      <main className="login login-frame" key={mode}>
        <div className="login-back">
          <Icon label="戻る" onClick={back} disabled={busy}>
            <CaretLeft />
          </Icon>
        </div>
        <h1 ref={heading} tabIndex={-1}>
          {labels[mode]}
        </h1>
        <form
          className="login-form"
          onSubmit={async (e) => {
            e.preventDefault()
            if (lock.current) return
            lock.current = true
            setBusy(true)
            setStatus('')
            const data = new FormData(e.currentTarget)
            const email = value(data, 'email')
            setAddress(email)
            try {
              const outcome = await (
                await import('./firebase-auth')
              ).emailLogin(config, mode, email, String(data.get('password') || ''))
              if (outcome === 'verification-sent' || outcome === 'verification-failed')
                setResult(outcome)
              else if (mode === 'reset') setResult('reset-sent')
            } catch (e) {
              setStatus(failure(e))
            } finally {
              setBusy(false)
              lock.current = false
            }
          }}
        >
          <label>
            メールアドレス
            <Input
              type="email"
              name="email"
              autoComplete="email"
              defaultValue={address}
              onChange={(e) => setAddress(e.target.value)}
              required
              disabled={busy}
            />
          </label>
          {mode !== 'reset' && (
            <label>
              パスワード
              <Input
                type="password"
                name="password"
                required
                disabled={busy}
                minLength={mode === 'register' ? 8 : undefined}
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
              />
            </label>
          )}
          {status && (
            <p className="login-error" role="alert">
              {status}
            </p>
          )}
          <Button disabled={busy} aria-busy={busy} type="submit">
            {mode === 'register'
              ? 'アカウントを作成'
              : mode === 'reset'
                ? '再設定メールを送る'
                : labels[mode]}
          </Button>
          {mode === 'login' && (
            <>
              <Button type="button" variant="ghost" onClick={() => navigate('reset')} disabled={busy}>
                パスワードを忘れた場合
              </Button>
              <Button type="button" variant="ghost" onClick={() => navigate('resend')} disabled={busy}>
                確認メールを再送
              </Button>
            </>
          )}
          {mode === 'register' && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                navigation.current = []
                navigate()
                setMode('login')
              }}
              disabled={busy}
            >
              ログイン
            </Button>
          )}
        </form>
      </main>
    )
  }
  return (
    <main className="login" key="providers">
      <div className="login-brand">
        <Brand size={40} />
      </div>
      <h1 ref={heading} tabIndex={-1}>
        ログイン
      </h1>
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
              <Button variant="outline" onClick={() => navigate('login')}>
                <EnvelopeSimple aria-hidden="true" focusable="false" />
                メールでログイン
              </Button>
              {options.signup && (
                <Button variant="ghost" onClick={() => navigate('register')}>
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
      {status && (
        <p className="login-error" role="alert">
          {status}
        </p>
      )}
      {options?.enabled === false && <p role="alert">ログインは現在利用できません。</p>}
      {!options && error instanceof Problem && error.status !== 401 && (
        <p role="alert">{message(error)}</p>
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
            window.dispatchEvent(new Event('plot:profile-changed'))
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
