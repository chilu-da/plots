import type { Entry } from '../shared/model'

export const taskSortColumns = [
  ['name', 'タスク'],
  ['state', '状態'],
  ['priority', '優先度'],
  ['due', '期日'],
  ['assignee', '担当者'],
] as const

type TaskSortKey = (typeof taskSortColumns)[number][0]
export type TaskSort = {
  key: TaskSortKey
  direction: 'ascending' | 'descending'
}

export function taskSortFromString(value: string): TaskSort | undefined {
  const [key, direction, other] = value.split(':')
  if (other !== undefined || !taskSortColumns.some(([column]) => column === key)) return undefined
  if (direction !== 'ascending' && direction !== 'descending') return undefined
  return { key: key as TaskSortKey, direction }
}

const collator = new Intl.Collator('ja', { numeric: true, sensitivity: 'base' })
const stateOrder = { 未着手: 0, 進行中: 1, 保留: 2, 完了: 3 }
const priorityOrder = { 低: 0, 中: 1, 高: 2 }

function sortValue(task: Entry, key: TaskSortKey): string | number | undefined {
  switch (key) {
    case 'state':
      return task.state ? stateOrder[task.state] : undefined
    case 'priority':
      return task.priority ? priorityOrder[task.priority] : undefined
    case 'due':
      return task.due ? Date.parse(task.due) : undefined
    case 'name':
    case 'assignee':
      return task[key]?.trim() || undefined
  }
}

export function sortTasks(rows: Entry[], sort?: TaskSort): Entry[] {
  if (!sort) return rows
  return rows.slice().sort((a, b) => {
    const va = sortValue(a, sort.key)
    const vb = sortValue(b, sort.key)
    // Missing values stay at the end in both directions.
    if (va === undefined) return vb === undefined ? 0 : 1
    if (vb === undefined) return -1
    const cmp =
      typeof va === 'number' && typeof vb === 'number'
        ? va - vb
        : collator.compare(String(va), String(vb))
    return sort.direction === 'ascending' ? cmp : -cmp
  })
}
