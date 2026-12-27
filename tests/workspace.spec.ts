import { test, expect, type Page } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'
import { readFileSync } from 'node:fs'
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const projectAction = async (p: Page, name: string, action: string) => {
  await p.getByRole('banner').getByRole('button', { name, exact: true }).click()
  await p.getByRole('menuitem', { name: action, exact: true }).click()
}
const tab = (p: Page, name: string) =>
  p.getByRole('navigation', { name: 'プロジェクト内' }).getByRole('link', { name, exact: true })
async function create(p: Page, name: string) {
  await p.goto('/')
  await button(p, '新規作成').click()
  await p.getByLabel('プロジェクト名', { exact: true }).fill(name)
  await p.getByLabel('タグ').fill('企画 テスト')
  await button(p, '作成').click()
  await expect(p.getByRole('heading', { name })).toBeVisible()
  await synced(p)
}
async function synced(p: Page) {
  await expect(p.locator('.notice')).toHaveCount(0)
  await expect(p.getByRole('alert')).toHaveCount(0)
}
async function width(p: Page) {
  expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(
    1,
  )
}
test('作成、タスク、横断検索、別セッション、スター、削除と復元', async ({ page: p, browser }) => {
  const name = '企画 ' + crypto.randomUUID()
  await create(p, name)
  await tab(p, 'タスク').click()
  await button(p, 'タスクを追加').click()
  await p.getByLabel('タスク名').fill('資料を確認')
  await p.getByLabel('担当者', { exact: true }).fill('担当A')
  await p.getByLabel('期日').fill('2027-01-03')
  await button(p, '作成').click()
  await button(p, '完了にする').click()
  await expect(button(p, '未着手に戻す')).toBeVisible()
  await synced(p)
  const fresh = await browser.newPage()
  await fresh.goto(p.url())
  await expect(button(fresh, '未着手に戻す')).toBeVisible()
  await fresh.close()
  await p.getByRole('button', { name: '横断検索' }).click()
  await p.getByRole('searchbox', { name: '名前・内容・タグを検索' }).fill(name)
  await p.locator('.search-results a').filter({ hasText: name }).click()
  await projectAction(p, name, 'スターを付ける')
  await p.getByRole('banner').getByRole('button', { name, exact: true }).click()
  await expect(p.getByRole('menuitem', { name: 'スターを外す' })).toBeVisible()
  await p.getByRole('menuitem', { name: '削除', exact: true }).click()
  await button(p, 'ゴミ箱に移す').click()
  await expect(p.locator('main[data-area="projects"]')).toBeVisible()
  await p.getByRole('button', { name: 'サイドバーを開く' }).click()
  await p
    .getByRole('navigation', { name: 'サブメニュー' })
    .getByRole('link', { name: 'ゴミ箱', exact: true })
    .click()
  await expect(p.locator('main[data-area="trash"]')).toBeVisible()
  await button(p, name + 'を復元').click()
  await expect(button(p, name + 'を復元')).toHaveCount(0)
  await synced(p)
  await p.goto('/#/star')
  await expect(p.locator('main a').filter({ hasText: name })).toBeVisible()
})
test('フォルダ、複数選択、移動、分割転送、ダウンロード、ZIP 復元', async ({ page: p }) => {
  const id = '素材-' + crypto.randomUUID().slice(0, 8)
  await create(p, id)
  await tab(p, 'ファイル').click()
  await button(p, 'フォルダを作成').click()
  await p.getByLabel('フォルダ名').fill('画像')
  await button(p, '作成').click()
  const bytes = Buffer.alloc(2 * 1024 * 1024 + 30, 37)
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await p.route('**/api/blobs/**', async (route) => {
    if (route.request().method() === 'PUT') await gate
    await route.continue()
  })
  await p.locator('input[type=file]').setInputFiles([
    { name: '記録.txt', mimeType: 'text/plain', buffer: Buffer.from('テスト本文') },
    { name: '大容量.bin', mimeType: 'application/octet-stream', buffer: bytes },
  ])
  await expect(p.getByRole('progressbar', { name: '記録.txtのアップロード' })).toBeVisible()
  release()
  await p.getByLabel('記録.txtを選択').check()
  await p.getByLabel('大容量.binを選択').check()
  await synced(p)
  await p.unroute('**/api/blobs/**')
  await button(p, '移動').click()
  await p.getByLabel('移動先').selectOption({ label: id + ' / 画像' })
  await p.getByRole('dialog').getByRole('button', { name: '移動' }).click()
  await p.getByRole('link', { name: '画像', exact: true }).click()
  await synced(p)
  await p.reload()
  await button(p, '記録.txt').click()
  await expect(p.getByText('テスト本文')).toBeVisible()
  await button(p, '閉じる').click()
  const done = p.waitForEvent('download')
  await button(p, '大容量.binをダウンロード').click()
  expect(bytes.equals(readFileSync(await (await done).path()))).toBe(true)
  await p.goto('/#/settings/backup')
  const file = p.waitForEvent('download')
  await button(p, 'ZIP をダウンロード').click()
  await p.locator('input[type=file]').setInputFiles(await (await file).path())
  p.once('dialog', (dlg) => dlg.accept())
  await button(p, 'コピーとして復元').click()
  await expect(p.getByText(/件を端末に復元/)).toBeVisible()
  await synced(p)
  await p.goto('/#/projects')
  await expect(p.locator('main .name').filter({ hasText: id })).toHaveCount(2)
})
test('キャンバスの保存、ドラッグ、サイズ変更、取り消しとやり直し', async ({ page: p }) => {
  await create(p, 'メモテスト')
  await tab(p, 'メモ').click()
  await button(p, '新規作成').click()
  await p.getByLabel('名前', { exact: true }).fill('ボード')
  await p.getByRole('radio', { name: 'ボード' }).check()
  await button(p, '作成').click()
  await expect(p.locator('header h1')).toHaveText('ボード')
  await expect(p.getByRole('navigation', { name: 'プロジェクト内' })).toHaveCount(0)
  await button(p, '追加').click()
  await p.getByLabel('タイトル').fill('候補')
  await p.getByLabel('内容').fill('打ち合わせ')
  await button(p, '追加').last().click()
  const note = p.locator('.node')
  await expect(note).toBeVisible()
  const drag = async (selector: string, dx: number) => {
    const b = (await p.locator(selector).boundingBox())!
    await p.mouse.move(b.x + 17, b.y + 16)
    await p.mouse.down()
    await p.mouse.move(b.x + 17 + dx, b.y + 53, { steps: 3 })
    await p.mouse.up()
  }
  await drag('.nodebody', 40)
  await expect(note).toHaveCSS('left', '72px')
  await expect(button(p, '元に戻す')).toBeEnabled()
  await drag('.resizeHandle', 15)
  await expect(note).toHaveCSS('width', '247px')
  await button(p, '元に戻す').click()
  await expect(note).toHaveCSS('width', '232px')
  await button(p, 'やり直す').click()
  await expect(note).toHaveCSS('width', '247px')
  await synced(p)
  await p.reload()
  await expect(note).toHaveCSS('left', '72px')
  await width(p)
})
test('オフライン編集、同時変更の保護、コピーで解決', async ({ page: p, browser }) => {
  const name = '連絡先' + crypto.randomUUID().slice(0, 8)
  await create(p, name)
  const other = await browser.newPage()
  await other.goto(p.url())
  await projectAction(other, name, 'プロジェクト設定')
  await p.context().setOffline(true)
  await projectAction(p, name, 'プロジェクト設定')
  await p.getByLabel('プロジェクト名', { exact: true }).fill('端末側' + name)
  await button(p, '保存').click()
  await expect(p.getByRole('heading', { name: '端末側' + name })).toBeVisible()
  await other.getByLabel('プロジェクト名', { exact: true }).fill('変更済み' + name)
  await button(other, '保存').click()
  await expect(other.getByRole('heading', { name: '変更済み' + name })).toBeVisible()
  await synced(other)
  await other.close()
  await p.context().setOffline(false)
  await p.goto('/#/settings/sync')
  await expect(p.getByText('競合', { exact: true })).toBeVisible()
  await button(p, '端末の内容をコピーとして保存').click()
  await synced(p)
  await p.goto('/#/projects')
  await expect(p.locator('main .name').filter({ hasText: name })).toHaveCount(2)
})
test('キーボード、テーマ、長い文字列、レイアウトとアクセシビリティ', async ({ page: p }, info) => {
  await create(p, '長い名前' + 'x'.repeat(180))
  await p.goto('/#/projects')
  await button(p, '新規作成').focus()
  await p.keyboard.press('Enter')
  await expect(p.getByRole('dialog')).toBeVisible()
  await p.keyboard.press('Escape')
  await expect(p.getByRole('dialog')).toHaveCount(0)
  await expect(button(p, '新規作成')).toBeFocused()
  await p.goto('/#/settings/appearance')
  if (info.project.name === 'mobile') await button(p, 'ダーク').tap()
  else await button(p, 'ダーク').click()
  await p.reload()
  await expect(p.locator('html')).toHaveClass(/dark/)
  await p.goto('/#/projects')
  for (const w of [320, 390, 768, 820, 821, 1180, 1440]) {
    await p.setViewportSize({ width: w, height: 800 })
    await width(p)
  }
  await p.evaluate(() => (document.documentElement.style.fontSize = '200%'))
  await width(p)
  await p.evaluate(() => (document.documentElement.style.fontSize = ''))
  const a11y = await new AxeBuilder({ page: p })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()
  expect(a11y.violations.map((v) => [v.id, v.nodes[0].target, v.nodes[0].failureSummary])).toEqual([])
})
test('ファイルの版管理、未接続の連携先、アーカイブと絞り込み', async ({ page: p }) => {
  const name = '地域活動' + crypto.randomUUID().slice(0, 4)
  await create(p, name)
  await tab(p, 'ファイル').click()
  const makeFile = (s: string) => ({ name: '経過.txt', mimeType: 'text/plain', buffer: Buffer.from(s) })
  await p.locator('input[type=file]').setInputFiles(makeFile('第一稿'))
  await expect(button(p, '経過.txt')).toBeVisible()
  await synced(p)
  const pick = p.waitForEvent('filechooser')
  await button(p, '新しい版をアップロード').click()
  await (await pick).setFiles(makeFile('第二稿'))
  await expect(p.locator('.file small')).toBeVisible()
  await expect
    .poll(
      async () =>
        await p.evaluate(async () => {
          let after = 0
          for (;;) {
            const data: { cursor: number; item: { name: string; version: number } }[] = await (
              await fetch('/api/changes?after=' + after)
            ).json()
            if (data.some((x) => x.item.name === '経過.txt' && x.item.version === 2)) return 1
            if (data.length < 50) return 0
            after = data.at(-1)!.cursor
          }
        }),
    )
    .toBeGreaterThan(0)
  await synced(p)
  await button(p, '経過.txt').click()
  await expect(p.getByText('第二稿')).toBeVisible()
  await button(p, 'バージョン履歴').click()
  p.once('dialog', (d) => d.accept())
  await button(p, 'この版を復元').click()
  await synced(p)
  await button(p, '経過.txt').click()
  await expect(p.getByText('第一稿')).toBeVisible()
  await button(p, '閉じる').click()
  await tab(p, '連携').click()
  await p.getByRole('link', { name: '連携先を追加' }).click()
  await p.getByRole('link', { name: 'GitHub', exact: true }).click()
  await expect(p.getByText('GitHubは未接続です。')).toBeVisible()
  await expect(p.getByRole('link', { name: '接続設定を開く' })).toBeVisible()
  await expect(button(p, '取得')).toHaveCount(0)
  await projectAction(p, name, '概要')
  await projectAction(p, name, 'アーカイブ')
  await p.getByRole('banner').getByRole('button', { name, exact: true }).click()
  await expect(p.getByRole('menuitem', { name: 'アーカイブから戻す' })).toBeVisible()
  await p.keyboard.press('Escape')
  await synced(p)
  await p.goto('/#/projects')
  await p.getByLabel('プロジェクトを絞り込む').selectOption('アーカイブ')
  await expect(p.locator('.prow .name').filter({ hasText: name })).toBeVisible()
})
test('未保存の入力は破棄確認で保護される。ライトの一覧と入力欄を検査', async ({ page: p }) => {
  await p.goto('/')
  await button(p, '新規作成').click()
  await p.getByLabel('プロジェクト名', { exact: true }).fill('編集中')
  p.once('dialog', (d) => d.dismiss())
  await p.keyboard.press('Escape')
  await expect(p.getByLabel('プロジェクト名', { exact: true })).toHaveValue('編集中')
  const issues = await new AxeBuilder({ page: p })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze()
  expect(issues.violations.map((v) => [v.id, v.nodes[0].target])).toEqual([])
  p.once('dialog', (d) => d.accept())
  await button(p, 'キャンセル').click()
  await expect(p.getByRole('dialog')).toHaveCount(0)
  await p.setViewportSize({ width: 320, height: 710 })
  await p.evaluate(() => (document.documentElement.style.fontSize = '200%'))
  await width(p)
})

test('Plot の画面は外観設定に、ファビコンはシステム設定に連動する', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/')
  await expect(page).toHaveTitle('Plot')
  const icon = page.locator('link[rel=icon][type="image/png"]')
  await expect(icon).toHaveAttribute('href', '/assets/brand/plot-tab-light-v3.png')
  await expect(page.locator('html')).not.toHaveClass(/dark/)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('html')).toHaveClass(/dark/)
  await expect(icon).toHaveAttribute('href', '/assets/brand/plot-tab-dark-v3.png')
  await page.goto('/#/settings/appearance')
  await button(page, 'ライト').click()
  await expect(page.locator('html')).not.toHaveClass(/dark/)
  await expect(icon).toHaveAttribute('href', '/assets/brand/plot-tab-dark-v3.png')
  await button(page, 'ダーク').click()
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(page.locator('html')).toHaveClass(/dark/)
  await expect(icon).toHaveAttribute('href', '/assets/brand/plot-tab-light-v3.png')

  await page.route('**/api/session', (route) =>
    route.fulfill({ status: 401, json: { error: '認証が必要です。' } }),
  )
  await page.route('**/auth/status', (route) => route.fulfill({ status: 200, json: { enabled: true } }))
  await page.reload()
  await expect(page.getByRole('heading', { name: 'ログイン' })).toBeVisible()
  await expect(page.locator('.login-brand')).toHaveText('Plot')
  await expect(page.locator('.login-brand .plot-symbol-dark')).toBeVisible()
  await expect(icon).toHaveAttribute('href', '/assets/brand/plot-tab-light-v3.png')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(icon).toHaveAttribute('href', '/assets/brand/plot-tab-dark-v3.png')
})

test('アカウントメニューで名前を編集して保存できる', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'アカウント', exact: true }).click()
  await page.getByRole('link', { name: 'アカウント情報' }).click()
  await button(page, '名前を編集').click()
  await page.getByLabel('名前', { exact: true }).fill('Plot テスト')
  await button(page, '保存').click()
  await expect(page.getByText('Plot テスト', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByText('Plot テスト', { exact: true })).toBeVisible()
})

test('設定項目のアイコンと階層を戻る操作', async ({ page }) => {
  await page.goto('/#/settings')
  const rows = page.locator('main a.line')
  await expect(rows).toHaveCount(7)
  await expect(rows.locator('.setting-name > svg[aria-hidden=true]')).toHaveCount(7)
  expect(await rows.evaluateAll((items) => items.map((item) => item.getAttribute('href')))).toEqual([
    '#/settings/appearance',
    '#/settings/storage',
    '#/settings/sync',
    '#/settings/backup',
    '#/settings/connections',
    '#/settings/account',
    '#/settings/audit',
  ])
  await rows.filter({ hasText: '外観' }).click()
  const back = page.getByRole('link', { name: '設定に戻る', exact: true })
  await expect(back).toHaveText('')
  await back.click()
  await expect(page).toHaveURL(/#\/settings$/)
  const name = '戻る操作 ' + crypto.randomUUID()
  await create(page, name)
  await button(page, 'サイドバーを開く').click()
  await page
    .getByRole('navigation', { name: 'サブメニュー' })
    .getByRole('link', { name: 'ホーム', exact: true })
    .click()
  await expect(page).toHaveURL(/#\/projects$/)
})

test('独立した権限設定だけを廃止し、旧URLを設定一覧へ戻す', async ({ page }) => {
  const settings = page.getByRole('main')
  const originalViewport = page.viewportSize()
  // Test both navigation layouts even when only one browser engine is available.
  for (const viewport of [{ width: 1280, height: 850 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport)
    for (const path of [
      '/#/settings/permissions',
      '/#/settings/permissions?legacy=1',
      '/#/settings/permissions/detail?legacy=1',
    ]) {
      await page.goto(path)
      await expect(page).toHaveURL(/#\/settings$/)
      await expect(page.getByRole('heading', { name: '設定', exact: true })).toBeVisible()
      await expect(settings.locator('a.line')).toHaveCount(7)
      await expect(settings.locator('[data-area="permissions"]')).toHaveCount(0)
      await expect(settings.getByText('外部操作', { exact: true })).toHaveCount(0)
      await width(page)
    }
  }
  if (originalViewport) await page.setViewportSize(originalViewport)
  // Direct hash changes replace the obsolete entry rather than creating a back-button loop.
  await page.goto('/#/settings/appearance')
  await expect(page.getByRole('heading', { name: '外観', exact: true })).toBeVisible()
  await page.evaluate(() => {
    location.hash = '/settings/permissions'
  })
  await expect(page).toHaveURL(/#\/settings$/)
  await page.goBack()
  await expect(page).toHaveURL(/#\/settings\/appearance$/)
  // Do not change unrelated URLs or the account's read-only role.
  await page.goto('/#/settings/permissions-other')
  await expect(page).toHaveURL(/#\/settings\/permissions-other$/)
  await page.goto('/#/settings/account')
  await expect(settings.locator('.line').filter({ hasText: '権限' })).toContainText('所有者')
  // The existing project member/share entry is deliberately not the removed settings UI.
  const name = '権限メニュー回帰 ' + crypto.randomUUID()
  await create(page, name)
  await projectAction(page, name, 'メンバー')
  await expect(page).toHaveURL(/#\/p\/[^/]+\/members$/)
  await expect(page.getByRole('button', { name: 'リンクを発行' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'プロジェクト内' })).toBeVisible()
  await tab(page, 'チャット').click()
  await expect(page).toHaveURL(/#\/p\/[^/]+\/chat$/)
})

test('ゴミ箱で複数選択、一括完全削除、確認キャンセル、再読み込み', async ({ page: p, browser }) => {
  const prefix = '完全削除-' + crypto.randomUUID().slice(0, 8)
  const names = [prefix + '-A', prefix + '-B']
  for (const name of names) {
    await create(p, name)
    await projectAction(p, name, '削除')
    await button(p, 'ゴミ箱に移す').click()
    await expect(p.locator('main[data-area="projects"]')).toBeVisible()
    await synced(p)
  }
  await p.goto('/#/trash')
  await expect(p.locator('main[data-area="trash"]')).toBeVisible()
  await p.getByRole('main').getByRole('searchbox').fill(prefix)
  await expect(p.getByRole('checkbox', { name: names[0] + 'を選択' })).toBeVisible()
  await p.getByRole('checkbox', { name: names[0] + 'を選択' }).check()
  await expect(p.getByText('1件選択中')).toBeVisible()
  await button(p, 'すべて選択').click()
  await expect(p.getByText('2件選択中')).toBeVisible()
  await p.setViewportSize({ width: 320, height: 720 })
  await width(p)
  await button(p, '完全削除').click()
  await button(p, 'キャンセル').click()
  await expect(p.getByText('2件選択中')).toBeVisible()
  await button(p, '完全削除').click()
  await p.getByRole('dialog').getByRole('button', { name: '完全削除', exact: true }).click()
  await expect(p.getByRole('checkbox', { name: names[0] + 'を選択' })).toHaveCount(0)
  await p.reload()
  await p.getByRole('searchbox').fill(prefix)
  await expect(p.getByText('条件に合う項目はありません')).toBeVisible()
  const fresh = await browser.newPage()
  await fresh.goto(p.url())
  await fresh.getByRole('searchbox').fill(prefix)
  await expect(fresh.getByText('条件に合う項目はありません')).toBeVisible()
  await fresh.close()
})

test('ギガファイル便の貼り付けで参照ファイルを追加し、再訪・ダウンロード操作に対応する', async ({
  page: p,
}) => {
  await create(p, '外部ファイル ' + crypto.randomUUID())
  await tab(p, 'ファイル').click()
  const url = 'https://123.gigafile.nu/1227-0123456789abcdef'
  let binary = 0
  await p.route('**/api/blobs/**', async (route) => {
    binary++
    await route.abort()
  })
  await p.route('**/api/files/gigafile', (route) =>
    route.fulfill({ json: { url, name: '配布資料.zip' } }),
  )
  await button(p, 'リンクから追加').click()
  const field = p.getByLabel('ギガファイル便の共有URL')
  await field.fill(url)
  await field.evaluate((el, url) => {
    const data = new DataTransfer()
    data.setData('text/plain', url)
    el.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    )
  }, url)
  await expect(button(p, '配布資料.zip')).toBeVisible()
  await expect(p.getByRole('dialog')).toHaveCount(0)
  await expect(p.getByRole('link', { name: '配布資料.zipをダウンロード' })).toHaveAttribute('href', url)
  await button(p, '配布資料.zip').click()
  await expect(p.getByText('プレビューは利用できません。')).toBeVisible()
  await expect(p.getByRole('link', { name: 'ダウンロード', exact: true })).toHaveAttribute('href', url)
  await synced(p)
  await p.reload()
  await expect(p.getByText('プレビューは利用できません。')).toBeVisible()
  expect(binary).toBe(0)
})

test('タスク担当者は自由記述とメンバーメンションを併用でき、色付きの状態・優先度を表示する', async ({
  page: p,
}) => {
  await create(p, '担当者 ' + crypto.randomUUID())
  await tab(p, 'タスク').click()
  const project = new URL(p.url()).hash.split('/')[2]
  const member = { id: project, name: '田中' }
  await p.route('**/api/collab/**/assignees', (route) => route.fulfill({ json: [member] }))
  await button(p, 'タスクを追加').click()
  await p.getByLabel('タスク名').fill('資料確認')
  await p.getByLabel('担当者', { exact: true }).fill('制作チーム @田')
  await p.getByRole('option', { name: '田中' }).click()
  await expect(p.getByLabel('担当者', { exact: true })).toHaveValue('制作チーム @田中 ')
  await button(p, '作成').click()
  const task = p.locator('.task.row').filter({ hasText: '資料確認' })
  await expect(task).toContainText('制作チーム @田中')
  await expect(task.locator('.state-mark')).toHaveAttribute('data-tone', 'neutral')
  await expect(task.locator('.priority-mark')).toHaveAttribute('data-tone', 'medium')
  await synced(p)
  await p.reload()
  await expect(task).toContainText('制作チーム @田中')
})
