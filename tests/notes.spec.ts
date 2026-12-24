import { test, expect } from '@playwright/test'
test('5種類のメモ、独立画面、書式、保存と再読込', async ({ page: p }) => {
  await p.goto('/')
  await p.getByRole('button', { name: '新規作成', exact: true }).click()
  await p.getByLabel('プロジェクト名').fill('メモ形式試験 ' + crypto.randomUUID())
  await p.getByRole('button', { name: '作成', exact: true }).click()
  await p
    .getByRole('navigation', { name: 'プロジェクト内' })
    .getByRole('link', { name: 'メモ', exact: true })
    .click()
  const list = p.url()
  for (const format of ['標準', 'プレーン', 'リッチ', 'Markdown', 'ボード']) {
    const name = '資料 ' + format
    await p.getByRole('button', { name: '新規作成', exact: true }).click()
    await p.getByLabel('メモ名').fill(name)
    await p.getByRole('radio', { name: format, exact: true }).check()
    await p.getByRole('button', { name: '作成', exact: true }).click()
    await expect(p.locator('header h1')).toHaveText(name)
    await expect(p.getByRole('navigation', { name: 'プロジェクト内' })).toHaveCount(0)
    await expect(p.locator('main')).toBeVisible()
    expect(
      await p.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(1)
    if (format === 'Markdown') {
      await p
        .getByLabel('Markdown', { exact: true })
        .fill('# 見出し\n**太字**\n- 項目\n<img src=x onerror=alert(1)>')
      await expect(p.locator('.note-preview h1')).toHaveText('見出し')
      await expect(p.locator('.note-preview strong')).toHaveText('太字')
      await expect(p.locator('.note-preview img')).toHaveCount(0)
    } else if (format === '標準') {
      const editor = p.getByRole('textbox', { name: '本文' })
      await editor.click()
      await p.keyboard.type('**Bold**')
      await expect(editor.locator('strong')).toHaveText('Bold')
      await editor.press('End')
      await editor.press('Enter')
      await p.keyboard.type('## Heading')
      await expect(editor.locator('h2')).toHaveText('Heading')
      await editor.evaluate((el) => {
        el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
        const text = document.createTextNode('日本語')
        el.append(text)
        const range = document.createRange()
        range.setStart(text, text.length)
        range.collapse(true)
        const selection = window.getSelection()!
        selection.removeAllRanges()
        selection.addRange(range)
        el.dispatchEvent(new InputEvent('input', { bubbles: true, data: '日本語', isComposing: true }))
        el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '日本語' }))
      })
      await expect(editor).toContainText('日本語')
      await editor.press('ControlOrMeta+a')
      await p.getByLabel('文字色').selectOption('#2469a7')
      await editor.press('ControlOrMeta+a')
      await p.getByLabel('文字サイズ').selectOption('5')
      await expect.poll(() => editor.evaluate((el) => el.innerHTML)).toMatch(/size=|font-size/)
      await expect.poll(() => editor.evaluate((el) => el.innerHTML)).toMatch(/color=|color:/)
    } else if (format === 'リッチ') {
      const editor = p.getByRole('textbox', { name: '本文' })
      await editor.fill('色とサイズ')
      await editor.press('ControlOrMeta+a')
      await p.getByRole('button', { name: '太字', exact: true }).click()
      await expect(editor.locator('b,strong')).toHaveText('色とサイズ')
      await editor.press('ControlOrMeta+a')
      await p.getByLabel('文字色').selectOption('#2469a7')
      await editor.press('ControlOrMeta+a')
      await p.getByLabel('文字サイズ').selectOption('5')
      await expect.poll(() => editor.evaluate((el) => el.innerHTML)).toMatch(/size=|font-size/)
      await expect.poll(() => editor.evaluate((el) => el.innerHTML)).toMatch(/color=|color:/)
    } else if (format === 'プレーン') {
      await p.getByRole('textbox', { name: '本文' }).fill('文字 **そのまま**')
    } else {
      await p.getByRole('button', { name: '追加', exact: true }).click()
      await p.getByLabel('タイトル').fill('ボードの要素')
      await p.getByRole('button', { name: '追加', exact: true }).last().click()
      await expect(p.locator('.nodebody')).toHaveText('ボードの要素')
    }
    await expect(p.locator('.notice')).toHaveCount(0)
    if (format !== 'ボード')
      await expect(p.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
    await p.reload()
    await expect(p.locator('header h1')).toHaveText(name)
    if (format === 'Markdown') {
      await expect(p.locator('.note-preview h1')).toHaveText('見出し')
      await expect(p.getByLabel('Markdown', { exact: true })).toHaveValue(
        '# 見出し\n**太字**\n- 項目\n<img src=x onerror=alert(1)>',
      )
    }
    if (format === '標準') {
      await expect(p.getByRole('textbox', { name: '本文' })).toContainText('Bold')
      await expect(p.getByRole('textbox', { name: '本文' })).toContainText('日本語')
    }
    if (format === 'プレーン')
      await expect(p.getByRole('textbox', { name: '本文' })).toHaveValue('文字 **そのまま**')
    if (format === 'リッチ')
      await expect(p.getByRole('textbox', { name: '本文' })).toHaveText('色とサイズ')
    if (format === 'ボード') await expect(p.locator('.nodebody')).toHaveText('ボードの要素')
    await p.getByRole('link', { name: 'メモ一覧に戻る' }).click()
    await expect(p).toHaveURL(list)
    await expect(p.getByRole('link', { name: new RegExp(name) })).toBeVisible()
  }
})

test('旧メモ・新規ボードと文書をZIPへ保存し、別IDで復元する', async ({ page: p }) => {
  await p.goto('/')
  const origin = new URL(p.url()).origin
  const project = crypto.randomUUID(),
    old = crypto.randomUUID(),
    board = crypto.randomUUID(),
    card = crypto.randomUUID(),
    md = crypto.randomUUID()
  const submit = async (data: Record<string, unknown>) => {
    const res = await p.request.post(origin + '/api/changes', {
      headers: { Origin: origin, 'X-Projects': '1' },
      data: { op: crypto.randomUUID(), base: 0, data },
    })
    expect(res.ok()).toBeTruthy()
  }
  await submit({ id: project, kind: 'project', name: '旧メモ試験 ' + project })
  await submit({
    id: old,
    kind: 'note',
    project,
    name: '旧付箋',
    shape: 'sticky',
    x: 72,
    y: 28,
    w: 222,
    h: 156,
    body: '元の座標',
  })
  await submit({ id: board, kind: 'note', project, name: '別ボード', noteFormat: 'board', body: '' })
  await submit({
    id: card,
    kind: 'note',
    project,
    name: '新規付箋',
    shape: 'sticky',
    x: 12,
    y: 16,
    w: 210,
    h: 148,
    body: '新規座標',
    noteBoard: board,
  })
  await submit({
    id: md,
    kind: 'note',
    project,
    name: '文書',
    noteFormat: 'markdown',
    body: '## 原文 **そのまま**',
  })
  await p.goto('/')
  await p.reload()
  await p.goto('/#/p/' + project + '/notes')
  await p.getByRole('link', { name: /^ボード ボード/ }).click()
  await expect(p.locator('.nodebody')).toHaveText('旧付箋元の座標')
  await expect(p.locator('.node')).toHaveCSS('left', '72px')
  await expect(p.locator('.node')).toHaveCSS('top', '28px')
  await p.getByRole('link', { name: 'メモ一覧に戻る' }).click()
  await p.getByRole('link', { name: /別ボード/ }).click()
  await expect(p.locator('.nodebody')).toHaveText('新規付箋新規座標')
  await p.goto('/#/settings/backup')
  const download = p.waitForEvent('download')
  await p.getByRole('button', { name: 'ZIP をダウンロード' }).click()
  await p.locator('input[type=file]').setInputFiles(await (await download).path())
  p.once('dialog', (d) => d.accept())
  await p.getByRole('button', { name: 'コピーとして復元' }).click()
  await expect(p.getByText(/件を端末に復元/)).toBeVisible()
  await expect(p.locator('.notice')).toHaveCount(0)
  const rows: import('../shared/model').Entry[] = []
  let cursor = 0
  while (true) {
    const batch: import('../shared/model').Change[] = await (
      await p.request.get(origin + '/api/changes?after=' + cursor)
    ).json()
    for (const x of batch) {
      rows.push(x.item)
      cursor = x.cursor
    }
    if (batch.length < 50) break
  }
  const clone = rows.find(
    (i) => i.kind === 'project' && i.id !== project && i.name === '旧メモ試験 ' + project,
  )!
  expect(clone).toBeTruthy()
  const copiedCard = rows.find((i) => i.project === clone.id && i.name === '新規付箋')!
  const copiedBoard = rows.find((i) => i.project === clone.id && i.name === '別ボード')!
  expect(copiedBoard.id).not.toBe(board)
  expect(copiedCard.noteBoard).toBe(copiedBoard.id)
  expect(copiedCard.x).toBe(12)
  expect(rows.find((i) => i.project === clone.id && i.name === '旧付箋')?.x).toBe(72)
  expect(rows.find((i) => i.project === clone.id && i.name === '文書')?.body).toBe(
    '## 原文 **そのまま**',
  )
})
