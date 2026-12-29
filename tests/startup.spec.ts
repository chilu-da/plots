import { expect, test } from '@playwright/test'

const bundle = '**/assets/index-*.js'
const gate = () => {
  let release!: () => void
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}
test('アプリの初期化を待つ間だけ、選択した外観のPlotロゴを表示する', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  const module = gate()
  const session = gate()
  await page.route(bundle, async (route) => {
    await module.promise
    await route.continue()
  })
  await page.route('**/api/session', async (route) => {
    await session.promise
    await route.continue()
  })
  try {
    await page.goto('/', { waitUntil: 'commit' })
    const staticScreen = page.locator('[data-plot-bootstrap]')
    const splash = page.getByRole('status', { name: 'Plotを読み込み中' })
    await expect(staticScreen).toBeVisible()
    await expect(splash.getByText('Plot', { exact: true })).toBeVisible()
    await expect(splash.locator('.plot-symbol-dark')).toBeVisible()
    await expect(splash).toHaveCSS('background-color', 'rgb(31, 32, 33)')
    module.release()
    await expect(staticScreen).toHaveCount(0)
    await expect(splash).toBeVisible()
    await expect(page.getByRole('banner')).toHaveCount(0)
    session.release()
    await expect(page.getByRole('banner')).toBeVisible()
    await expect(splash).toHaveCount(0)
    await page.goto('/#/tasks')
    await expect(page.locator('main[data-area="tasks"]')).toBeVisible()
    await expect(splash).toHaveCount(0)
  } finally {
    module.release()
    session.release()
  }
})

test('以前のライト外観が保存されていても起動時はダークに固定する', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.addInitScript(() => localStorage.setItem('theme', 'light'))
  const module = gate()
  await page.route(bundle, async (route) => {
    await module.promise
    await route.continue()
  })
  try {
    await page.goto('/#/tasks', { waitUntil: 'commit' })
    const splash = page.getByRole('status', { name: 'Plotを読み込み中' })
    await expect(splash.locator('.plot-symbol-dark')).toBeVisible()
    await expect(splash.locator('.plot-symbol-light')).toBeHidden()
    await expect(splash).toHaveCSS('background-color', 'rgb(31, 32, 33)')
    module.release()
    await expect(page.locator('main[data-area="tasks"]')).toBeVisible()
    await expect(splash).toHaveCount(0)
  } finally {
    module.release()
  }
})

test('初期バンドルの読込失敗は再試行に置き換わり、復帰できる', async ({ page }) => {
  await page.route(bundle, (route) => route.abort())
  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText('Plotを読み込めませんでした。')
  await expect(page.getByRole('status', { name: 'Plotを読み込み中' })).toHaveCount(0)
  await page.unroute(bundle)
  await page.getByRole('button', { name: '再読み込み' }).click()
  await expect(page.getByRole('banner')).toBeVisible()
  await expect(page.locator('.plot-startup')).toHaveCount(0)
})

test('未認証の場合は既存のログイン画面に進む', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ status: 401, json: {} }))
  await page.route('**/auth/status', (route) => route.fulfill({ status: 200, json: { enabled: true } }))
  await page.goto('/')
  await expect(page.locator('.login-brand')).toBeVisible()
  await expect(page.locator('.plot-startup')).toHaveCount(0)
})

test('一時的な初期化エラーはログイン画面ではなく再読み込みにし、認証を保持する', async ({ page }) => {
  await page.route('**/api/session', route => route.fulfill({ status: 503, json: {error: '一時的な通信エラー'} }))
  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText('一時的な通信エラー')
  await expect(page.locator('.login-brand')).toHaveCount(0)
  await page.unroute('**/api/session')
  await page.getByRole('button', { name: '再読み込み' }).click()
  await expect(page.getByRole('banner')).toBeVisible()
})
