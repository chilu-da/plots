import { test, expect } from '@playwright/test'

test('TXTとMarkdownの本文をファイル一覧・横断検索・プレビュー内で検索する', async ({ page }) => {
  const keyword = '限定検索語' + crypto.randomUUID().slice(0, 8)
  const name = '検索用-' + crypto.randomUUID().slice(0,8)
  const txt = name + '.txt'
  const md = name + '.md'
  await page.goto('/#/files')
  await expect(page.getByRole('heading', { name: 'ファイル', exact: true })).toBeVisible()
  await page.getByLabel('ファイルを選択').setInputFiles([
    { name: txt, mimeType: 'text/plain', buffer: Buffer.from('最初 ' + keyword + '\n二番 ' + keyword) },
    { name: md, mimeType: 'application/octet-stream', buffer: Buffer.from('# Markdown\n' + keyword) },
  ])
  await expect(page.getByRole('button', { name: txt, exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: md, exact: true })).toBeVisible()
  await page.getByRole('searchbox', { name: 'ファイル・フォルダを検索' }).fill(keyword)
  await expect(page.getByRole('button', { name: txt, exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: md, exact: true })).toBeVisible()
  await page.getByRole('button', { name: txt, exact: true }).click()
  await expect(page.getByRole('searchbox', { name: 'ファイル内を検索' })).toHaveValue(keyword)
  await expect(page.locator('.file-find-count')).toHaveText('1 / 2')
  await page.getByRole('button', { name: '次の一致' }).click()
  await expect(page.locator('.file-find-count')).toHaveText('2 / 2')
  await page.getByRole('button', { name: '前の一致' }).click()
  await expect(page.locator('.file-find-count')).toHaveText('1 / 2')
  await expect(page.locator('mark[data-current=true]')).toHaveText(keyword)
  await page.getByRole('button', { name: '閉じる', exact: true }).click()
  await page.getByRole('button', { name: '横断検索' }).click()
  await page.getByRole('searchbox', { name: '名前・内容・タグを検索' }).fill(keyword)
  await expect(page.locator('.search-results').getByRole('link', { name: txt + ' ファイル' })).toBeVisible()
  await page.getByRole('link', { name: '検索結果をすべて表示' }).click()
  await expect(page.locator('main').getByRole('link', { name: md, exact: true })).toBeVisible()
  await page.locator('main').getByRole('link', { name: md, exact: true }).click()
  await expect(page.getByRole('searchbox', { name: 'ファイル内を検索' })).toHaveValue(keyword)
  await expect(page.locator('mark[data-current=true]')).toHaveText(keyword)
})
