import { useEffect, useState } from 'react'
import { Stack, SignOut, UserPlus } from '@phosphor-icons/react'
import { api, isOwner, session, message, post, Problem } from './data'
import { Button, Form, Input, value } from './ui'
type Role = 'owner' | 'editor' | 'viewer'
const roles: Record<Role, string> = { owner: '所有者', editor: '編集者', viewer: '閲覧者' }
type Member = { email: string; role: 'editor' | 'viewer'; joined: number }
export function Login({ error }: { error: unknown }) {
  const [enabled, set] = useState<boolean>()
  useEffect(() => {
    fetch('/auth/status', { redirect: 'error' })
      .then((r) => r.json())
      .then((r) => set(r.enabled === true))
      .catch(() => set(false))
  }, [])
  const signedOut = location.hash === '#signed-out'
  const unauthorized = error instanceof Problem && error.status === 401
  const blocked = error instanceof Problem && error.status === 403
  return (
    <main className="login">
      <div className="login-brand">
        <Stack weight="fill" size={29} aria-hidden /> Projects
      </div>
      <h1>ログイン</h1>
      {enabled === false ? (
        <p role="status">この環境のログインは準備中です。</p>
      ) : (
        enabled && (
          <>
            <Button asChild>
              <a href="/auth/enter">Cloudflare Access でログイン</a>
            </Button>
            {!signedOut && (blocked || location.hash === '#login') && (
              <p role="status">招待を受けたアカウントでログインしてください。</p>
            )}
          </>
        )
      )}
      {enabled === undefined && !unauthorized && !signedOut && <p role="status">{message(error)}</p>}
    </main>
  )
}
export function Account() {
  const [info, setInfo] = useState<{ email?: string; workspace?: string; role: Role }>()
  const [members, setMembers] = useState<Member[]>([])
  const [error, show] = useState('')
  const [invite, edit] = useState<Member | null>()
  const remote = session.storage !== 'local'
  async function reload() {
    setInfo(await api('account'))
    if (remote && isOwner()) setMembers(await api('members'))
  }
  useEffect(() => {
    reload().catch((e) => show(message(e)))
  }, [])
  function revoke(member: Member) {
    if (!confirm(member.email + ' のアクセスを解除しますか？')) return
    post('members', { email: member.email, role: 'remove' })
      .then(reload)
      .catch((e) => show(message(e)))
  }
  return (
    <>
      <div className="line">
        ワークスペース<span>{info?.workspace}</span>
      </div>
      {info?.email && (
        <div className="line">
          アカウント<span>{info.email}</span>
        </div>
      )}
      <div className="line">
        権限<span>{roles[session.role]}</span>
      </div>
      {remote && (
        <div className="line">
          <Button asChild variant="secondary">
            <a href="/cdn-cgi/access/logout">
              <SignOut />
              ログアウト
            </a>
          </Button>
        </div>
      )}
      {remote && isOwner() && (
        <>
          <div className="line">
            <h2>メンバー</h2>
            <Button variant="secondary" onClick={() => edit(null)}>
              <UserPlus />
              招待を登録
            </Button>
          </div>
          {members.map((m) => (
            <div className="line" key={m.email}>
              <div>
                {m.email}
                <small>
                  {roles[m.role]}　{m.joined ? '参加済み' : '招待中'}
                </small>
              </div>
              <div className="tools">
                <Button variant="ghost" onClick={() => edit(m)}>
                  権限を変更
                </Button>
                <Button variant="ghost" onClick={() => revoke(m)}>
                  アクセスを解除
                </Button>
              </div>
            </div>
          ))}
          {invite !== undefined && (
            <Form
              title={invite ? '権限を変更' : '招待を登録'}
              action="保存"
              close={() => edit(undefined)}
              submit={async (f) => {
                await post('members', {
                  email: invite?.email || value(f, 'email'),
                  role: value(f, 'role'),
                })
                await reload()
              }}
            >
              {invite ? (
                <p>{invite.email}</p>
              ) : (
                <label>
                  メールアドレス
                  <Input name="email" type="email" maxLength={254} required />
                </label>
              )}
              <label>
                権限
                <select name="role" defaultValue={invite?.role || 'viewer'}>
                  <option value="viewer">閲覧者</option>
                  <option value="editor">編集者</option>
                </select>
              </label>
            </Form>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  )
}
