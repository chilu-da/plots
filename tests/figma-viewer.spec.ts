import { test, expect } from '@playwright/test'
test('Figmaファイルを登録して実レイヤーを選びプレビューを切り替える', async ({ page: p }) => {
  await p.route('**/api/session', async (r) => {
    const res = await r.fetch()
    await r.fulfill({ json: { ...(await res.json()), connections: ['figma'] } })
  })
  let selections = 0
  await p.route('**/api/resources/figma?view=works', (r) =>
    r.fulfill({
      json: {
        items: [
          { name: 'Design', target: 'https://www.figma.com/file/fileA', detail: 'Design team' },
          { name: 'FigJam', target: 'https://www.figma.com/board/fileB', detail: 'Design team' },
          { name: '旧プロジェクト', target: 'https://www.figma.com/files/project/125' },
        ],
      },
    }),
  )
  await p.route('**/api/figma-picker/file/fileA', (r) => {
    selections++
    return r.fulfill({ json: { name: '採用作品', target: 'https://www.figma.com/design/fileA' } })
  })
  await p.route(/\/figma-tree\?/, (r) => {
    expect(new URL(r.request().url()).searchParams.get('file')).toBe('fileA')
    return r.fulfill({
      json: {
        name: 'デザイン',
        truncated: false,
        pages: [
          {
            id: '1:1',
            name: 'ページ',
            type: 'CANVAS',
            children: [
              {
                id: '1:2',
                name: 'カード',
                type: 'FRAME',
                children: [{ id: '1:3', name: 'ボタン', type: 'COMPONENT', children: [] }],
              },
            ],
          },
        ],
      },
    })
  })
  let inventoryCalls = 0
  await p.route(/\/figma-components\?/, (r) => {
    inventoryCalls++
    return r.fulfill({
      json: { components: [{ id: '9:1', name: '未使用のボタン', type: 'COMPONENT' }] },
    })
  })
  await p.route(/\/figma-image\?/, (r) =>
    r.fulfill({
      contentType: 'image/png',
      body: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZkAAAAASUVORK5CYII=',
        'base64',
      ),
    }),
  )
  await p.goto('/')
  await p.getByRole('button', { name: '新規作成', exact: true }).click()
  await p.getByLabel('プロジェクト名', { exact: true }).fill('デザイン ' + Date.now())
  await p.getByRole('button', { name: '作成', exact: true }).click()
  await p
    .getByRole('navigation', { name: 'プロジェクト内' })
    .getByRole('link', { name: '連携', exact: true })
    .click()
  await p.getByRole('link', { name: '連携先を追加' }).click()
  await p.getByRole('link', { name: 'Figma / FigJam' }).click()
  await expect(p.getByRole('button', { name: 'Designを追加' })).toBeVisible()
  await expect(p.getByRole('button', { name: 'FigJamを追加' })).toBeVisible()
  await expect(p.getByRole('button', { name: /旧プロジェクト/ })).toHaveCount(0)
  await p.getByRole('button', { name: 'Designを追加' }).click()
  await expect(p.getByRole('heading', { name: '採用作品' })).toBeVisible()
  expect(selections).toBe(1)
  const sidebar = p.getByRole('complementary', { name: 'Figmaレイヤー' })
  await expect(sidebar).toBeVisible()
  expect(inventoryCalls).toBe(0)
  const narrow = (p.viewportSize()?.width || 0) <= 700
  if (narrow) await sidebar.getByRole('button', { name: 'カード', exact: true }).click()
  await expect(p.getByRole('img', { name: 'カードのプレビュー' })).toBeVisible()
  if (narrow) await p.getByRole('button', { name: '戻る', exact: true }).click()
  await sidebar.getByRole('button', { name: '展開 カード' }).click()
  await sidebar.getByRole('button', { name: 'ボタン', exact: true }).click()
  await expect(p.getByRole('img', { name: 'ボタンのプレビュー' })).toBeVisible()
  if (narrow) {
    await expect(sidebar).not.toBeVisible()
    await p.getByRole('button', { name: '戻る', exact: true }).click()
  }
  await sidebar.getByRole('button', { name: 'コンポーネント', exact: true }).click()
  await sidebar.getByRole('button', { name: '未使用のボタン', exact: true }).click()
  expect(inventoryCalls).toBe(1)
  await expect(p.getByRole('img', { name: '未使用のボタンのプレビュー' })).toBeVisible()
})
