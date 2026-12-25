import { test, expect } from '@playwright/test'
import { zipSync } from 'fflate'
import type { Change, Entry, Item } from '../shared/model'

test('旧ボードと形式別ボードのZIP復元で元の形式・参照を保つ', async ({ page }) => {
  const project = crypto.randomUUID(),
    board = crypto.randomUUID(),
    legacy = crypto.randomUUID()
  const task = crypto.randomUUID(),
    child = crypto.randomUUID()
  const name = '復元テスト ' + project.slice(0, 8)
  const fixtures: Item[] = [
    { id: project, kind: 'project', name },
    { id: board, kind: 'note', project, name: '新形式ボード', noteFormat: 'board' },
    {
      id: legacy,
      kind: 'note',
      project,
      name: '旧付箋',
      body: '旧データ',
      shape: 'sticky',
      x: 32,
      y: 32,
      w: 232,
      h: 144,
    },
    { id: task, kind: 'task', project, name: '参照先', state: '未着手' },
    {
      id: child,
      kind: 'note',
      project,
      board,
      ref: task,
      name: '新形式の参照',
      shape: 'reference',
      x: 48,
      y: 48,
      w: 232,
      h: 144,
    },
  ]
  const bytes = zipSync(
    {
      'projects.json': new TextEncoder().encode(JSON.stringify({ format: 1, items: fixtures })),
    },
    { level: 0 },
  )
  await page.goto('/#/settings/backup')
  await page.getByLabel('バックアップを選択').setInputFiles({
    name: 'notes.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from(bytes),
  })
  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('button', { name: 'コピーとして復元' }).click()
  await expect(page.getByText(/5件を端末に復元/)).toBeVisible()
  let restored: Entry[] = []
  await expect
    .poll(
      async () => {
        const changes: Change[] = []
        let cursor = 0
        for (;;) {
          const response = await page.request.get('/api/changes?after=' + cursor)
          const batch = (await response.json()) as Change[]
          if (!batch.length) break
          changes.push(...batch)
          cursor = batch.at(-1)!.cursor
        }
        const entries = Array.from(
          new Map(changes.map((change) => [change.item.id, change.item])).values(),
        )
        const p = entries.find((e) => e.kind === 'project' && e.name === name)
        restored = p ? [p, ...entries.filter((e) => e.project === p.id)] : []
        return restored.length
      },
      { timeout: 15000 },
    )
    .toBe(5)
  const savedProject = restored.find((e) => e.kind === 'project')!
  const savedBoard = restored.find((e) => e.name === '新形式ボード')!
  const savedLegacy = restored.find((e) => e.name === '旧付箋')!
  const savedChild = restored.find((e) => e.name === '新形式の参照')!
  const savedTask = restored.find((e) => e.name === '参照先')!
  expect(restored.some((e) => fixtures.some((f) => f.id === e.id))).toBe(false)
  expect(savedLegacy.noteFormat).toBeUndefined()
  expect(savedLegacy.board).toBeUndefined()
  expect(savedLegacy.body).toBe('旧データ')
  expect(savedChild.board).toBe(savedBoard.id)
  expect(savedChild.ref).toBe(savedTask.id)
  await page.goto('/#/p/' + savedProject.id + '/notes')
  await page.getByRole('link', { name: /既存ボード/ }).click()
  await expect(page.locator('.node').getByText('旧付箋')).toBeVisible()
  await page.getByRole('button', { name: 'メモ一覧に戻る' }).click()
  await page.getByRole('link', { name: /新形式ボード/ }).click()
  await expect(page.locator('.node')).toHaveCount(1)
})
