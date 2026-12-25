import { test, expect } from '@playwright/test'

test('GitHubブランチから先頭コミットの変更差分を開き、元に戻る。エラー時だけ再読込', async ({
  page,
}) => {
  const sha = 'e'.repeat(40),
    loads: string[] = [],
    details: string[] = []
  const longFile = 'src/' + 'SomeComponent'.repeat(20) + '.tsx'
  let failCommit = true
  await page.route('**/api/session', async (r) => {
    const s = await r.fetch()
    await r.fulfill({ json: { ...(await s.json()), role: 'owner', connections: ['github'] } })
  })
  await page.route('**/api/resources/github', (r) =>
    r.fulfill({ json: { items: [{ name: 'fixture/plot', target: 'fixture/plot' }] } }),
  )
  await page.route(/\/api\/services\/[^/]+$/, (r) => {
    const { kind } = r.request().postDataJSON()
    loads.push(kind)
    return r.fulfill({
      json: kind === 'ブランチ' ? [{ type: 'ブランチ', label: 'feat/detail-v2', sha }] : [],
    })
  })
  await page.route(/\/api\/services\/[^/]+\/detail\?/, (r) => {
    const q = new URL(r.request().url()).searchParams
    const kind = q.get('kind')!,
      ref = q.get('ref')
    details.push(kind)
    if (kind === 'ブランチ') {
      expect(ref).toBe('feat/detail-v2')
      return r.fulfill({
        json: {
          title: 'feat/detail-v2',
          headSha: sha,
          body: '検索欄を見直す',
          facts: [
            ['ブランチ保護', 'あり'],
            ['必須チェック', 'build'],
            ['先頭のコミット', sha],
          ],
          authoredAt: '2026-12-01T00:00:00Z',
        },
      })
    }
    expect(kind).toBe('コミット')
    expect(ref).toBe(sha)
    if (failCommit) {
      failCommit = false
      return r.fulfill({ status: 502, json: { error: '詳細を取得できませんでした。' } })
    }
    return r.fulfill({
      json: {
        title: '検索欄を見直す',
        body: '理由\n\n追加の説明',
        facts: [
          ['作成者', '設計担当'],
          ['SHA', sha],
        ],
        changes: [
          {
            name: longFile,
            previousName: 'src/old.tsx',
            status: '名前変更',
            additions: 4,
            deletions: 1,
            patch: '@@\n-old\n+<span>new</span>',
          },
        ],
        authoredAt: '2026-12-01T00:00:00Z',
      },
    })
  })
  await page.goto('/')
  await page.getByRole('button', { name: '新規作成', exact: true }).click()
  await page.getByLabel('プロジェクト名').fill('GitHub詳細' + Date.now())
  await page.getByRole('button', { name: '作成', exact: true }).click()
  await page
    .getByRole('navigation', { name: 'プロジェクト内' })
    .getByRole('link', { name: '連携', exact: true })
    .click()
  await page.getByRole('link', { name: '連携先を追加' }).click()
  await page.getByRole('link', { name: 'GitHub', exact: true }).click()
  await page.getByRole('button', { name: 'fixture/plotを追加' }).click()
  await expect.poll(() => loads).toEqual(['PR'])
  await expect(page.getByRole('button', { name: '連携先を更新' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '再読み込み' })).toHaveCount(0)
  await page
    .getByRole('navigation', { name: '連携先の項目' })
    .getByRole('link', { name: 'ブランチ' })
    .click()
  await expect(page.getByRole('link', { name: 'feat/detail-v2' })).toBeVisible()
  expect(details).toEqual([])
  await page.getByRole('link', { name: 'feat/detail-v2' }).click()
  const pane = page.getByRole('complementary', { name: 'fixture/plot' })
  await expect(pane.getByText('必須チェック', { exact: true })).toBeVisible()
  await expect(pane.getByText('build', { exact: true })).toBeVisible()
  expect(details).toEqual(['ブランチ'])
  await pane.getByRole('link', { name: 'コミットの変更を見る' }).click()
  await pane.getByRole('button', { name: '再読み込み' }).click()
  await expect(pane.getByText('設計担当', { exact: true })).toBeVisible()
  await expect(pane.getByText('変更前: src/old.tsx', { exact: true })).toBeVisible()
  const file = pane.locator('summary').filter({ hasText: longFile })
  await file.click()
  await expect(pane.locator('pre code')).toContainText('+<span>new</span>')
  await expect(page.getByRole('button', { name: '再読み込み' })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  expect(details).toEqual(['ブランチ', 'コミット', 'コミット'])
  await pane.getByRole('link', { name: 'ブランチに戻る' }).click()
  await expect(pane.getByRole('link', { name: 'コミットの変更を見る' })).toBeVisible()
  expect(loads).toEqual(['PR', 'ブランチ'])
  await expect(page.getByRole('dialog')).toHaveCount(0)
})
