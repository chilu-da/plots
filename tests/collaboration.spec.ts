import { test, expect, type Page } from '@playwright/test'
async function openProjectMenuItem(page: Page, name: string) {
  await page.getByRole('banner').locator('.project-menu-trigger').click()
  await page.getByRole('menuitem', { name, exact: true }).click()
}
test('メンバーメニューとチャットタブ、共有リンク発行、行コメント、ボード削除、スマホの形式選択', async ({
  page,
  context,
  browserName,
}) => {
  await page.goto('/')
  await page.getByRole('button', { name: '新規作成', exact: true }).click()
  await page.getByLabel('プロジェクト名', { exact: true }).fill('共同作業 ' + crypto.randomUUID())
  await page.getByRole('button', { name: '作成', exact: true }).click()
  const nav = page.getByRole('navigation', { name: 'プロジェクト内' })
  await openProjectMenuItem(page, 'メンバー')
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const issued = page.waitForResponse(
    (r) => r.url().endsWith('/links') && r.request().method() === 'POST',
  )
  await page.getByRole('button', { name: 'リンクを発行' }).click()
  const { token } = await (await issued).json()
  const share = new URL('/#/share/' + token, page.url()).href
  if (browserName === 'chromium') {
    await expect(page.getByRole('button', { name: 'コピー済み', exact: true })).toBeVisible()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(share)
    await expect(page.getByLabel('共有リンク', { exact: true })).toHaveCount(0)
  }
  await expect(page.getByRole('button', { name: '無効化' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '共有リンクを管理' })).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('button', { name: 'リンクを発行' })).toBeVisible()
  await expect(page.getByRole('button', { name: '共有リンクを管理' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '無効化' })).toHaveCount(0)
  await nav.getByRole('link', { name: 'メモ' }).click()
  await page.getByRole('button', { name: '新規作成', exact: true }).click()
  await page.setViewportSize({ width: 320, height: 780 })
  const formats = page.getByRole('group', { name: '形式' })
  await expect(formats).toBeVisible()
  expect(await formats.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy()
  await page.getByLabel('名前', { exact: true }).fill('ボード')
  await page.getByRole('radio', { name: 'ボード' }).check()
  await page.getByRole('button', { name: '作成', exact: true }).click()
  await page.getByRole('button', { name: 'ボードを削除' }).click()
  await page.getByRole('button', { name: 'ゴミ箱に移す', exact: true }).click()
  await expect(nav.getByRole('link', { name: 'メモ' })).toBeVisible()
  await nav.getByRole('link', { name: 'チャット' }).click()
  await page.getByLabel('メッセージ', { exact: true }).fill('テストコメント')
  await page.getByRole('button', { name: '送信' }).click()
  await expect(page.getByText('テストコメント', { exact: true })).toBeVisible()
  await page.goto(share)
  await expect(page.getByRole('navigation', { name: 'プロジェクト内' })).toBeVisible()
})

test('入力欄の@で人・メモ・引用画像を選び、範囲を指定して送信する', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: '新規作成', exact: true }).click()
  await page.getByLabel('プロジェクト名', { exact: true }).fill('メンション ' + crypto.randomUUID())
  await page.getByRole('button', { name: '作成', exact: true }).click()
  const nav = page.getByRole('navigation', { name: 'プロジェクト内' })
  await expect(nav).toBeVisible()
  const projectUrl = page.url()
  await nav.getByRole('link', { name: 'メモ', exact: true }).click()
  await page.getByRole('button', { name: '新規作成', exact: true }).click()
  await page.getByLabel('名前', { exact: true }).fill('議事 メモ')
  await page.getByRole('radio', { name: 'プレーン', exact: true }).check()
  await page.getByRole('button', { name: '作成', exact: true }).click()
  await page.getByLabel('メモ本文').fill('1行目\n2行目\n3行目')
  await expect(page.locator('.notice')).toHaveCount(0)
  await page.getByRole('button', { name: 'メモ一覧に戻る' }).click()
  await nav.getByRole('link', { name: 'チャット', exact: true }).click()
  await page.setViewportSize({ width: 320, height: 780 })
  const composer = page.getByLabel('メッセージ', { exact: true })
  await expect(composer).toBeVisible()
  await expect(page.getByText('コメント対象', { exact: true })).toHaveCount(0)
  await expect(page.getByText('メンション', { exact: true })).toHaveCount(0)
  await expect(page.getByLabel('添付ファイル')).not.toBeVisible()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'ファイルを添付（8 MBまで）' }).click()
  await (
    await chooser
  ).setFiles({
    name: '図面.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X1FkAAAAASUVORK5CYII=',
      'base64',
    ),
  })
  await expect(page.locator('.collab-draft-item')).toContainText('図面.png')
  await composer.fill('画像')
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/collab/**/messages', async (route) => {
    if (route.request().method() === 'POST') await gate
    await route.continue()
  })
  await page.getByRole('button', { name: '送信', exact: true }).click()
  await expect(page.getByRole('progressbar', { name: '添付ファイルのアップロード' })).toBeVisible()
  release()
  await expect(page.locator('.collab-message')).toHaveCount(1)
  await page.unroute('**/api/collab/**/messages')
  await composer.fill('@')
  await expect(page.getByRole('listbox', { name: 'メンション候補' })).toBeVisible()
  await expect(page.getByRole('option', { name: /所有者/ })).toBeVisible()
  await expect(page.getByRole('option', { name: /議事 メモ/ })).toBeVisible()
  await expect(
    page.getByRole('option', { name: /図面.png/ }).filter({ hasNotText: 'ファイル' }),
  ).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy()
  await composer.press('Enter')
  await expect(composer).toHaveValue('@所有者 ')
  await composer.press('End')
  await composer.pressSequentially('@')
  await page.getByRole('option', { name: /議事 メモ/ }).click()
  await expect(composer).toHaveValue('@所有者 @議事 メモ ')
  await page.getByRole('button', { name: '行範囲を指定' }).click()
  await page.getByLabel('開始行', { exact: true }).fill('2')
  await page.getByLabel('終了行', { exact: true }).fill('3')
  await page.getByRole('button', { name: '適用', exact: true }).click()
  await expect(page.getByText('2〜3行', { exact: true })).toBeVisible()
  await composer.press('End')
  await composer.pressSequentially('@')
  await page
    .getByRole('option', { name: /図面.png/ })
    .filter({ hasNotText: 'ファイル' })
    .click()
  await expect(composer).toHaveValue('@所有者 @議事 メモ @図面.png ')
  await expect(page.locator('.collab-draft-quote img')).toBeVisible()
  await page.locator('.collab-draft-quote .draw').focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.collab-draft-quote .collab-annotation')).toBeVisible()
  const received = page.waitForResponse(
    (r) => r.url().endsWith('/messages') && r.request().method() === 'POST',
  )
  await page.getByRole('button', { name: '送信', exact: true }).click()
  const saved = await (await received).json()
  expect(saved.mentions).toHaveLength(1)
  expect(saved.target).toBeTruthy()
  expect(saved.from).toBe(2)
  expect(saved.to).toBe(3)
  expect(saved.quoteImage).toBeTruthy()
  expect(saved.annotation).toBeTruthy()
  await expect(page.locator('.collab-message')).toHaveCount(2)
  await expect(composer).toHaveValue('')
  await composer.fill('＠所有')
  await page.getByRole('option', { name: /所有者/ }).click()
  await composer.fill('削除済みメンション')
  const removed = page.waitForResponse(
    (r) => r.url().endsWith('/messages') && r.request().method() === 'POST',
  )
  await page.getByRole('button', { name: '送信', exact: true }).click()
  expect((await (await removed).json()).mentions).toEqual([])
  await page.reload()
  await expect(page.locator('.collab-message')).toHaveCount(3)
  expect(page.url()).toContain(projectUrl.split('#')[1].split('/').slice(0, 3).join('/'))
})

test('プロフィールのアイコンを設定・永続化し、メンバーとチャットに表示する', async ({ page }) => {
  await page.goto('/#/settings/account')
  await expect(page.getByRole('button', { name: 'アイコンを変更' })).toBeEnabled()
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 32
    canvas.height = 32
    const c = canvas.getContext('2d')!
    c.fillStyle = '#66A2DE'
    c.fillRect(0, 0, 32, 32)
    return canvas.toDataURL('image/png').split(',')[1]
  })
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'アイコンを変更' }).click()
  await (
    await chooser
  ).setFiles({ name: 'プロフィール.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
  await expect(page.getByRole('button', { name: 'アイコンを削除' })).toBeVisible()
  await expect(page.locator('.profile-icon-setting img')).toBeVisible()
  await page.reload()
  await expect(page.locator('.profile-icon-setting img')).toBeVisible()
  await page.getByRole('button', { name: '名前を編集' }).click()
  await page.getByLabel('名前', { exact: true }).fill('更新した名前')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await page.goto('/#/projects')
  await page.getByRole('button', { name: '新規作成', exact: true }).click()
  await page.getByLabel('プロジェクト名', { exact: true }).fill('プロフィール ' + crypto.randomUUID())
  await page.getByRole('button', { name: '作成', exact: true }).click()
  const nav = page.getByRole('navigation', { name: 'プロジェクト内' })
  await openProjectMenuItem(page, 'メンバー')
  await expect(page.locator('.collab-person img')).toBeVisible()
  await expect(page.locator('.collab-person')).toContainText('更新した名前')
  await nav.getByRole('link', { name: 'チャット', exact: true }).click()
  await page.getByLabel('メッセージ', { exact: true }).fill('プロフィール画像')
  await page.getByRole('button', { name: '送信', exact: true }).click()
  await expect(page.locator('.collab-message-header img')).toBeVisible()
  await expect(page.locator('.collab-message[data-mine=true]')).toBeVisible()
  await page.locator('.collab-bubble').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '部分選択' }).click()
  await expect(page.getByLabel('コピーする範囲')).toHaveValue('プロフィール画像')
  await page.getByRole('dialog', { name: '部分選択' }).getByRole('button', { name: '閉じる' }).click()
  await page.goto('/#/settings/account')
  await page.getByRole('button', { name: 'アイコンを削除' }).click()
  await expect(page.getByRole('button', { name: 'アイコンを削除' })).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.profile-icon-setting img')).toHaveCount(0)
})

test('共有先では通常のプロジェクト画面とURLを使い、閲覧専用時に編集操作を出さない', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: '新規作成', exact: true }).click()
  await page.getByLabel('プロジェクト名', { exact: true }).fill('共有画面 ' + crypto.randomUUID())
  await page.getByRole('button', { name: '作成', exact: true }).click()
  const nav = page.getByRole('navigation', { name: 'プロジェクト内' })
  await openProjectMenuItem(page, 'メンバー')
  const response = page.waitForResponse(
    (r) => r.url().endsWith('/links') && r.request().method() === 'POST',
  )
  await page.getByRole('button', { name: 'リンクを発行' }).click()
  const { token } = await (await response).json()
  await page.goto('/#/share/' + token + '/notes')
  await expect(page.locator('header.app-header[data-frame="project"]')).toBeVisible()
  await expect(page.locator('.shared-workspace')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '新規作成', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '新規作成', exact: true }).click()
  await page.getByLabel('名前', { exact: true }).fill('共有のメモ')
  await page.getByRole('radio', { name: 'プレーン', exact: true }).check()
  await page.getByRole('button', { name: '作成', exact: true }).click()
  await expect(page.getByLabel('メモ本文')).toBeVisible()
  await page.getByLabel('メモ本文').fill('共有で保存')
  await expect(page.getByText('保存済み', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('メモ本文')).toHaveValue('共有で保存')
  await page.route('**/api/collab/link/**/state', async (route) => {
    const res = await route.fetch()
    await route.fulfill({ json: { ...(await res.json()), role: 'viewer', signedIn: false } })
  })
  await page.reload()
  await expect(page.getByText('閲覧専用', { exact: true })).toBeVisible()
  await expect(page.getByLabel('メモ本文')).toHaveValue('共有で保存')
  await expect(page.getByLabel('メモ本文')).not.toBeEditable()
  await page.getByRole('button', { name: 'メモ一覧に戻る' }).click()
  await nav.getByRole('link', { name: 'ファイル', exact: true }).click()
  await expect(page).toHaveURL(new RegExp('/share/' + token + '/files'))
  await expect(page.getByRole('button', { name: 'アップロード', exact: true })).toHaveCount(0)
  await expect(page.locator('header.app-header').getByRole('link', { name: 'ホーム' })).toHaveCount(0)
  await page.getByRole('banner').locator('.project-menu-trigger').click()
  const menu = page.getByRole('menu', { name: 'プロジェクトメニュー' })
  await expect(menu.getByRole('menuitem')).toHaveText(['概要', 'メンバー'])
  await menu.getByRole('menuitem', { name: 'メンバー' }).click()
  await expect(page).toHaveURL(new RegExp('/share/' + token + '/members'))
  await openProjectMenuItem(page, '概要')
  await expect(page).toHaveURL(new RegExp('/share/' + token + '/overview'))
})

test('共有ファイルタブからフォルダへ複数ファイルを送信、進捗、ホスト同期、閲覧専用', async ({
  page,
  browser,
}) => {
  await page.goto('/')
  await page.getByRole('button', { name: '新規作成', exact: true }).click()
  await page
    .getByLabel('プロジェクト名', { exact: true })
    .fill('共有アップロード ' + crypto.randomUUID())
  await page.getByRole('button', { name: '作成', exact: true }).click()
  const nav = page.getByRole('navigation', { name: 'プロジェクト内' })
  await openProjectMenuItem(page, 'メンバー')
  await page.getByLabel('リンクを知っている人の権限').selectOption('editor')
  const issued = page.waitForResponse(
    (r) => r.url().endsWith('/links') && r.request().method() === 'POST',
  )
  await page.getByRole('button', { name: 'リンクを発行' }).click()
  const { token } = await (await issued).json()
  const shared = await browser.newPage()
  // Local server always authenticates the local owner. Exercise the editor UI,
  // while collaboration.test.ts separately tests actual distinct actors.
  await shared.route('**/api/collab/link/**/state', async (route) => {
    const res = await route.fetch()
    await route.fulfill({ json: { ...(await res.json()), role: 'editor', signedIn: true } })
  })
  await shared.goto(new URL('/#/share/' + token + '/files', page.url()).href)
  await shared.getByRole('button', { name: 'フォルダを作成' }).click()
  await shared.getByLabel('フォルダ名').fill('共同資料')
  await shared.getByRole('button', { name: '作成', exact: true }).click()
  await shared.getByRole('link', { name: '共同資料', exact: true }).click()
  await shared.setViewportSize({ width: 320, height: 780 })
  const button = shared.getByRole('button', { name: 'アップロード', exact: true })
  await expect(button).toBeVisible()
  const chunk = 2 * 1024 * 1024
  const payload = Buffer.alloc(chunk + 17, 42)
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await shared.route('**/api/collab/**/uploads/**', async (route) => {
    if (
      route.request().method() === 'PUT' &&
      new URL(route.request().url()).searchParams.get('pos') === String(chunk)
    )
      await gate
    await route.continue()
  })
  const chooser = shared.waitForEvent('filechooser')
  await button.click()
  await (
    await chooser
  ).setFiles([
    { name: '資料.bin', mimeType: 'application/octet-stream', buffer: payload },
    { name: '案内.txt', mimeType: 'text/plain', buffer: Buffer.from('共有ファイル') },
  ])
  const progress = shared.getByRole('progressbar', { name: '資料.binのアップロード' })
  try {
    await expect(progress).toHaveJSProperty('value', chunk)
    await expect(progress).toHaveJSProperty('max', payload.length)
    await expect(button).toBeDisabled()
    expect(
      await shared.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    ).toBeTruthy()
  } finally {
    release()
  }
  await expect(shared.getByRole('button', { name: '資料.bin', exact: true })).toBeVisible()
  await expect(shared.getByRole('button', { name: '案内.txt', exact: true })).toBeVisible()
  await expect(progress).toHaveCount(0)
  const download = shared.waitForEvent('download')
  await shared.getByRole('button', { name: '資料.binをダウンロード', exact: true }).click()
  expect((await download).suggestedFilename()).toBe('資料.bin')
  await nav.getByRole('link', { name: 'ファイル', exact: true }).click()
  await page.reload()
  await page.getByRole('link', { name: '共同資料', exact: true }).click()
  await expect(page.getByRole('button', { name: '資料.bin', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '案内.txt', exact: true })).toBeVisible()
  await shared.unroute('**/api/collab/link/**/state')
  await shared.route('**/api/collab/link/**/state', async (route) => {
    const res = await route.fetch()
    await route.fulfill({ json: { ...(await res.json()), role: 'viewer', signedIn: false } })
  })
  await shared.reload()
  await expect(shared.getByRole('button', { name: '資料.bin', exact: true })).toBeVisible()
  await expect(button).toHaveCount(0)
  await expect(shared.getByRole('button', { name: '新しい版をアップロード' })).toHaveCount(0)
  await shared.close()
})

test('送信したチャットを縦三点・長押しメニューから編集削除し別画面に同期する', async ({
  page,
  browser,
}) => {
  await page.goto('/')
  await page.getByRole('button', { name: '新規作成', exact: true }).click()
  await page.getByLabel('プロジェクト名', { exact: true }).fill('チャット編集 ' + crypto.randomUUID())
  await page.getByRole('button', { name: '作成', exact: true }).click()
  const nav = page.getByRole('navigation', { name: 'プロジェクト内' })
  await openProjectMenuItem(page, 'メンバー')
  await page.getByLabel('リンクを知っている人の権限').selectOption('editor')
  const issued = page.waitForResponse(
    (r) => r.url().endsWith('/links') && r.request().method() === 'POST',
  )
  await page.getByRole('button', { name: 'リンクを発行' }).click()
  const { token } = await (await issued).json()
  await nav.getByRole('link', { name: 'チャット', exact: true }).click()
  const composer = page.getByLabel('メッセージ', { exact: true })
  for (const text of ['編集する内容', '次のメッセージ']) {
    await composer.fill(text)
    await page.getByRole('button', { name: '送信', exact: true }).click()
    await expect(page.getByText(text, { exact: true })).toBeVisible()
  }
  const peer = await browser.newPage()
  await peer.goto(new URL('/#/share/' + token + '/chat', page.url()).href)
  await expect(peer.getByText('編集する内容', { exact: true })).toBeVisible()
  const first = page.locator('.collab-message').filter({ hasText: '編集する内容' })
  await page.setViewportSize({ width: 320, height: 780 })
  await first.getByRole('button', { name: 'メッセージ操作' }).click()
  await expect(page.getByRole('menuitem', { name: '返信', exact: true })).toBeVisible()
  await page.getByRole('menuitem', { name: '編集', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'メッセージを編集' })
  await expect(dialog.getByLabel('メッセージ本文')).toHaveValue('編集する内容')
  await dialog.getByLabel('メッセージ本文').fill('変更後の内容')
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByText('変更後の内容', { exact: true })).toBeVisible()
  await expect(page.locator('.collab-message').first()).toContainText('変更後の内容')
  await expect(page.getByText('編集済み', { exact: true })).toBeVisible()
  await expect(peer.getByText('変更後の内容', { exact: true })).toBeVisible({ timeout: 14000 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy()
  const bubble = page
    .locator('.collab-message')
    .filter({ hasText: '変更後の内容' })
    .locator('.collab-bubble')
  await bubble.hover()
  await page.mouse.down()
  await expect(page.getByRole('menuitem', { name: '削除', exact: true })).toBeVisible()
  await page.mouse.up()
  await page.getByRole('menuitem', { name: '削除', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: 'メッセージを削除しますか？' })
  await confirm.getByRole('button', { name: 'キャンセル', exact: true }).click()
  await expect(bubble).toBeVisible()
  await page
    .locator('.collab-message')
    .filter({ hasText: '変更後の内容' })
    .getByRole('button', { name: 'メッセージ操作' })
    .click()
  await page.getByRole('menuitem', { name: '削除', exact: true }).click()
  await confirm.getByRole('button', { name: '削除', exact: true }).click()
  await expect(page.getByText('変更後の内容', { exact: true })).toHaveCount(0)
  await expect(peer.getByText('変更後の内容', { exact: true })).toHaveCount(0, { timeout: 14000 })
  await page.reload()
  await expect(page.getByText('次のメッセージ', { exact: true })).toBeVisible()
  await expect(page.getByText('変更後の内容', { exact: true })).toHaveCount(0)
  await peer.route('**/api/collab/link/**/state', async (route) => {
    const res = await route.fetch()
    await route.fulfill({ json: { ...(await res.json()), role: 'viewer', signedIn: false } })
  })
  await peer.reload()
  await peer.getByRole('button', { name: 'メッセージ操作' }).click()
  await expect(peer.getByRole('menuitem', { name: 'コピー', exact: true })).toBeVisible()
  await expect(peer.getByRole('menuitem', { name: '編集', exact: true })).toHaveCount(0)
  await expect(peer.getByRole('menuitem', { name: '削除', exact: true })).toHaveCount(0)
  await peer.close()
})

test('長いチャット履歴を独立してスクロールし、入力欄を固定する', async ({ page, browserName }) => {
  await page.goto('/')
  await page.getByRole('button', { name: '新規作成', exact: true }).click()
  await page.getByLabel('プロジェクト名', { exact: true }).fill('チャット履歴 ' + crypto.randomUUID())
  await page.getByRole('button', { name: '作成', exact: true }).click()
  const batch = Array.from({ length: 40 }, (_, i) => ({
    id: crypto.randomUUID(),
    cursor: i + 1,
    name: 'メンバー',
    body: 'メッセージ ' + (i + 1),
    mentions: [],
    created: Date.now(),
    mine: false,
  }))
  await page.route('**/api/collab/**/messages?after=*', (route) =>
    route.fulfill({
      json: new URL(route.request().url()).searchParams.get('after') === '0' ? batch : [],
    }),
  )
  await page
    .getByRole('navigation', { name: 'プロジェクト内' })
    .getByRole('link', { name: 'チャット', exact: true })
    .click()
  const history = page.getByRole('region', { name: 'チャット履歴' })
  await expect(history.locator('.collab-message')).toHaveCount(40)
  await expect
    .poll(() => history.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
    .toBeLessThan(4)
  const composer = page.getByLabel('メッセージ', { exact: true })
  await expect(composer).toBeInViewport()
  const before = await composer.boundingBox()
  const headerBefore = await page.locator('.app-header').boundingBox()
  if (browserName === 'chromium') {
    const area = await history.boundingBox()
    await page.mouse.move(area!.x + area!.width / 2, area!.y + area!.height / 2)
    await page.mouse.wheel(0, -10000)
  } else {
    // This WebKit build does not expose mouse.wheel; verify scroll containment directly.
    await history.evaluate((el) => {
      el.scrollTop = 0
    })
  }
  await expect.poll(() => history.evaluate((el) => el.scrollTop)).toBe(0)
  expect(
    await page.evaluate(() => document.scrollingElement!.scrollHeight <= innerHeight + 1),
  ).toBeTruthy()
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  expect((await page.locator('.app-header').boundingBox())!.y).toBeCloseTo(headerBefore!.y, 0)
  await history.evaluate((el) => {
    el.scrollTop = 0
  })
  await expect.poll(() => history.evaluate((el) => el.scrollTop)).toBe(0)
  await expect(history.getByText('メッセージ 1', { exact: true })).toBeInViewport()
  await expect(composer).toBeInViewport()
  expect((await composer.boundingBox())!.y).toBeCloseTo(before!.y, 0)
})
