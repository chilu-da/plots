import { expect, test, type Page } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
async function createProject(page: Page, tags?: string) {
  await page.goto('/')
  const name = '並べ替えテスト ' + crypto.randomUUID().slice(0, 8)
  await button(page, '新規作成').click()
  await page.getByLabel('プロジェクト名').fill(name)
  if (tags) await page.getByLabel('タグ').fill(tags)
  await button(page, '作成').click()
  await expect(page.locator('header h1')).toHaveText(name)
  return name
}
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
}

for (const theme of ['light', 'dark'] as const) {
  test(
    'プロジェクトのタグを各表示でチップにし、編集、検索、長文表示を維持: ' + theme,
    async ({ page }) => {
      await page.addInitScript((v) => localStorage.setItem('theme', v), theme)
      const tag = '長いタグ' + 'A'.repeat(36)
      const name = await createProject(page, '企画 ' + tag)
      const chips = page.locator('main .project-tag')
      await expect(chips).toHaveText(['企画', tag])
      await expect(chips.first()).toHaveCSS('border-radius', '8px')
      await expect(chips.first()).toHaveCSS(
        'background-color',
        theme === 'light' ? 'rgb(229, 229, 230)' : 'rgb(59, 60, 61)',
      )
      for (const width of [320, 390, 768, 1280]) {
        await page.setViewportSize({ width, height: 800 })
        await noOverflow(page)
      }
      await page.goto('/#/projects')
      const projectChips = page.locator('.prow .name').filter({ hasText: name }).locator('.project-tag')
      for (const view of ['リスト表示', 'グリッド表示']) {
        await button(page, view).click()
        await expect(projectChips).toHaveText(['企画', tag])
        await page.setViewportSize({ width: 320, height: 800 })
        await noOverflow(page)
        await page.setViewportSize({ width: 1280, height: 800 })
        await noOverflow(page)
      }
      await button(page, '横断検索').click()
      await page.getByRole('searchbox', { name: '名前・内容・タグを検索' }).fill(tag)
      await page.locator('.search-results a').filter({ hasText: name }).click()
      await page.getByRole('banner').getByRole('button', { name, exact: true }).click()
      await page.getByRole('menuitem', { name: 'プロジェクト設定', exact: true }).click()
      await expect(page.getByLabel('タグ')).toHaveValue('企画 ' + tag)
      await page.getByLabel('タグ').fill('新規タグ')
      await button(page, '保存').click()
      await expect(chips).toHaveText(['新規タグ'])
      await page.reload()
      await expect(chips).toHaveText(['新規タグ'])
      await page.getByRole('banner').getByRole('button', { name, exact: true }).click()
      await page.getByRole('menuitem', { name: 'プロジェクト設定', exact: true }).click()
      await page.getByLabel('タグ').fill('')
      await button(page, '保存').click()
      await expect(chips).toHaveCount(0)
    },
  )
}

test('タスク全5列の昇降順・キーボード・絞り込み・端末幅', async ({ page }, info) => {
  await createProject(page)
  const projectURL = page.url()
  const tab = (name: string) =>
    page.getByRole('navigation', { name: 'プロジェクト内' }).getByRole('link', { name, exact: true })
  await tab('タスク').click()
  const fixtures = [
    ['作業10', '完了', '高', '2027-02-01', '担当10'],
    ['作業2', '未着手', '低', '2026-12-01', '担当2'],
    ['作業3', '進行中', '中', '2027-01-01', '担当3'],
    ['作業11', '保留', '高', '', ''],
  ]
  for (const [name, state, priority, due, owner] of fixtures) {
    await button(page, 'タスクを追加').click()
    await page.getByLabel('タスク名').fill(name)
    await page.getByRole('dialog').locator('select[name=state]').selectOption(state)
    await page.getByRole('dialog').locator('select[name=priority]').selectOption(priority)
    if (due) await page.getByRole('dialog').getByLabel('期日', { exact: true }).fill(due)
    if (owner) await page.getByLabel('担当者', { exact: true }).fill(owner)
    await button(page, '作成').click()
    await expect(page.locator('.task.row').filter({ hasText: name })).toBeVisible()
  }
  const names = page.locator('.task.row .name div > span')
  await expect(names).toHaveText(['作業11', '作業3', '作業2', '作業10'])
  const checks: [string, string[], string[]][] = [
    ['タスク', ['作業2', '作業3', '作業10', '作業11'], ['作業11', '作業10', '作業3', '作業2']],
    ['状態', ['作業2', '作業3', '作業11', '作業10'], ['作業10', '作業11', '作業3', '作業2']],
    ['優先度', ['作業2', '作業3', '作業11', '作業10'], ['作業11', '作業10', '作業3', '作業2']],
    ['期日', ['作業2', '作業3', '作業10', '作業11'], ['作業10', '作業3', '作業2', '作業11']],
    ['担当者', ['作業2', '作業3', '作業10', '作業11'], ['作業10', '作業3', '作業2', '作業11']],
  ]
  for (const [label, ascending, descending] of checks) {
    const asc = button(page, label + 'を昇順に並べ替える')
    const desc = button(page, label + 'を降順に並べ替える')
    await expect(asc).toBeVisible()
    if (info.project.name === 'mobile') await asc.tap()
    else {
      await asc.focus()
      await page.keyboard.press('Enter')
    }
    await expect(names).toHaveText(ascending)
    await expect(page.locator('[aria-sort=ascending]')).toContainText(label)
    await desc.click()
    await expect(names).toHaveText(descending)
    await expect(page.locator('[aria-sort=descending]')).toContainText(label)
    await expect(page.locator('[aria-sort]')).toHaveCount(1)
  }
  await page.getByLabel('タスクを絞り込む').selectOption('未完了')
  await expect(names).toHaveText(['作業3', '作業2', '作業11'])
  await page.getByLabel('タスクを絞り込む').selectOption('すべて')
  await page.goto(projectURL)
  await tab('タスク').click()
  await expect(names).toHaveText(['作業10', '作業3', '作業2', '作業11'])
  await page.reload()
  await expect(names).toHaveText(['作業10', '作業3', '作業2', '作業11'])
  for (const width of [320, 390, 768, 1000, 1280]) {
    await page.setViewportSize({ width, height: 850 })
    await noOverflow(page)
    await expect(
      page.getByRole('table', { name: 'タスク' }).getByRole('button', { name: /に並べ替える/ }),
    ).toHaveCount(5)
    const boxes = await page.locator('.task-sort-button').evaluateAll((els) =>
      els.map((el) => {
        const box = el.getBoundingClientRect()
        return { left: box.left, right: box.right, top: box.top, bottom: box.bottom }
      }),
    )
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i],
          b = boxes[j]
        expect(
          Math.min(a.right, b.right) - Math.max(a.left, b.left) <= 1 ||
            Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) <= 1,
        ).toBe(true)
      }
  }
  const results = await new AxeBuilder({ page })
    .include('.tasks')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(results.violations.map(({ id, nodes }) => [id, nodes.map((n) => n.target)])).toEqual([])
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%'
  })
  await noOverflow(page)
})
