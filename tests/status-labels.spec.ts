import { test, expect } from '@playwright/test'

const states = [['未着手', 'neutral'], ['進行中', 'active'], ['保留', 'hold'], ['完了', 'done']] as const

for (const theme of ['light', 'dark'] as const) {
  test(`進捗ラベルのアイコンを除去し、完了操作は維持する: ${theme}`, async ({ page }) => {
    await page.addInitScript((value) => localStorage.setItem('theme', value), theme)
    await page.goto('/')
    const name = '状態テスト ' + crypto.randomUUID()
    await page.getByRole('button', { name: '新規作成', exact: true }).click()
    await page.getByLabel('プロジェクト名', { exact: true }).fill(name)
    await page.getByRole('button', { name: '作成', exact: true }).click()
    await expect(page.getByRole('navigation', { name: 'プロジェクト内' })).toBeVisible()
    const overview = page.locator('main .bar > .state-mark')
    await expect(overview).toHaveText('進行中')
    await expect(overview).toHaveAttribute('data-tone', 'active')
    await expect(overview.locator('svg')).toHaveCount(0)
    await page.getByRole('navigation', { name: 'プロジェクト内' }).getByRole('link', { name: 'タスク' }).click()
    for (const [label, tone] of states) {
      await page.getByRole('button', { name: 'タスクを追加' }).click()
      await page.getByLabel('タスク名').fill('タスク ' + label)
      await page.getByRole('dialog').locator('select[name=state]').selectOption(label)
      await page.getByRole('button', { name: '作成', exact: true }).click()
      const row = page.locator('.task.row').filter({ hasText: 'タスク ' + label })
      await expect(row.locator('.state-mark')).toHaveText(label)
      await expect(row.locator('.state-mark')).toHaveAttribute('data-tone', tone)
      await expect(row.locator('.state-mark svg')).toHaveCount(0)
    }
    const unfinished = page.locator('.task.row').filter({ hasText: 'タスク 未着手' })
    await expect(unfinished.getByRole('button', { name: '完了にする' }).locator('svg')).toBeVisible()
    await unfinished.getByRole('button', { name: '完了にする' }).click()
    await expect(unfinished.locator('.state-mark')).toHaveText('完了')
    await expect(unfinished.getByRole('button', { name: '未着手に戻す' }).locator('svg')).toBeVisible()
    await page.goto('/#/projects')
    const project = page.locator('.prow.row').filter({ hasText: name })
    await expect(project.locator('.state-mark')).toHaveText('進行中')
    await expect(project.locator('.state-mark svg')).toHaveCount(0)
    await page.getByRole('button', { name: 'グリッド表示' }).click()
    await expect(project.locator('.state-mark')).toHaveText('進行中')
    await expect(project.locator('.state-mark svg')).toHaveCount(0)
  })

  test(`ログアウトの文字色と操作先を維持する: ${theme}`, async ({ page }) => {
    await page.addInitScript((value) => localStorage.setItem('theme', value), theme)
    await page.route('**/api/session', async (route) => {
      const response = await route.fetch()
      await route.fulfill({ json: { ...(await response.json()), storage: 'none' } })
    })
    await page.goto('/')
    const red = theme === 'light' ? 'rgb(165, 37, 37)' : 'rgb(255, 159, 159)'
    await page.getByRole('button', { name: 'アカウント', exact: true }).click()
    const logout = page.getByRole('button', { name: 'ログアウト', exact: true })
    await expect(logout).toHaveCSS('color', red)
    await expect(logout.locator('..')).toHaveAttribute('action', '/auth/logout')
    await page.getByRole('link', { name: 'アカウント情報' }).click()
    await expect(logout).toHaveCSS('color', red)
    await expect(logout.locator('..')).toHaveAttribute('action', '/auth/logout')
  })
}
