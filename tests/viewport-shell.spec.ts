import { test, expect } from '@playwright/test'

test('ホームのタブをサイドバーへ移し、長い一覧は画面内だけスクロールする', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/')
  const header = page.getByRole('banner')
  await expect(header.getByRole('navigation', { name: 'メイン' })).toHaveCount(0)
  await expect(header.getByText('Plot', { exact: true })).toHaveCount(0)
  await header.getByRole('button', { name: 'サイドバーを開く' }).click()
  await expect(header.getByText('Plot', { exact: true })).toHaveCount(0)
  const menu = page.getByRole('navigation', { name: 'サブメニュー' })
  for (const name of ['ホーム', 'ファイル', 'タスク', 'メモ', '受信箱', 'スター', 'ゴミ箱']) {
    await expect(menu.getByRole('link', { name, exact: true })).toBeVisible()
  }
  await header.getByRole('button', { name: 'サイドバーを閉じる' }).click()
  await page.getByRole('button', { name: '新規作成', exact: true }).click()
  const name = 'スクロール ' + crypto.randomUUID()
  await page.getByLabel('プロジェクト名', { exact: true }).fill(name)
  const created = page.waitForResponse(
    (r) => r.url().endsWith('/api/changes') && r.request().method() === 'POST' && r.ok(),
  )
  await page.getByRole('button', { name: '作成', exact: true }).click()
  await expect(page.locator('header h1')).toHaveText(name)
  const project = (await (await created).json()).item.id
  await expect(page.locator('.notice')).toHaveCount(0)
  const origin = new URL(page.url()).origin
  const post = async (data: Record<string, unknown>) => {
    const res = await page.request.post('/api/changes', {
      headers: { 'X-Projects': '1', origin },
      data: { data, base: 0, op: crypto.randomUUID() },
    })
    expect(res.ok(), await res.text()).toBeTruthy()
  }
  for (let i = 0; i < 35; i++) {
    await post({
      id: crypto.randomUUID(),
      project,
      kind: 'file',
      name: '検証ファイル ' + i,
      url: 'https://123.gigafile.nu/1227-0123456789abcdef',
    })
  }
  await post({
    id: crypto.randomUUID(),
    project,
    kind: 'task',
    name: 'カテゴリ確認タスク',
    deleted: true,
  })
  await post({
    id: crypto.randomUUID(),
    project,
    kind: 'folder',
    name: 'カテゴリ確認フォルダ',
    deleted: true,
  })
  await page.reload()
  const tabs = header.getByRole('navigation', { name: 'プロジェクト内' })
  await tabs.getByRole('link', { name: 'ファイル' }).click()
  await expect(page.getByRole('button', { name: '検証ファイル 0', exact: true })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 780 })
  const main = page.getByRole('main')
  const before = await header.boundingBox()
  const frameBefore = await page.locator('#root').boundingBox()
  await main.evaluate((el) => el.scrollTo(0, el.scrollHeight))
  expect(await main.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  expect(await header.boundingBox()).toEqual(before)
  expect(await page.locator('#root').boundingBox()).toEqual(frameBefore)
  expect(
    await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1),
  ).toBeTruthy()
  await header.getByRole('button', { name: 'サイドバーを開く' }).click()
  await menu.getByRole('link', { name: 'ホーム', exact: true }).click()
  await expect(page).toHaveURL(/#\/projects$/)
  await header.getByRole('button', { name: 'サイドバーを開く' }).click()
  await menu.getByRole('link', { name: 'ゴミ箱' }).click()
  const categories = page.getByRole('tablist', { name: 'ゴミ箱のカテゴリ' })
  await expect(categories.getByRole('tab')).toHaveCount(7)
  await categories.getByRole('tab', { name: 'タスク', exact: true }).click()
  await expect(page.getByRole('checkbox', { name: 'カテゴリ確認タスクを選択' })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: 'カテゴリ確認フォルダを選択' })).toHaveCount(0)
  await page.getByRole('checkbox', { name: 'カテゴリ確認タスクを選択' }).check()
  await categories.getByRole('tab', { name: 'フォルダ', exact: true }).click()
  await expect(page.getByRole('checkbox', { name: 'カテゴリ確認フォルダを選択' })).toBeVisible()
  await expect(page.getByText('1件選択中')).toHaveCount(0)
})
