import { test, expect } from '@playwright/test'
test('横断メモ作成、所属選択、プロジェクトのアイコンと色の永続化', async ({ page: p }) => {
  await p.goto('/')
  const name = '外観テスト ' + crypto.randomUUID().slice(0, 8)
  await p.getByRole('button', { name: '新規作成', exact: true }).click()
  await p.getByLabel('プロジェクト名').fill(name)
  await p.getByRole('searchbox', { name: 'アイコンを検索' }).fill('ロケット')
  await expect(p.getByRole('group', { name: 'アイコン一覧' }).getByRole('button')).toHaveCount(1)
  await p.getByRole('button', { name: 'ロケット (Rocket)', exact: true }).click()
  await p.getByLabel('HEX', { exact: true }).fill('#AABBCC')
  await p.getByRole('button', { name: '作成', exact: true }).click()
  await expect(p.locator('header h1')).toHaveText(name)
  await expect(p.locator('header .project-mark')).toHaveCSS('background-color', 'rgb(170, 187, 204)')
  await expect(p.locator('.notice')).toHaveCount(0)
  await p.reload()
  await expect(p.locator('header .project-mark')).toHaveCSS('background-color', 'rgb(170, 187, 204)')
  await p.getByRole('button', { name: name + 'を編集', exact: true }).click()
  await expect(p.getByLabel('HEX', { exact: true })).toHaveValue('#AABBCC')
  await expect(p.getByRole('button', { name: 'ロケット (Rocket)', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await p.getByRole('button', { name: '#66DE84', exact: true }).click()
  await p.getByRole('button', { name: '保存', exact: true }).click()
  await expect(p.locator('header .project-mark')).toHaveCSS('background-color', 'rgb(102, 222, 132)')
  await p.goto('/#/notes')
  await p.getByRole('button', { name: '新規作成', exact: true }).click()
  await expect(p.getByRole('dialog')).toHaveText(/メモを作成/)
  await expect(p.getByRole('radio')).toHaveCount(5)
  await p.getByLabel('所属プロジェクト', { exact: true }).selectOption({ label: name })
  await p.getByLabel('名前', { exact: true }).fill('横断メモ ' + name)
  await p.getByRole('radio', { name: 'プレーン', exact: true }).check()
  await p.getByRole('button', { name: '作成', exact: true }).click()
  await expect(p.locator('header h1')).toHaveText('横断メモ ' + name)
  await expect(p.getByRole('navigation', { name: 'プロジェクト内' })).toHaveCount(0)
  await p.getByRole('button', { name: 'メモ一覧に戻る' }).click()
  await expect(p).toHaveURL(/#\/notes$/)
  await p.getByLabel('プロジェクトを絞り込む').selectOption({ label: name })
  await expect(p.getByRole('link', { name: new RegExp('横断メモ ' + name) })).toBeVisible()
  await expect(p.locator('.note-file-row .project-mark')).toHaveCSS(
    'background-color',
    'rgb(102, 222, 132)',
  )
})
