import { test, expect, type Page } from '@playwright/test'

async function checkIcon(page: Page, scheme: 'light' | 'dark') {
  const icon = page.locator('head link[rel="icon"]')
  await expect(icon).toHaveCount(1)
  await expect(icon).toHaveAttribute('type', 'image/png')
  await expect(icon).toHaveAttribute('href', '/assets/brand/plot-tab-' + scheme + '-v3.png')
  await expect(page.locator('head link[rel="apple-touch-icon"]')).toHaveAttribute(
    'href',
    scheme === 'dark' ? '/apple-touch-icon.png?v=3' : '/assets/brand/plot-touch-light-v3.png',
  )
  // Decode the exact PNG in the browser and sample the visible artwork, not just the link.
  const pixels = await page.evaluate(async () => {
    const image = new Image()
    image.src = document.head.querySelector<HTMLLinkElement>('link[rel="icon"]')!.href
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 64
    const context = canvas.getContext('2d')!
    context.drawImage(image, 0, 0)
    return {
      size: [image.naturalWidth, image.naturalHeight],
      background: Array.from(context.getImageData(0, 0, 1, 1).data),
      mark: Array.from(context.getImageData(12, 40, 1, 1).data),
      accent: Array.from(context.getImageData(52, 48, 1, 1).data),
    }
  })
  const white = [255, 255, 255, 255]
  const black = [31, 32, 33, 255]
  expect(pixels).toEqual({
    size: [64, 64],
    background: scheme === 'dark' ? black : white,
    mark: scheme === 'dark' ? white : black,
    accent: [102, 162, 222, 255],
  })
}

test('ログイン・設定・プロジェクト・共有も同じPlotアイコンを使う', async ({ page }) => {
  for (const hash of [
    '#/projects',
    '#/settings/appearance',
    '#/p/example/tasks',
    '#/share/example/files',
    '#login-error',
  ]) {
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto('/' + hash)
    await checkIcon(page, 'dark')
    await page.emulateMedia({ colorScheme: 'light' })
    await checkIcon(page, 'light')
  }
})

test('スクリプト起動前のファビコンはダーク版に固定', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, colorScheme: 'dark' })
  const page = await context.newPage()
  try {
    await page.goto('http://127.0.0.1:4392/')
    const icon = page.locator('head link[rel="icon"]')
    await expect(icon).toHaveCount(1)
    await expect(icon).toHaveAttribute('href', '/assets/brand/plot-tab-dark-v3.png')
  } finally {
    await context.close()
  }
})
