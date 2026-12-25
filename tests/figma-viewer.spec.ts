import { test, expect } from '@playwright/test'
test('Figmaファイルを登録して実レイヤーを選びプレビューを切り替える', async ({ page: p }) => {
  await p.route('**/api/session', async (r) => {
    const res = await r.fetch()
    await r.fulfill({ json: { ...(await res.json()), connections: ['figma'] } })
  })
  await p.route('**/api/resources/figma', (r) =>
    r.fulfill({
      json: {
        items: [{ name: 'デザインプロジェクト', target: 'https://www.figma.com/files/project/125' }],
      },
    }),
  )
  await p.route('**/api/resources/figma?folder=125', (r) =>
    r.fulfill({ json: { items: [{ name: 'Design', target: 'https://www.figma.com/design/fileA' }] } }),
  )
  await p.route(/\/figma-tree\?/, (r) =>
    r.fulfill({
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
    }),
  )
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
  await p.getByRole('button', { name: 'デザインプロジェクトを開く' }).click()
  await p.getByRole('button', { name: 'Designを追加' }).click()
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
