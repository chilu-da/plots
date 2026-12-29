import { test, expect } from '@playwright/test'

test('TXTとMarkdownの本文をファイル一覧・横断検索・プレビュー内で検索する', async ({ page }) => {
  const keyword = '限定検索語' + crypto.randomUUID().slice(0, 8)
  const name = '検索用-' + crypto.randomUUID().slice(0, 8)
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
  await expect(
    page.locator('.search-results').getByRole('link', { name: txt + ' ファイル' }),
  ).toBeVisible()
  await page.getByRole('link', { name: '検索結果をすべて表示' }).click()
  await expect(page.locator('main').getByRole('link', { name: md, exact: true })).toBeVisible()
  await page.locator('main').getByRole('link', { name: md, exact: true }).click()
  await expect(page.getByRole('searchbox', { name: 'ファイル内を検索' })).toHaveValue(keyword)
  await expect(page.locator('mark[data-current=true]')).toHaveText(keyword)
})

function samplePDF(text: string) {
  const stream = 'BT /F1 20 Tf 40 100 Td (' + text + ') Tj ET'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 180] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = [0]
  objects.forEach((object, i) => {
    offsets.push(Buffer.byteLength(pdf))
    pdf += i + 1 + ' 0 obj\n' + object + '\nendobj\n'
  })
  const xref = Buffer.byteLength(pdf)
  pdf +=
    'xref\n0 6\n0000000000 65535 f \n' +
    offsets
      .slice(1)
      .map((n) => String(n).padStart(10, '0') + ' 00000 n \n')
      .join('')
  pdf += 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF'
  return Buffer.from(pdf)
}

test('PDF本文とPNG/JPEGのOCRが検索結果に現れる', async ({ page }) => {
  test.setTimeout(120000)
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 900
    canvas.height = 200
    const context = canvas.getContext('2d')!
    context.fillStyle = 'white'
    context.fillRect(0, 0, 900, 200)
    context.font = 'bold 72px sans-serif'
    context.fillStyle = 'black'
    context.fillText('ORCHARD SEARCH', 30, 120)
    return [canvas.toDataURL('image/png'), canvas.toDataURL('image/jpeg')]
  })
  await page.goto('/#/files')
  await page.getByLabel('ファイルを選択').setInputFiles([
    { name: 'sample.pdf', mimeType: 'application/pdf', buffer: samplePDF('PDF CONTENT UNIQUE') },
    { name: 'scan.png', mimeType: 'image/png', buffer: Buffer.from(image[0].split(',')[1], 'base64') },
    { name: 'scan.jpeg', mimeType: 'image/jpeg', buffer: Buffer.from(image[1].split(',')[1], 'base64') },
  ])
  await expect(page.getByRole('button', { name: 'sample.pdf', exact: true })).toBeVisible()
  const search = page.getByRole('searchbox', { name: 'ファイル・フォルダを検索' })
  await search.fill('PDF CONTENT UNIQUE')
  await expect(page.getByRole('button', { name: 'sample.pdf', exact: true })).toBeVisible({
    timeout: 30000,
  })
  await page.getByRole('button', { name: 'sample.pdf', exact: true }).click()
  await expect(page.getByRole('searchbox', { name: 'ファイル内を検索' })).toHaveValue(
    'PDF CONTENT UNIQUE',
  )
  await expect(page.locator('canvas[aria-label="1ページ"]')).toBeVisible()
  await expect(page.getByText('1ページ', { exact: true })).toBeVisible({ timeout: 30000 })
  await page.getByRole('button', { name: '閉じる', exact: true }).click()
  await search.fill('ORCHARD SEARCH')
  await expect(page.getByRole('button', { name: 'scan.png', exact: true })).toBeVisible({
    timeout: 90000,
  })
  await expect(page.getByRole('button', { name: 'scan.jpeg', exact: true })).toBeVisible({
    timeout: 90000,
  })
  await page.getByRole('button', { name: '横断検索' }).click()
  const globalSearch = page.getByRole('searchbox', { name: '名前・内容・タグを検索' })
  await globalSearch.fill('ORCHARD SEARCH')
  await expect(
    page.locator('.search-results').getByRole('link', { name: 'scan.png ファイル' }),
  ).toBeVisible({ timeout: 30000 })
  await expect(
    page.locator('.search-results').getByRole('link', { name: 'scan.jpeg ファイル' }),
  ).toBeVisible()
  await globalSearch.fill('PDF CONTENT UNIQUE')
  await expect(
    page.locator('.search-results').getByRole('link', { name: 'sample.pdf ファイル' }),
  ).toBeVisible({ timeout: 30000 })
})

test('PDFを全画面で閲覧し、拡大・縮小して元の画面へ戻れる', async ({ page }) => {
  await page.goto('/#/files')
  await page.getByLabel('ファイルを選択').setInputFiles({
    name: 'fullscreen.pdf',
    mimeType: 'application/pdf',
    buffer: samplePDF('FULLSCREEN'),
  })
  await page.getByRole('button', { name: 'fullscreen.pdf', exact: true }).click()
  await expect(page.locator('canvas[aria-label="1ページ"]')).toBeVisible({ timeout: 30000 })
  await page.getByRole('button', { name: '全画面表示', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'PDF全画面表示' })
  await expect(dialog).toBeVisible()
  const canvas = dialog.locator('canvas')
  await expect(canvas).toBeVisible({ timeout: 30000 })
  const initial = await canvas.boundingBox()
  await dialog.getByRole('button', { name: '拡大', exact: true }).click()
  await expect.poll(async () => (await canvas.boundingBox())?.width || 0).toBeGreaterThan(initial!.width)
  await dialog.getByRole('button', { name: '縮小', exact: true }).click()
  await dialog.getByRole('button', { name: '全画面表示を終了' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('canvas[aria-label="1ページ"]')).toBeVisible()
})
