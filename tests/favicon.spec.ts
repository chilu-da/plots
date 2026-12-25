import { test, expect } from '@playwright/test'

test('ログイン・設定・プロジェクト・共有も同じPlotアイコンを使う', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  for (const hash of [
    '#/projects',
    '#/settings/appearance',
    '#/p/example/tasks',
    '#/share/example/files',
    '#login-error',
  ]) {
    await page.goto('/' + hash)
    const svg = page.locator('head link[rel="icon"][type="image/svg+xml"]')
    await expect(svg).toHaveAttribute('href', '/assets/brand/plot-dark.svg')
    await page.emulateMedia({ colorScheme: 'light' })
    await expect(svg).toHaveAttribute('href', '/assets/brand/plot-light.svg')
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect(page.locator('head link[rel="icon"][type="image/x-icon"]')).toHaveAttribute(
      'href',
      '/favicon.ico',
    )
    await expect(page.locator('head link[rel="apple-touch-icon"]')).toHaveAttribute(
      'href',
      '/apple-touch-icon.png',
    )
  }
})
