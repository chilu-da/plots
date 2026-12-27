import { expect, test, type Page } from '@playwright/test'
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const nav = (p: Page, name: string) =>
  p.getByRole('navigation', { name: 'プロジェクト内' }).getByRole('link', { name, exact: true })
const link = (p: Page, name: string) => p.getByRole('main').getByRole('link', { name, exact: true })
const noteLink = (p: Page, name: string) =>
  p.getByRole('main').getByRole('link', { name: new RegExp('^' + name) })
async function folder(p: Page, name: string) {
  await button(p, 'フォルダを作成').click()
  const dialog = p.getByRole('dialog')
  await dialog.getByLabel('フォルダ名').fill(name)
  await dialog.getByRole('button', { name: '作成', exact: true }).click()
  await expect(link(p, name)).toBeVisible()
}
async function move(p: Page, name: string, destination: string) {
  await button(p, name + 'を移動').click()
  const dialog = p.getByRole('dialog')
  await dialog.getByLabel('移動先').selectOption({ label: destination })
  await dialog.getByRole('button', { name: '移動', exact: true }).click()
}
async function noOverflow(p: Page) {
  expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(
    1,
  )
}
test('メモ・タスク・ファイルのフォルダを分離し、作成、階層、検索、移動、復元、旧リンクを維持する', async ({
  page: p,
}) => {
  const key = crypto.randomUUID().slice(0, 8),
    project = 'Folder QA ' + key
  const n = 'メモフォルダ ' + key,
    n2 = '子メモ ' + key,
    memo = '記録 ' + key,
    t = 'タスクフォルダ ' + key,
    task = '作業 ' + key,
    f = 'ファイルフォルダ ' + key
  await p.goto('/#/projects')
  await button(p, '新規作成').click()
  await p.getByLabel('プロジェクト名').fill(project)
  await button(p, '作成').click()
  await nav(p, 'メモ').click()
  const notesRoot = p.url()
  await folder(p, n)
  await link(p, n).click()
  await expect(p).toHaveURL(/\/notes\/folder\/[^/?]+$/)
  await folder(p, n2)
  await link(p, n2).click()
  const childURL = p.url()
  await button(p, '新規作成').click()
  await p.getByRole('dialog').getByLabel('名前', { exact: true }).fill(memo)
  await p.getByRole('dialog').getByRole('button', { name: '作成', exact: true }).click()
  await expect(p).toHaveURL(/\/notes\/[a-f0-9-]+$/)
  await button(p, 'メモ一覧に戻る').click()
  await expect(p).toHaveURL(childURL)
  await expect(noteLink(p, memo)).toBeVisible()
  await p.goto(notesRoot)
  await expect(noteLink(p, memo)).toHaveCount(0)
  await p.getByRole('searchbox', { name: 'メモを検索' }).fill(memo)
  // The name appears with its parent path in the accessible link.
  await expect(p.getByRole('main').getByRole('link', { name: new RegExp(memo) })).toBeVisible()
  await p.getByRole('searchbox', { name: 'メモを検索' }).fill('')
  await button(p, n + 'を移動').click()
  await expect(
    p.getByRole('dialog').getByRole('option', { name: n + ' / ' + n2, exact: true }),
  ).toHaveCount(0)
  await p.getByRole('dialog').getByRole('button', { name: 'キャンセル', exact: true }).click()
  await p.goto(childURL)
  await move(p, memo, '最上位')
  await expect(noteLink(p, memo)).toHaveCount(0)
  await p.goto(notesRoot)
  await expect(noteLink(p, memo)).toBeVisible()
  await nav(p, 'タスク').click()
  const tasksRoot = p.url()
  await expect(link(p, n)).toHaveCount(0)
  await folder(p, t)
  await link(p, t).click()
  await button(p, 'タスクを追加').click()
  await p.getByLabel('タスク名').fill(task)
  await p.getByRole('dialog').getByRole('button', { name: '作成', exact: true }).click()
  await expect(p.getByText(task, { exact: true })).toBeVisible()
  await button(p, '完了にする').click()
  await expect(button(p, '未着手に戻す')).toBeVisible()
  await noOverflow(p)
  await p.goto(tasksRoot)
  await expect(p.getByText(task, { exact: true })).toHaveCount(0)
  await p.getByRole('searchbox', { name: 'タスク・担当者を検索' }).fill(task)
  await expect(p.getByText(task, { exact: true })).toBeVisible()
  await move(p, task, '最上位')
  await p.getByRole('searchbox', { name: 'タスク・担当者を検索' }).fill('')
  await expect(button(p, '未着手に戻す')).toBeVisible()
  await nav(p, 'ファイル').click()
  await folder(p, f)
  await expect(link(p, n)).toHaveCount(0)
  await expect(link(p, t)).toHaveCount(0)
  await nav(p, 'メモ').click()
  await expect(link(p, f)).toHaveCount(0)
  await button(p, n + 'をゴミ箱に移す').click()
  await p.getByRole('dialog').getByRole('button', { name: 'ゴミ箱に移す', exact: true }).click()
  await expect(link(p, n)).toHaveCount(0)
  await p.goto('/#/trash')
  await button(p, n + 'を復元').click()
  await p.goto(notesRoot)
  await link(p, n).click()
  await expect(link(p, n2)).toBeVisible()
  await noOverflow(p)
})

test('集約一覧からプロジェクトを指定し、未所属タスクにもフォルダを作れる', async ({ page: p }) => {
  const key = crypto.randomUUID().slice(0, 8)
  const project = 'Global QA ' + key,
    n = '全体メモ ' + key,
    t = '受信箱フォルダ ' + key,
    task = '未所属タスク ' + key
  await p.goto('/#/projects')
  await button(p, '新規作成').click()
  await p.getByLabel('プロジェクト名').fill(project)
  await button(p, '作成').click()
  await p.goto('/#/notes')
  await p.getByRole('combobox', { name: 'プロジェクトを絞り込む' }).selectOption({ label: project })
  await button(p, 'フォルダを作成').click()
  const dialog = p.getByRole('dialog')
  await dialog.getByLabel('フォルダ名').fill(n)
  await expect(dialog.getByLabel('所属プロジェクト')).toHaveValue(
    await p.getByRole('combobox', { name: 'プロジェクトを絞り込む' }).inputValue(),
  )
  await dialog.getByRole('button', { name: '作成', exact: true }).click()
  await link(p, n).click()
  await expect(p).toHaveURL(/\/notes\/folder\/[^/?]+\?from=all$/)
  await p
    .getByRole('navigation', { name: 'フォルダの階層' })
    .getByRole('link', { name: 'メモ', exact: true })
    .click()
  await expect(p).toHaveURL(/#\/notes$/)
  await expect(
    p.getByRole('combobox', { name: 'プロジェクトを絞り込む' }).locator('option:checked'),
  ).toHaveText(project)
  await p.goto('/#/tasks')
  await folder(p, t)
  await link(p, t).click()
  await expect(p).toHaveURL(/#\/tasks\/[^/?]+$/)
  await button(p, 'タスクを追加').click()
  await p.getByLabel('タスク名').fill(task)
  await expect(p.getByRole('dialog').getByLabel('プロジェクト')).toBeDisabled()
  await p.getByRole('dialog').getByRole('button', { name: '作成', exact: true }).click()
  await expect(p.getByText(task, { exact: true })).toBeVisible()
  await p.goto('/#/tasks')
  await expect(p.getByText(task, { exact: true })).toHaveCount(0)
  await p.getByRole('searchbox', { name: 'タスク・担当者を検索' }).fill(task)
  await expect(p.getByText(task, { exact: true })).toBeVisible()
  await noOverflow(p)
})
