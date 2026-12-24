import { test, expect } from '@playwright/test'

for (const theme of ['light', 'dark']) {
  test(`login method marks: ${theme}`, async ({ page }) => {
    await page.addInitScript((value) => localStorage.setItem('theme', value), theme)
    await page.route('**/api/session', (route) => route.fulfill({ status: 401, json: {} }))
    await page.route('**/auth/status', (route) =>
      route.fulfill({
        json: {
          enabled: true,
          github: true,
          firebase: {
            apiKey: 'local-test-key',
            authDomain: 'localhost',
            projectId: 'plot-ui-test',
            appId: 'plot-ui-test',
          },
        },
      }),
    )
    await page.goto('/')
    const github = page.getByRole('link', { name: 'GitHub でログイン' })
    await expect(github).toHaveAttribute('href', '/auth/github/start')
    await expect(github.locator('svg[aria-hidden="true"]')).toBeVisible()
    const google = page.getByRole('button', { name: 'Google でログイン' })
    const mark = google.locator('img[alt=""]')
    await expect(mark).toBeVisible()
    await expect.poll(() => mark.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0)
    await expect(google).toHaveCSS('font-weight', '500')
    await expect(google).toHaveCSS('border-radius', '4px')
    await expect(google).toHaveCSS('column-gap', '10px')
    await expect(google).toHaveCSS('padding-left', '12px')
    await expect(google).toHaveCSS('font-size', '14px')
    await expect(google).toHaveCSS('color', theme === 'dark' ? 'rgb(227, 227, 227)' : 'rgb(31, 31, 31)')
    await expect(github.locator('svg')).toHaveCSS(
      'fill',
      theme === 'dark' ? 'rgb(255, 255, 255)' : 'rgb(0, 0, 0)',
    )
    await expect(mark).toHaveCSS('width', '20px')
    await page.evaluate(() =>
      document.fonts.load('500 14px "Google Sans Login"', 'Google').then(() => undefined),
    )
    expect(
      await page.evaluate(() => document.fonts.check('500 14px "Google Sans Login"', 'Google')),
    ).toBe(true)
    const googleBox = await google.boundingBox(),
      githubBox = await github.boundingBox()
    expect(googleBox!.height).toBe(githubBox!.height)
    expect(googleBox!.width).toBe(githubBox!.width)
    const email = page.getByRole('button', { name: 'メールでログイン' })
    await expect(email.locator('svg[aria-hidden="true"]')).toBeVisible()
    await email.click()
    await expect(page.getByRole('main').getByLabel('メールアドレス')).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(github).toHaveCount(0)
  })
}
