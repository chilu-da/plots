import { test, expect } from '@playwright/test'
test('Figmaの実API応答からページ・レイヤーを展開、画像を右側またはスマホ別画面に表示', async ({
  page,
}, info) => {
  const title = 'Figma fixture ' + Date.now()
  const pixel = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2WkcAAAAASUVORK5CYII=',
    'base64',
  )
  const mobile = info.project.name === 'mobile'
  await page.route('**/api/session', async (r) => {
    const response = await r.fetch()
    await r.fulfill({ json: { ...(await response.json()), role: 'owner', connections: ['figma'] } })
  })
  await page.route('**/api/resources/figma', (r) =>
    r.fulfill({
      json: { items: [{ name: 'Figma fixture', target: 'https://www.figma.com/files/project/125' }] },
    }),
  )
  await page.route(/\/api\/services\/[^/]+$/, (r) =>
    r.fulfill({
      json: [
        {
          type: 'デザイン',
          id: 'FixtureKey',
          label: 'Design fixture',
          url: 'https://www.figma.com/design/FixtureKey',
        },
      ],
    }),
  )
  await page.route(/\/api\/services\/[^/]+\/figma-tree\?/, (r) => {
    if (new URL(r.request().url()).searchParams.has('node'))
      return r.fulfill({
        json: {
          children: [{ id: '1:3', name: 'Button fixture', type: 'COMPONENT', expandable: false }],
        },
      })
    return r.fulfill({
      json: {
        name: 'Design fixture',
        pages: [
          {
            id: '0:1',
            name: 'Page fixture',
            type: 'CANVAS',
            expandable: true,
            children: [{ id: '1:2', name: 'Frame fixture', type: 'FRAME', expandable: true }],
          },
        ],
        components: [{ id: '1:3', name: 'Button fixture', type: 'COMPONENT', expandable: false }],
      },
    })
  })
  let failed = false
  await page.route(/\/api\/services\/[^/]+\/figma-image\?/, (r) => {
    if (!failed) {
      failed = true
      return r.fulfill({
        status: 502,
        json: { error: '画像を読み込めませんでした。再読み込みしてください。' },
      })
    }
    return r.fulfill({ contentType: 'image/png', body: pixel })
  })
  await page.goto('/')
  await page.getByRole('button', { name: '新規作成', exact: true }).click()
  await page.getByLabel('プロジェクト名').fill(title)
  await page.getByRole('button', { name: '作成', exact: true }).click()
  await page
    .getByRole('navigation', { name: 'プロジェクト内' })
    .getByRole('link', { name: '連携', exact: true })
    .click()
  await page.getByRole('link', { name: '連携先を追加' }).click()
  await page.getByRole('link', { name: 'Figma / FigJam', exact: true }).click()
  await page.getByRole('button', { name: 'Figma fixtureを追加' }).click()
  await page.getByRole('link', { name: 'Design fixture' }).click()
  await page.getByRole('button', { name: 'Frame fixtureを展開' }).click()
  const layer = page.getByRole('button', { name: 'Button fixture', exact: true })
  await layer.click()
  await expect(page.getByRole('alert')).toHaveText(
    '画像を読み込めませんでした。再読み込みしてください。',
  )
  await page.getByRole('button', { name: 'プレビューを再読み込み' }).click()
  const img = page.getByRole('img', { name: 'Button fixture のプレビュー' })
  await expect(img).toBeVisible()
  if (mobile) {
    await expect(page.getByRole('complementary', { name: 'レイヤー一覧' })).toBeHidden()
    await page.getByRole('button', { name: 'レイヤー一覧に戻る' }).click()
  } else {
    const tree = await page.getByRole('complementary', { name: 'レイヤー一覧' }).boundingBox()
    const preview = await page
      .getByRole('region', { name: '選択したレイヤーのプレビュー' })
      .boundingBox()
    expect(tree!.x + tree!.width).toBeLessThan(preview!.x)
  }
  await page.getByRole('button', { name: 'コンポーネント', exact: true }).click()
  await expect(layer).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('link', { name: '連携先一覧に戻る' }).click()
  await expect(page.getByRole('link', { name: 'Design fixture' })).toBeVisible()
})
