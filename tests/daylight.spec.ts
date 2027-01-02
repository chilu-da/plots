import { test, expect } from '@playwright/test'

test('設定の太陽・月で昼夜を切り替え、途中の外観を画面移動・再起動後も保持する', async ({
  page,
}, info) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const paints: string[] = []
  page.on('response', (res) => {
    if (/\/assets\/daylight\/plate-/.test(res.url()) && res.ok()) paints.push(res.url())
  })
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await page.goto('/#/settings')
  await page.getByRole('link', { name: /外観.*ダーク/ }).click()
  const slider = page.getByRole('slider', { name: /^モード/ })
  await expect(slider).toHaveAttribute('aria-valuenow', '100')
  await expect(page.locator('daylight-mode canvas')).toHaveCSS('opacity', '1')
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(31, 32, 33)')
  if (info.project.name === 'mobile') await slider.tap()
  else await slider.click()
  await expect(slider).toHaveAttribute('aria-valuenow', '0')
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  const box = await slider.boundingBox()
  if (!box) throw Error('Slider has no hit area')
  const x = box.x + box.width * 0.75,
    y = box.y + box.height * 0.3
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - box.width * 0.32, y, { steps: 6 })
  await page.mouse.up()
  const value = Number(await slider.getAttribute('aria-valuenow'))
  expect(value).toBeGreaterThan(45)
  expect(value).toBeLessThan(55)
  const body = await page.locator('body').evaluate((e) => getComputedStyle(e).backgroundColor)
  await page.getByRole('link', { name: '設定に戻る' }).click()
  await expect(page.getByRole('link', { name: /外観.*中間/ })).toBeVisible()
  await page.goto('/#/projects')
  await page.reload()
  await expect(page.getByRole('heading', { name: 'プロジェクト', exact: true })).toBeVisible()
  await expect(page.locator('body')).toHaveCSS('background-color', body)
  await page.goto('/#/settings/appearance')
  await expect(slider).toHaveAttribute('aria-valuenow', String(value))
  await slider.press('End')
  await expect(slider).toHaveAttribute('aria-valuenow', '100')
  await page.reload()
  await expect(slider).toHaveAttribute('aria-valuenow', '100')
  expect(paints.length).toBeGreaterThan(0)
  expect(errors).toEqual([])
})

test('風景を描画できない場合も操作と保存ができる', async ({ page }) => {
  await page.addInitScript(() => {
    const orig = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: any[]) {
      if (this.getRootNode() instanceof ShadowRoot) return null
      return Reflect.apply(orig, this, args)
    } as typeof orig
  })
  await page.goto('/#/settings/appearance')
  const slider = page.locator('input[type=range][aria-label=モード]')
  await expect(slider).toBeVisible()
  await slider.press('Home')
  await expect(page.locator('html')).not.toHaveClass(/dark/)
  await page.reload()
  await expect(slider).toHaveValue('0')
})
