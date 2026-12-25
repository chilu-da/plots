import { test, expect } from '@playwright/test'
test('Driveの選択を開くと同じ画面の右ペインに内容を表示し、狭幅では戻れる', async ({ page }) => {
  await page.route('**/api/session', async (r) => {
    const res = await r.fetch()
    const session = await res.json()
    await r.fulfill({ json: { ...session, connections: [...session.connections, 'drive'] } })
  })
  await page.route('**/api/resources/drive', (r) =>
    r.fulfill({ json: { items: [{ name: '共有メモ', target: 'file-id-02', detail: 'ファイル' }] } }),
  )
  await page.route(/\/api\/services\/[^/?]+$/, (r) =>
    r.fulfill({ json: [{ type: 'ファイル', label: '資料.txt' }] }),
  )
  await page.route('**/drive-preview', (r) =>
    r.fulfill({
      body: '確認事項 <b>1</b>',
      headers: { 'content-type': 'application/octet-stream', 'X-Plot-Preview-Type': 'text/plain' },
    }),
  )
  await page.goto('/')
  await page.getByRole('button', { name: '新規作成', exact: true }).click()
  await page.getByLabel('プロジェクト名', { exact: true }).fill('Driveのテスト')
  await page.getByRole('button', { name: '作成', exact: true }).click()
  await page
    .getByRole('navigation', { name: 'プロジェクト内' })
    .getByRole('link', { name: '連携', exact: true })
    .click()
  await page.getByRole('link', { name: '連携先を追加' }).click()
  await page.getByRole('link', { name: 'Google Drive', exact: true }).click()
  await page.getByRole('button', { name: '共有メモを追加' }).click()
  await page.getByRole('link', { name: '資料.txt' }).click()
  const pane = page.getByRole('complementary', { name: '共有メモ' })
  await expect(pane.getByText('確認事項 <b>1</b>', { exact: true })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', { name: '閉じる', exact: true }).click()
  await expect(page.getByRole('link', { name: '資料.txt' })).toBeVisible()
})
