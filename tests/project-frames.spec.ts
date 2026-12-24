import { test, expect, type Page } from '@playwright/test'

async function project(page: Page) {
  const name = '編集部 ' + crypto.randomUUID()
  await page.goto('/')
  await page.getByRole('button', { name: '新規作成', exact: true }).click()
  await page.getByLabel('プロジェクト名').fill(name)
  await page.getByRole('button', { name: '作成', exact: true }).click()
  return name
}

test('プロジェクトは専用ヘッダーとタブに切り替わり、設定も独立した階層を開く', async ({ page }) => {
  const name = await project(page)
  const header = page.getByRole('banner')
  const tabs = header.getByRole('navigation', { name: 'プロジェクト内' })
  await expect(header.getByRole('heading', { name, exact: true })).toBeVisible()
  await expect(tabs.getByRole('link')).toHaveText([
    '概要',
    'ファイル',
    'タスク',
    'メモ',
    '連携',
    'チャット',
    'メンバー',
  ])
  await expect(page.getByRole('navigation', { name: 'メイン', exact: true })).toHaveCount(0)
  await expect(header.getByRole('button', { name: '横断検索' })).toBeVisible()
  await expect(header.getByRole('button', { name: 'アカウント', exact: true })).toBeVisible()
  await tabs.getByRole('link', { name: 'タスク' }).click()
  await page.reload()
  await expect(tabs.getByRole('link', { name: 'タスク' })).toHaveAttribute('aria-current', 'page')
  for (const width of [320, 390, 820, 821, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
    if (width <= 500)
      expect(await tabs.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy()
  }
  await header.getByRole('button', { name: 'アカウント', exact: true }).click()
  await page.getByRole('link', { name: '設定', exact: true }).click()
  await expect(header.getByRole('heading', { name: '設定', exact: true })).toBeVisible()
  await expect(header.getByRole('navigation')).toHaveCount(0)
  await page.getByRole('link', { name: '外観' }).click()
  await page.reload()
  await expect(header.getByRole('heading', { name: '外観' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'ストレージ' })).toHaveCount(0)
  await page.getByRole('link', { name: '設定に戻る' }).click()
  await expect(page.getByRole('link', { name: 'ストレージ' })).toBeVisible()
})

test('プレビューは幅広では右、狭幅では単独。戻ると絞り込みが残る', async ({ page }) => {
  await project(page)
  const tabs = page.getByRole('navigation', { name: 'プロジェクト内' })
  await tabs.getByRole('link', { name: 'ファイル' }).click()
  await page.locator('input[type=file]').setInputFiles(
    ['A', 'B'].map((n) => ({
      name: n + '.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from(n + 'の本文'),
    })),
  )
  await page.getByRole('searchbox', { name: 'ファイル・フォルダを検索' }).fill('.txt')
  const openA = page.getByRole('button', { name: 'A.txt', exact: true })
  await openA.click()
  await expect(page).toHaveURL(/preview=/)
  const pane = page.getByRole('complementary', { name: 'A.txt' })
  await expect(pane.getByText('Aの本文')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const width = page.viewportSize()!.width
  if (width >= 1000) {
    expect((await pane.boundingBox())!.x).toBeGreaterThan((await openA.boundingBox())!.x)
    await page.getByRole('button', { name: 'B.txt', exact: true }).click()
    await expect(page.getByRole('complementary', { name: 'B.txt' }).getByText('Bの本文')).toBeVisible()
  } else await expect(openA).not.toBeVisible()
  await page.goBack()
  await expect(openA).toBeVisible()
  await expect(page.getByRole('searchbox', { name: 'ファイル・フォルダを検索' })).toHaveValue('.txt')
  await page.goForward()
  await expect(page.locator('.split-detail')).toBeVisible()
  await page.reload()
  await expect(page.locator('.split-detail')).toBeVisible()
  await page.getByRole('button', { name: '閉じる', exact: true }).click()
  await expect(page.locator('.split-detail')).toHaveCount(0)
})
