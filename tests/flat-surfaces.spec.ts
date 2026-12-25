import { test, expect } from '@playwright/test'

for (const theme of ['light', 'dark'] as const) {
  test(`背景とフラットな選択表示: ${theme}`, async ({ page }) => {
    await page.addInitScript((value) => localStorage.setItem('theme', value), theme)
    const base = theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(31, 32, 33)'
    const muted = theme === 'light' ? 'rgb(242, 242, 242)' : 'rgb(44, 45, 46)'
    await page.goto('/')
    const header = page.getByRole('banner')
    await expect(page.locator('body')).toHaveCSS('background-color', base)
    await expect(header).toHaveCSS('background-color', base)
    await page.getByRole('button', { name: '新規作成', exact: true }).click()
    await page.getByLabel('プロジェクト名', { exact: true }).fill('画面確認 ' + crypto.randomUUID())
    await page.getByRole('button', { name: '作成', exact: true }).click()
    const nav = header.getByRole('navigation', { name: 'プロジェクト内' })
    for (const name of ['ファイル', 'タスク', 'メモ', '連携', 'チャット']) {
      const link = nav.getByRole('link', { name, exact: true })
      await link.click()
      await expect(link).toHaveAttribute('aria-current', 'page')
      await expect(header).toHaveCSS('background-color', base)
      await expect(nav).toHaveCSS('background-color', base)
      await expect(link).toHaveCSS('background-color', muted)
      await expect(link).toHaveCSS('box-shadow', 'none')
      expect(await link.evaluate((el) => getComputedStyle(el, '::after').content)).toBe('none')
    }
    await header.getByRole('button', { name: 'アカウント', exact: true }).click()
    await page.getByRole('link', { name: '設定', exact: true }).click()
    await expect(header).toHaveCSS('background-color', base)
    await page.getByRole('link', { name: '外観' }).click()
    await expect(header).toHaveCSS('background-color', base)
    await expect(page.locator('body')).toHaveCSS('background-color', base)
  })
}
