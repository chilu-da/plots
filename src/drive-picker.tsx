import { useEffect, useRef, useState } from 'react'
import { GoogleDriveLogo } from '@phosphor-icons/react'
import { Button } from './ui'
import { api, message } from './data'
import type { Resource } from '../shared/resources'
type Config = { clientId: string; project: string; apiKey: string }
type Result = { action: string; docs?: { id: string }[] }
type Builder = {
  setOAuthToken(t: string): Builder
  setOrigin(o: string): Builder
  setDeveloperKey(k: string): Builder
  setAppId(k: string): Builder
  addView(view: unknown): Builder
  setCallback(f: (v: Result) => void): Builder
  build(): { setVisible(v: boolean): void; dispose(): void }
}
type View = { setIncludeFolders(x: boolean): View; setSelectFolderEnabled(x: boolean): View }
type PickerGlobal = Window & {
  gapi?: {
    load: (
      name: string,
      options: { callback: () => void; onerror: () => void; timeout: number; ontimeout: () => void },
    ) => void
  }
  google?: {
    picker: { DocsView: new () => View; PickerBuilder: new () => Builder }
    accounts: {
      oauth2: {
        initTokenClient: (spec: Record<string, unknown>) => {
          requestAccessToken: (options: { prompt: string }) => void
        }
      }
    }
  }
}
const scripts = new Map<string, Promise<void>>()
function load(url: string) {
  if (!scripts.has(url))
    scripts.set(
      url,
      new Promise<void>((resolve, reject) => {
        const s = document.createElement('script')
        s.src = url
        s.async = true
        s.referrerPolicy = 'strict-origin-when-cross-origin'
        s.onload = () => resolve()
        s.onerror = () => {
          scripts.delete(url)
          s.remove()
          reject(new Error())
        }
        document.head.append(s)
      }),
    )
  return scripts.get(url)!
}
// The browser gets its own short-lived Google token on a direct user gesture. It never receives the Worker's stored refresh/access token.
export function DrivePicker({ add }: { add: (r: Resource) => Promise<void> }) {
  const [config, set] = useState<Config>(),
    [error, show] = useState(''),
    [ready, loaded] = useState(false),
    [busy, wait] = useState(false)
  const active = useRef(true)
  const w = window as PickerGlobal
  useEffect(() => {
    let live = true
    active.current = true
    api<Config | null>('drive-picker/config')
      .then(async (c) => {
        if (!live) return
        if (!c) {
          show('その他のファイルを選ぶには、Plotの運営者がGoogle Pickerを設定する必要があります。')
          return
        }
        set(c)
        await Promise.all([
          load('https://accounts.google.com/gsi/client'),
          load('https://apis.google.com/js/api.js'),
        ])
        const gapi = w.gapi
        if (!gapi) throw new Error('Google API unavailable')
        await new Promise<void>((resolve, reject) =>
          gapi.load('picker', {
            callback: resolve,
            onerror: reject,
            timeout: 12000,
            ontimeout: reject,
          }),
        )
        if (live) loaded(true)
      })
      .catch(() => {
        if (live) show('Googleのファイル選択を読み込めませんでした。')
      })
    return () => {
      live = false
      active.current = false
    }
  }, [w])
  function select() {
    const g = w.google
    if (!g || !config || !ready) return
    wait(true)
    show('')
    const client = g.accounts.oauth2.initTokenClient({
      client_id: config.clientId,
      scope: 'https://www.googleapis.com/auth/drive.file',
      include_granted_scopes: false,
      error_callback: () => {
        wait(false)
        show('Google の許可画面を開けませんでした。')
      },
      callback: (v: { access_token?: string; error?: string }) => {
        if (!active.current) return
        if (!v.access_token || v.error) {
          wait(false)
          if (v.error !== 'access_denied') show('Google Driveの許可を確認できませんでした。')
          return
        }
        const picker = new g.picker.PickerBuilder()
          .setOrigin(location.origin)
          .setAppId(config.project)
          .setDeveloperKey(config.apiKey)
          .setOAuthToken(v.access_token)
          .addView(new g.picker.DocsView().setIncludeFolders(true).setSelectFolderEnabled(true))
          .setCallback((result: Result) => {
            if (result.action !== 'cancel' && result.action !== 'picked') return
            picker.dispose()
            const id = result.docs?.[0]?.id
            if (!active.current) return
            if (result.action !== 'picked' || !id) {
              wait(false)
              return
            }
            // Only trust the server's metadata after confirming access with the workspace's connected Drive credentials.
            api<Resource>('drive-picker/file/' + encodeURIComponent(id))
              .then((r) => (active.current ? add(r) : undefined))
              .catch((e) => show(message(e)))
              .finally(() => wait(false))
          })
          .build()
        picker.setVisible(true)
      },
    })
    client.requestAccessToken({ prompt: 'select_account' })
  }
  return (
    <>
      {config && (
        <Button variant="secondary" disabled={!ready || busy} onClick={select}>
          <GoogleDriveLogo />
          Google Driveから選ぶ
        </Button>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  )
}
