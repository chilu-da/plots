import { useEffect, useRef, useState } from 'react'
import { api, isOwner, message, post, session } from './data'
import { Button, Form, Input, value } from './ui'
const names = { github: 'GitHub', figma: 'Figma', cloudflare: 'Cloudflare', drive: 'Google Drive' }
type Provider = keyof typeof names
type Connection = { provider: Provider; ready: boolean; connected: boolean }
export function IntegrationSettings() {
  const [items, set] = useState<Connection[]>()
  const [dialog, edit] = useState<Connection>()
  const [busy, setBusy] = useState<Provider>()
  const running = useRef(false)
  const status = new URLSearchParams(location.hash.split('?')[1]).get('status')
  const [error, show] = useState(
    status === 'failed'
      ? '接続できませんでした。選択したアカウントと連携先の設定を確認してください。'
      : '',
  )
  async function reload() {
    set(await api('integrations'))
    Object.assign(session, await api('session'))
  }
  useEffect(() => {
    reload().catch((e) => show(message(e)))
  }, [])
  async function connect(p: Connection) {
    if (p.provider === 'cloudflare') {
      edit(p)
      return
    }
    if (running.current) return
    running.current = true
    setBusy(p.provider)
    show('')
    try {
      const response = await post<{ url: string }>('integrations/' + p.provider, { action: 'connect' })
      location.assign(response.url)
    } catch (e) {
      show(message(e))
      running.current = false
      setBusy(undefined)
    }
  }
  async function disconnect(p: Connection) {
    if (running.current || !confirm(names[p.provider] + ' との接続を解除しますか？')) return
    running.current = true
    setBusy(p.provider)
    show('')
    try {
      await post('integrations/' + p.provider, { action: 'disconnect' })
      await reload()
    } catch (e) {
      show(message(e))
    } finally {
      running.current = false
      setBusy(undefined)
    }
  }
  return (
    <>
      {items?.map((p) => (
        <div className="line" key={p.provider}>
          <div>
            {names[p.provider]}
            <small>
              {p.ready ? (p.connected ? '接続済み' : '未接続') : p.connected ? '設定を確認' : '未設定'}
            </small>
          </div>
          {p.ready && isOwner() && (
            <div className="tools">
              <Button variant="secondary" disabled={!!busy} onClick={() => connect(p)}>
                {p.connected ? '再接続' : '接続'}
              </Button>
              {p.connected && (
                <Button variant="ghost" disabled={!!busy} onClick={() => disconnect(p)}>
                  解除
                </Button>
              )}
            </div>
          )}
        </div>
      ))}
      {dialog && (
        <Form
          title="Cloudflare に接続"
          action="接続"
          close={() => edit(undefined)}
          submit={async (f) => {
            await post('integrations/cloudflare', {
              action: 'connect',
              account: value(f, 'account'),
              token: value(f, 'token'),
            })
            await reload()
          }}
        >
          <p>対象アカウントの Workers Scripts または Pages の読み取り権限を持つトークンを使います。</p>
          <label>
            アカウント ID
            <Input name="account" required pattern="[a-fA-F0-9]{32}" maxLength={32} autoComplete="off" />
          </label>
          <label>
            API トークン
            <Input name="token" type="password" required maxLength={256} autoComplete="off" />
          </label>
        </Form>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  )
}
