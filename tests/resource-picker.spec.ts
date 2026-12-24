import { test, expect } from '@playwright/test'
test('対象選択→自動取得→コミットの右詳細→別の詳細→連携先から外す', async ({ page }) => {
  const sha = 'b'.repeat(40),
    title = '連携テスト' + Date.now()
  const loads: string[] = []
  let candidateLoads = 0
  await page.route('**/api/session', async (r) => {
    const response = await r.fetch()
    await r.fulfill({ json: { ...(await response.json()), role: 'owner', connections: ['github'] } })
  })
  await page.route('**/api/resources/github', (r) => {
    candidateLoads++
    return r.fulfill({
      json: { items: [{ name: 'dev/plot', target: 'dev/plot', detail: '分析ツール' }] },
    })
  })
  await page.route(/\/api\/services\/[^/]+$/, (r) => {
    const kind = r.request().postDataJSON().kind
    loads.push(kind)
    return r.fulfill({
      json: [
        { type: 'コミット', sha, label: '検索を改善', url: 'https://github.com/dev/plot/commit/' + sha },
        { type: 'Issue', id: '2', label: '#2 予定を引き継ぐ' },
      ].filter((row) => row.type === kind),
    })
  })
  await page.route(/\/api\/services\/[^/]+\/detail\?/, (r) =>
    r.fulfill({
      json: {
        title: '検索を改善',
        body: '検索語を保持する',
        facts: [['作成者', 'dev']],
        files: ['src/search.tsx'],
      },
    }),
  )
  await page.goto('/')
  await page.getByRole('button', { name: '新規作成', exact: true }).click()
  await page.getByLabel('プロジェクト名').fill(title)
  await page.getByRole('button', { name: '作成', exact: true }).click()
  await page
    .getByRole('navigation', { name: 'プロジェクト内' })
    .getByRole('link', { name: '連携', exact: true })
    .click()
  await page.getByRole('link', { name: '連携先を追加' }).click()
  await page.getByRole('link', { name: 'GitHub', exact: true }).click()
  await expect(page.getByRole('button', { name: 'dev/plotを追加' })).toBeVisible()
  await page.getByRole('link', { name: 'サービスの選択に戻る' }).click()
  await page.getByRole('link', { name: 'Figma / FigJam', exact: true }).click()
  await expect(page.getByRole('button', { name: 'dev/plotを追加' })).toHaveCount(0)
  await page.getByRole('link', { name: 'サービスの選択に戻る' }).click()
  await page.getByRole('link', { name: 'GitHub', exact: true }).click()
  await expect(page.getByRole('button', { name: 'dev/plotを追加' })).toBeVisible()
  expect(candidateLoads).toBe(2)
  await page.getByRole('searchbox', { name: '連携先を絞り込む' }).fill('plot')
  await page.getByRole('button', { name: 'dev/plotを追加' }).click()
  await page
    .getByRole('navigation', { name: '連携先の項目' })
    .getByRole('link', { name: 'コミット' })
    .click()
  await page.getByRole('link', { name: '検索を改善' }).click()
  const detail = page.getByRole('complementary', { name: 'dev/plot' })
  await expect(detail.getByText('検索語を保持する')).toBeVisible()
  await expect(detail.getByText('src/search.tsx')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '取得', exact: true })).toHaveCount(0)
  expect(loads).toContain('コミット')
  expect(loads).not.toContain('Issue')
  expect(loads).not.toContain('ブランチ')
  await page.reload()
  await expect(detail.getByText('検索語を保持する')).toBeVisible()
  await page.getByRole('button', { name: '閉じる' }).click()
  await page.getByRole('button', { name: 'dev/plotをこのプロジェクトから外す' }).click()
  await page.getByRole('button', { name: '外す', exact: true }).click()
  await expect(page.getByText('連携先はまだありません。')).toBeVisible()
})
