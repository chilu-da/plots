import { test, expect, type Page } from '@playwright/test'

async function enterProjectNotes(page: Page) {
  await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }))
  await page.goto('/')
  await page.getByRole('button', { name: '新規作成', exact: true }).click()
  await page.getByLabel('プロジェクト名', { exact: true }).fill('PWAメモ検証 ' + Date.now())
  await page.getByRole('button', { name: '作成', exact: true }).click()
  await page
    .getByRole('navigation', { name: 'プロジェクト内' })
    .getByRole('link', { name: 'メモ', exact: true })
    .click()
  await page.getByRole('button', { name: '新規作成', exact: true }).click()
  await page.getByLabel('名前', { exact: true }).fill('標準メモ検証')
  await page.getByRole('radio', { name: '標準', exact: true }).check()
  await page.getByRole('button', { name: '作成', exact: true }).click()
}

test('標準メモをホーム画面から開いて編集し、保存後もう一度開ける', async ({ page }) => {
  await enterProjectNotes(page)
  const body = page.getByRole('textbox', { name: 'メモ本文', exact: true })
  await expect(body).toBeVisible()
  await body.fill('メモのテスト')
  await expect(page.locator('.note-save-state')).toHaveText('保存済み', { timeout: 15000 })
  await page.reload()
  await expect(body).toHaveText('メモのテスト')
  await expect(page.getByRole('button', { name: 'ブロック', exact: true })).toBeVisible()
})
test('旧アプリのエディタ取得失敗でもシェルとメモを失わず再読み込みで復帰', async ({ page, browser }) => {
  await enterProjectNotes(page)
  await page.getByRole('textbox', { name: 'メモ本文', exact: true }).fill('消えてはいけない本文')
  await expect(page.locator('.note-save-state')).toHaveText('保存済み', { timeout: 15000 })
  // A fresh context excludes WebKit's per-process memory cache of the already loaded module.
  const context = await browser.newContext({
    storageState: await page.context().storageState({ indexedDB: true }),
  })
  try {
    const restored = await context.newPage()
    await restored.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }))
    const chunk = /\/assets\/note-editor-[^/]+\.js(?:\?|$)/
    let intercepted = false
    let networkRestored = false
    await context.route(chunk, (route) => {
      if (networkRestored && new URL(route.request().url()).searchParams.has('retry'))
        return route.continue()
      intercepted = true
      return route.fulfill({ status: 404, body: 'not found' })
    })
    await restored.goto(page.url())
    await expect(restored.getByRole('heading', { name: '標準メモ検証' })).toBeVisible()
    await expect(restored.getByRole('alert')).toContainText('メモを開けませんでした')
    expect(intercepted).toBe(true)
    // Simulate WebKit retaining the canonical module failure after connectivity returns.
    networkRestored = true
    await restored.getByRole('button', { name: '再読み込み', exact: true }).click()
    await expect(restored.getByRole('textbox', { name: 'メモ本文', exact: true })).toHaveText(
      '消えてはいけない本文',
    )
  } finally {
    await context.close()
  }
})

test('標準メモに貼り付けた明朝体はゴシックで表示し、他の書式は保持する', async ({ page }) => {
  await enterProjectNotes(page)
  const editor = page.getByRole('textbox', { name: 'メモ本文', exact: true })
  await editor.focus()
  await editor.evaluate((node) => {
    const data = new DataTransfer()
    data.setData('text/html', '<p><strong><span style="font-family: serif !important; font-size: 24px; color: rgb(128, 0, 0)">本文 Aa</span></strong></p>')
    node.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  })
  const span = editor.locator('span[style]')
  const check = async () => {
    await expect(editor.locator('strong')).toHaveText('本文 Aa')
    await expect(span).toHaveText('本文 Aa')
    await expect(span).toHaveCSS('font-family', /^["']?Noto Sans JP Variable["']?,/)
    await expect(span).toHaveCSS('font-size', '24px')
    await expect(span).toHaveCSS('color', 'rgb(128, 0, 0)')
  }
  await check()
  await expect(page.locator('.note-save-state')).toHaveText('保存済み', { timeout: 15000 })
  await page.reload()
  await check()
})
