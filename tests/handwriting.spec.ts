import { test, expect } from '@playwright/test'
import { zipSync } from 'fflate'
test('手書きの独立画面でペン、図形、文字、取り消し／やり直し、自動保存と再読み込み', async ({
  page: p,
}, info) => {
  await p.goto('/')
  await p.getByRole('button', { name: '新規作成', exact: true }).click()
  await p.getByLabel('プロジェクト名').fill('手書きプロジェクト ' + Date.now())
  await p.getByRole('button', { name: '作成', exact: true }).click()
  await p
    .getByRole('navigation', { name: 'プロジェクト内' })
    .getByRole('link', { name: 'メモ', exact: true })
    .click()
  await p.getByRole('button', { name: '新規作成', exact: true }).click()
  await p.getByLabel('名前', { exact: true }).fill('手書きノート')
  await p.getByRole('radio', { name: '手書き', exact: true }).check()
  await p.getByRole('button', { name: '作成', exact: true }).click()
  await expect(p.locator('header h1')).toHaveText('手書きノート')
  await expect(p.getByRole('navigation', { name: 'プロジェクト内' })).toHaveCount(0)
  const canvas = p.locator('svg.handwriting-canvas'),
    marks = canvas.locator('[data-mark-id]')
  const button = (name: string) => p.getByRole('button', { name, exact: true })
  async function draw(points: number[][]) {
    await canvas.scrollIntoViewIfNeeded()
    const rect = await canvas.boundingBox()
    if (!rect) throw new Error('drawing region missing')
    const coords = points.map(([x, y]) => ({
      x: rect.x + (rect.width * x) / 1000,
      y: rect.y + (rect.width * y) / 1000,
    }))
    if (info.project.name === 'desktop') {
      await p.mouse.move(coords[0].x, coords[0].y)
      await p.mouse.down()
      for (const at of coords.slice(1)) await p.mouse.move(at.x, at.y, { steps: 4 })
      await p.mouse.up()
    } else
      await canvas.evaluate((node, coords) => {
        // Physical finger input is not available in Linux WebKit. Simulate the
        // corresponding touch PointerEvent sequence, including release/capture.
        const el = node as SVGSVGElement
        el.setPointerCapture = () => {}
        for (const [i, pt] of coords.entries())
          (i === 0
            ? document.elementFromPoint(pt.x, pt.y)?.closest('[data-mark-id]') || el
            : el
          ).dispatchEvent(
            new PointerEvent(
              i === 0 ? 'pointerdown' : i === coords.length - 1 ? 'pointerup' : 'pointermove',
              {
                bubbles: true,
                cancelable: true,
                pointerType: 'touch',
                pointerId: 1,
                isPrimary: true,
                button: 0,
                buttons: 1,
                clientX: pt.x,
                clientY: pt.y,
              },
            ),
          )
      }, coords)
  }
  await draw([
    [50, 50],
    [80, 60],
    [120, 100],
  ])
  await expect(marks).toHaveCount(1)
  await button('四角形').click()
  await draw([
    [200, 60],
    [320, 150],
  ])
  await button('円').click()
  await draw([
    [420, 60],
    [550, 150],
  ])
  await button('直線').click()
  await draw([
    [600, 50],
    [800, 120],
  ])
  await expect(marks).toHaveCount(4)
  await button('選択').click()
  const rectangle = canvas.locator('[data-mark-type="rectangle"] rect').first()
  const oldX = Number(await rectangle.getAttribute('x'))
  await draw([
    [220, 90],
    [260, 110],
  ])
  expect(Number(await rectangle.getAttribute('x'))).toBeGreaterThan(oldX)
  await button('消しゴム').click()
  await draw([
    [280, 115],
    [280, 115],
  ])
  await expect(marks).toHaveCount(3)
  await button('元に戻す').click()
  await expect(marks).toHaveCount(4)
  // Undo movement, then redraw the position before continuing.
  await button('元に戻す').click()
  expect(Number(await rectangle.getAttribute('x'))).toBe(oldX)
  await button('やり直す').click()
  await button('元に戻す').click()
  await button('元に戻す').click()
  await expect(marks).toHaveCount(3)
  await button('やり直す').click()
  await expect(marks).toHaveCount(4)
  await button('テキスト').click()
  await draw([
    [60, 210],
    [60, 210],
  ])
  await p.getByRole('textbox', { name: 'テキスト', exact: true }).fill('日本語の手書きメモ')
  await button('追加').click()
  await expect(marks).toHaveCount(5)
  await expect(canvas.locator('text')).toContainText('日本語の手書きメモ')
  await button('テキストを編集').click()
  await p.getByRole('textbox', { name: 'テキスト', exact: true }).fill('修正')
  await button('保存').click()
  await expect(canvas.locator('text')).toContainText('修正')
  await button('選択した要素を大きくする').click()
  await expect(canvas.locator('text')).toHaveAttribute('font-size', '52')
  await button('選択した要素を削除').click()
  await expect(marks).toHaveCount(4)
  await button('元に戻す').click()
  await expect(marks).toHaveCount(5)
  await expect(p.locator('.note-save-state')).toHaveText('保存済み', { timeout: 15000 })
  await p.reload()
  await expect(marks).toHaveCount(5)
  await expect(canvas.locator('text')).toContainText('修正')
  await button('メモ一覧に戻る').click()
  await p.getByRole('link', { name: /手書きノート/ }).click()
  await expect(marks).toHaveCount(5)
  await expect(canvas.locator('text')).toContainText('修正')
  await expect(p.locator('body')).not.toContainText('undefined')
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('既存のZIP復元画面から手書きメモを復元する', async ({ page: p }) => {
  const project = crypto.randomUUID(),
    id = crypto.randomUUID()
  const name = '復元 ' + id.slice(0, 8)
  const items = [
    { kind: 'project', id: project, name },
    {
      kind: 'note',
      id,
      project,
      name: '復元した手書き',
      noteFormat: 'handwriting',
      noteContent: JSON.stringify({
        version: 1,
        items: [
          {
            type: 'text',
            id: crypto.randomUUID(),
            at: [65, 40],
            value: '復元された文字',
            color: 'ink',
            size: 44,
          },
          {
            type: 'rectangle',
            id: crypto.randomUUID(),
            a: [1, 1],
            b: [700, 300],
            width: 6,
            color: 'blue',
          },
        ],
      }),
    },
  ]
  const zip = zipSync(
    { 'projects.json': new TextEncoder().encode(JSON.stringify({ format: 1, items })) },
    { level: 0 },
  )
  await p.goto('/#/settings/backup')
  await p
    .locator('input[type=file]')
    .setInputFiles({ name: 'handwriting.zip', mimeType: 'application/zip', buffer: Buffer.from(zip) })
  p.once('dialog', (dlg) => dlg.accept())
  await p.getByRole('button', { name: 'コピーとして復元', exact: true }).click()
  await expect(p.getByText(/件を端末に復元/)).toBeVisible()
  await p.goto('/#/projects')
  await p
    .getByRole('link', { name: new RegExp(name) })
    .first()
    .click()
  await p
    .getByRole('navigation', { name: 'プロジェクト内' })
    .getByRole('link', { name: 'メモ', exact: true })
    .click()
  await p.getByRole('link', { name: /復元した手書き/ }).click()
  await expect(p.locator('svg.handwriting-canvas [data-mark-id]')).toHaveCount(2)
  await expect(p.locator('svg.handwriting-canvas text')).toContainText('復元された文字')
})
