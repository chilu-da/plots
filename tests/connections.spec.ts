import { test, expect, type Page } from '@playwright/test'
const drive = { provider: 'drive', ready: false, connected: false }
async function cloud(p: Page, role = 'owner') {
  await p.route('**/api/session', async (r) => {
    const original = await r.fetch()
    await r.fulfill({ json: { ...(await original.json()), storage: 'none', role } })
  })
}
test('ストレージで接続手順を開き、初期設定後は Drive の認可に進む', async ({ page: p }) => {
  await cloud(p)
  let ready = false,
    sent = 0
  await p.route('**/api/integrations', (r) => r.fulfill({ json: [{ ...drive, ready }] }))
  await p.route('**/api/integrations/drive', (r) => {
    expect(r.request().method()).toBe('POST')
    expect(r.request().postDataJSON()).toEqual({ action: 'connect' })
    sent++
    return r.fulfill({ json: { url: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=ui-test' } })
  })
  await p.route('https://accounts.google.com/**', (r) =>
    r.fulfill({ status: 200, body: 'Test consent screen' }),
  )
  await p.goto('/#/settings/storage')
  await p.getByRole('link', { name: 'Google Drive の接続設定' }).click()
  const dlg = p.getByRole('region', { name: 'Google Drive の接続設定' })
  await expect(dlg.getByText(/\/api\/integrations\/drive\/callback/)).toBeVisible()
  await expect(dlg.getByRole('link', { name: 'Google Drive API の設定方法' })).toHaveAttribute(
    'href',
    /^https:\/\/developers.google.com\//,
  )
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await dlg.getByRole('button', { name: '設定を再確認' }).click()
  await expect(p.getByRole('status').filter({ hasText: 'まだ完了していません' })).toBeVisible()
  ready = true
  await dlg.getByRole('button', { name: '設定を再確認' }).click()
  await p.getByRole('button', { name: 'Google Drive と連携する' }).click()
  await expect(p).toHaveURL('https://accounts.google.com/o/oauth2/v2/auth?client_id=ui-test')
  expect(sent).toBe(1)
})
test('閲覧者には所有者の操作を表示せず、対応できる人を示す', async ({ page: p }) => {
  await cloud(p, 'viewer')
  await p.route('**/api/integrations', (r) => r.fulfill({ json: [{ ...drive, ready: true }] }))
  await p.goto('/#/settings/connections')
  await expect(p.getByText('接続の変更はワークスペースの所有者が行えます。')).toBeVisible()
  await expect(p.getByRole('button', { name: 'Google Drive と連携する' })).toHaveCount(0)
})
test('連携状況の読込失敗から再試行し、対象サービスを選べる', async ({ page: p }) => {
  await cloud(p)
  let error = true
  await p.route('**/api/integrations', (r) =>
    r.fulfill(
      error
        ? { status: 503, json: { error: '連携情報を取得できませんでした。' } }
        : {
            json: [
              { provider: 'figma', ready: true, connected: false },
              { ...drive, ready: false },
            ],
          },
    ),
  )
  await p.goto('/#/settings/connections?provider=figma')
  await expect(p.getByRole('alert')).toBeVisible()
  error = false
  await p.getByRole('button', { name: '再読み込み' }).click()
  await expect(p.getByRole('link', { name: 'Figma の接続設定' })).toBeFocused()
  await expect(p.getByRole('alert')).toHaveCount(0)
})
test('Apps Script の接続と初回同期を分けて表示し、停止・再開できる', async ({ page: p }) => {
  await cloud(p)
  let paused = false
  await p.route('**/api/integrations', (r) =>
    r.fulfill({
      json: [
        {
          provider: 'drive',
          mode: 'gas',
          connected: !paused,
          ready: !paused,
          paused,
          gasChecked: 1,
          gasSuccess: 0,
        },
      ],
    }),
  )
  await p.route('**/api/gas-preference', (r) => {
    paused = r.request().postDataJSON().paused
    return r.fulfill({ json: { ok: true } })
  })
  await p.goto('/#/settings/storage')
  await p.getByRole('link', { name: 'Google Drive の接続設定' }).click()
  await expect(p.getByText('接続済み・初回の自動同期待ち')).toBeVisible()
  await p.getByRole('button', { name: '同期を停止' }).click()
  await expect(p.getByText('同期を停止中')).toBeVisible()
  await p.getByRole('button', { name: '同期を再開' }).click()
  await expect(p.getByText('接続済み・初回の自動同期待ち')).toBeVisible()
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('Drive連携の個別ファイルを元データを複製せずファイル一覧に追加する', async ({ page: p }) => {
  await p.route('**/api/session', async (r) => {
    const original = await r.fetch()
    await r.fulfill({ json: { ...(await original.json()), storage: 'gas', connections: ['drive'] } })
  })
  await p.route('**/api/resources/drive', (r) =>
    r.fulfill({
      json: { items: [{ name: '資料.pdf', target: 'drive-file-test', detail: 'ファイル' }] },
    }),
  )
  await p.route(/\/api\/services\/[a-f0-9-]+$/, (r) =>
    r.fulfill({
      json: [
        { label: '資料.pdf', type: 'ファイル', url: 'https://drive.google.com/open?id=drive-file-test' },
      ],
    }),
  )
  await p.route('**/drive-preview', (r) => r.fulfill({ status: 204 }))
  let blobTransfers = 0
  await p.route('**/api/blobs/**', (r) => {
    blobTransfers++
    return r.continue()
  })
  await p.goto('/')
  await p.getByRole('button', { name: '新規作成', exact: true }).click()
  await p.getByLabel('プロジェクト名', { exact: true }).fill('Drive個別ファイル ' + crypto.randomUUID())
  await p.getByRole('button', { name: '作成', exact: true }).click()
  const nav = p.getByRole('navigation', { name: 'プロジェクト内' })
  await nav.getByRole('link', { name: '連携', exact: true }).click()
  await p.getByRole('link', { name: '連携先を追加' }).click()
  await p.getByRole('link', { name: 'Google Drive', exact: true }).click()
  await p.getByRole('button', { name: '資料.pdfを追加' }).click()
  await p.locator('.resource-list').getByRole('link', { name: '資料.pdf' }).click()
  await expect(p.getByRole('button', { name: 'メモに追加' })).toBeVisible()
  await p.getByRole('button', { name: 'ファイルに追加' }).click()
  await expect(nav.getByRole('link', { name: 'ファイル', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await expect(p.getByRole('link', { name: 'Google Driveで開く', exact: true })).toBeVisible()
  await p.getByRole('button', { name: '閉じる', exact: true }).click()
  await expect(p.getByRole('button', { name: '資料.pdf', exact: true })).toBeVisible()
  await expect(p.locator('.notice')).toHaveCount(0)
  await p.reload()
  await p.getByRole('button', { name: '資料.pdf', exact: true }).click()
  await expect(p.getByRole('link', { name: 'Google Driveで開く', exact: true })).toHaveAttribute(
    'href',
    'https://drive.google.com/open?id=drive-file-test',
  )
  expect(blobTransfers).toBe(0)
})
