import { useState } from 'react'
import { Tabs } from 'radix-ui'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  CaretUpDown,
  CheckCircle,
  Circle,
  Rows,
  SquaresFour,
  Trash,
} from '@phosphor-icons/react'
import {
  Actions,
  available,
  Button,
  Create,
  date,
  Empty,
  Form,
  go,
  Heading,
  Icon,
  link,
  matches,
  Search,
  useFilter,
} from './ui'
import { editable, isOwner, purgeTrash, save, type Data } from './data'
import { kinds, visible, folderScopeOf, type Entry } from '../shared/model'
import { CreateScopedFolder, FolderBreadcrumbs, FolderRows } from './folder-ui'
import { folderLocation, inFolder } from './folder-tree'
import { ProjectMark } from './project-appearance'
import { useFileContentSearch } from './file-content-search'
import { FileSearchStatus, resultHref } from './file-search-status'
import { taskSortColumns, taskSortFromString, sortTasks, type TaskSort } from './task-sort'

function ProjectTags({ tags }: { tags?: readonly string[] }) {
  if (!tags?.length) return null
  return (
    <span className="project-tags flex min-w-0 flex-wrap gap-1.5">
      {tags.map((tag, index) => (
        <span
          key={index + ':' + tag}
          className="project-tag max-w-full rounded-[8px] bg-[var(--neutral-200)] px-2 py-0.5 text-sm leading-5 font-normal text-foreground wrap-anywhere dark:bg-[var(--neutral-700)]"
        >
          {tag}
        </span>
      ))}
    </span>
  )
}
function TaskSortHeader({
  sort,
  change,
}: {
  sort: TaskSort | undefined
  change: (value: string) => void
}) {
  return (
    <div role="row" className="task labels">
      {taskSortColumns.map(([key, label]) => {
        const direction = sort?.key === key ? sort.direction : undefined
        const Icon =
          direction === 'ascending' ? ArrowUp : direction === 'descending' ? ArrowDown : CaretUpDown
        const next = direction === 'ascending' ? 'descending' : 'ascending'
        const name = label + 'を' + (next === 'ascending' ? '昇順' : '降順') + 'に並べ替える'
        return (
          <div key={key} role="columnheader" aria-sort={direction}>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="task-sort-button min-h-8 h-auto gap-1 px-1 has-[>svg]:px-1 py-0.5 text-sm font-normal whitespace-nowrap"
              aria-label={name}
              title={name}
              onClick={() => change(key + ':' + next)}
            >
              {label}
              <Icon className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
        )
      })}
      <div className="task-sort-actions-heading" role="columnheader">
        <span className="sr-only">操作</span>
      </div>
    </div>
  )
}
const stateMarks = {
  未着手: 'neutral',
  進行中: 'active',
  保留: 'hold',
  完了: 'done',
} as const
function StateMark({ value }: { value: Entry['state'] }) {
  if (!value) return <span>—</span>
  const tone = stateMarks[value]
  return (
    <span className="state-mark" data-tone={tone}>
      {value}
    </span>
  )
}
const priorityMarks = { 高: 'high', 中: 'medium', 低: 'low' } as const
function PriorityMark({ value }: { value: Entry['priority'] }) {
  if (!value) return <span>—</span>
  return (
    <span className="priority-mark" data-tone={priorityMarks[value]} aria-label={'優先度 ' + value}>
      {value}
    </span>
  )
}
export const context = (i: Entry, d: Data) => (i.project ? d.map.get(i.project)?.name : '受信箱')
export function Projects({ d, notes = false }: { d: Data; notes?: boolean }) {
  const [filter, select] = useFilter('projects' + notes, '通常')
  const [view, change] = useFilter('view', 'rows')
  const items = available(d)
  const rows = items.filter(
    (i) =>
      i.kind === 'project' &&
      (filter === 'アーカイブ'
        ? i.archived
        : !i.archived && (filter === '通常' || (filter === 'スター' && i.star) || i.state === filter)),
  )
  return (
    <>
      <Heading title={notes ? 'メモ' : 'プロジェクト'}>
        <Create
          kind="project"
          label="新規作成"
          d={d}
          after={(i) => go('/p/' + i.id + (notes ? '/notes' : ''))}
        />
      </Heading>
      <div className="bar">
        <select
          aria-label="プロジェクトを絞り込む"
          value={filter}
          onChange={(e) => select(e.target.value)}
        >
          <option value="通常">すべての状態</option>
          {['未着手', '進行中', '保留', '完了', 'スター', 'アーカイブ'].map((f) => (
            <option key={f}>{f}</option>
          ))}
        </select>
        <div className="switch ml-auto" role="group" aria-label="表示形式">
          <Icon label="リスト表示" aria-pressed={view === 'rows'} onClick={() => change('rows')}>
            <Rows />
          </Icon>
          <Icon label="グリッド表示" aria-pressed={view === 'grid'} onClick={() => change('grid')}>
            <SquaresFour />
          </Icon>
        </div>
      </div>
      {!rows.length ? (
        <Empty>
          {filter !== '通常' ? (
            <>
              <span>条件に合うプロジェクトはありません</span>
              <Button
                variant="ghost"
                onClick={() => {
                  select('通常')
                }}
              >
                絞り込みを解除
              </Button>
            </>
          ) : (
            'プロジェクトはありません'
          )}
        </Empty>
      ) : (
        <div className={view === 'grid' ? 'projectGrid' : 'projects'}>
          {view === 'rows' && (
            <div className="prow labels">
              <span>名前</span>
              <span>状態</span>
              <span>{notes ? 'メモ' : '完了タスク'}</span>
              <span>更新日時</span>
            </div>
          )}
          {rows.map((i) => {
            const children = items.filter((x) => x.project === i.id)
            const tasks = children.filter((x) => x.kind === 'task')
            return (
              <div key={i.id} className="prow row">
                <a className="name" href={link(i) + (notes ? '/notes' : '')}>
                  <ProjectMark item={i} size={24} />
                  <span>
                    {i.name}
                    <ProjectTags tags={i.tags} />
                  </span>
                </a>
                <StateMark value={i.state} />
                <span>
                  {notes
                    ? children.filter((x) => x.kind === 'note').length + '件'
                    : tasks.length
                      ? tasks.filter((t) => t.state === '完了').length + ' / ' + tasks.length
                      : '—'}
                </span>
                <time>{date(Math.max(i.modified, ...children.map((x) => x.modified)))}</time>
                <Actions d={d} i={i} />
              </div>
            )
          })}
        </div>
      )}
    </>
  )
}
export function Overview({ d, i }: { d: Data; i: Entry }) {
  const rows = available(d).filter((x) => x.project === i.id)
  return (
    <>
      <div className="bar">
        {i.archived ? <span>アーカイブ</span> : <StateMark value={i.state} />}
        <ProjectTags tags={i.tags} />
      </div>
      {i.body && <p className="whitespace-pre-wrap mb-8 max-w-prose">{i.body}</p>}
      {rows.length > 0 && (
        <>
          <h2>最近の変更</h2>
          <Results rows={rows.slice(0, 10)} d={d} />
        </>
      )}
    </>
  )
}
export function Tasks({
  d,
  p,
  folder,
  selected,
  fromAll = false,
}: {
  d: Data
  p?: Entry
  folder?: Entry
  selected: string
  fromAll?: boolean
}) {
  const [filter, set] = useFilter('tasks' + p?.id, 'すべて')
  const [q, query] = useFilter('taskSearch:' + (folder?.id || p?.id || 'all'))
  const [sortValue, setSort] = useFilter('taskSort:' + (p?.id ?? 'all'))
  const sort = taskSortFromString(sortValue)
  const searching = !!q.trim()
  const aggregate = searching || filter !== 'すべて'
  const folders = available(d).filter(
    (i) =>
      folderScopeOf(i) === 'task' &&
      (!p || i.project === p.id) &&
      inFolder(i, folder, d.map, searching) &&
      matches(i, q),
  )
  const rows = available(d).filter(
    (i) =>
      i.kind === 'task' &&
      (!p || i.project === p.id) &&
      inFolder(i, folder, d.map, aggregate) &&
      matches(i, q) &&
      (filter === 'すべて' ||
        i.state === filter ||
        (filter === '未完了' && i.state !== '完了') ||
        (filter === '優先度・高' && i.priority === '高')),
  )
  return (
    <>
      <div className="bar">
        <Search value={q} change={query} label="タスク・担当者を検索" />
        <select aria-label="タスクを絞り込む" value={filter} onChange={(e) => set(e.target.value)}>
          {['すべて', '未完了', '未着手', '進行中', '保留', '完了', '優先度・高'].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <div className="tools ml-auto">
          <CreateScopedFolder d={d} p={p} folder={folder} scope="task" />
          <Create
            d={d}
            kind="task"
            label="タスクを追加"
            project={folder ? folder.project : p?.id}
            parent={folder?.id}
          />
        </div>
      </div>
      <FolderBreadcrumbs d={d} p={p} folder={folder} scope="task" fromAll={fromAll} />
      <FolderRows d={d} rows={folders} global={!p || fromAll} showLocation={!p || searching} />
      {rows.length ? (
        <div className="tasks" role="table" aria-label="タスク">
          <TaskSortHeader sort={sort} change={setSort} />
          {sortTasks(rows, sort).map((i) => (
            <div key={i.id} className="task row" role="row" data-selected={selected === i.id}>
              <div className="name" role="cell">
                {editable() && (
                  <Icon
                    aria-pressed={i.state === '完了'}
                    label={i.state === '完了' ? '未着手に戻す' : '完了にする'}
                    onClick={() => save({ ...i, state: i.state === '完了' ? '未着手' : '完了' })}
                  >
                    {i.state === '完了' ? <CheckCircle weight="fill" /> : <Circle />}
                  </Icon>
                )}
                {(i.projectIcon || i.projectColor) && <ProjectMark item={i} size={20} />}
                <div>
                  <span className={i.state === '完了' ? 'line-through' : ''}>{i.name}</span>
                  {i.body && <small className="whitespace-pre-wrap">{i.body}</small>}
                  {(!p || aggregate) && <small>{folderLocation(i, d.map, !p)}</small>}
                </div>
              </div>
              <div role="cell">
                <StateMark value={i.state} />
              </div>
              <div role="cell">
                <PriorityMark value={i.priority} />
              </div>
              <div role="cell">
                <time>{i.due?.replaceAll('-', '/') || '—'}</time>
              </div>
              <span role="cell">{i.assignee || '—'}</span>
              <div className="task-actions" role="cell">
                <Actions i={i} d={d} />
              </div>
            </div>
          ))}
        </div>
      ) : !folders.length ? (
        <Empty>
          {filter === 'すべて' && !q ? 'タスクはありません' : '条件に合うタスクはありません'}
        </Empty>
      ) : null}
    </>
  )
}
export function Results({
  rows,
  d,
  query = '',
  textMatches,
}: {
  rows: Entry[]
  d: Data
  query?: string
  textMatches?: Set<string>
}) {
  return (
    <>
      {rows.map((i) => (
        <div className="row result" key={i.id}>
          <div className="grow min-w-0">
            <small>
              {kinds[i.kind]} {i.project && context(i, d)}
            </small>
            {i.deleted ? (
              <span>{i.name}</span>
            ) : (
              <a className="name" href={resultHref(i, query, textMatches?.has(i.id) || false)}>
                {(i.kind === 'project' || i.projectIcon || i.projectColor) && (
                  <ProjectMark item={i} size={18} />
                )}
                {i.name}
                <ArrowUpRight size={16} />
              </a>
            )}
          </div>
          <time>{date(i.modified)}</time>
          {(i.deleted || i.kind !== 'note' || i.noteFormat) && <Actions i={i} d={d} />}
        </div>
      ))}
    </>
  )
}
export const sections = { search: '横断検索', inbox: '受信箱', star: 'スター', trash: 'ゴミ箱' }
const trashCategories = [
  ['all', 'すべて'],
  ['project', 'プロジェクト'],
  ['file', 'ファイル'],
  ['folder', 'フォルダ'],
  ['task', 'タスク'],
  ['note', 'メモ'],
  ['connection', '連携先'],
] as const
export function Collection({
  d,
  which,
  query = '',
}: {
  d: Data
  which: keyof typeof sections
  query?: string
}) {
  const [q, set] = useState(query)
  const [category, setCategory] = useState<string>('all')
  const [picked, pick] = useState<string[]>([])
  const [confirming, confirmPurge] = useState<Entry[]>([])
  const trash = which === 'trash'
  const selectable = trash && isOwner()
  const candidates =
    which === 'trash'
      ? d.all.filter((i) => {
          const ancestor = i.parent || i.board || i.project
          const parent = ancestor ? d.map.get(ancestor) : undefined
          return i.deleted && !i.purged && (!ancestor || (!!parent && visible(parent, d.map)))
        })
      : available(d).filter((i) =>
          which === 'inbox'
            ? !i.project && i.kind !== 'project' && !i.parent
            : which === 'star'
              ? i.star
              : true,
        )
  const contentSearch = useFileContentSearch(candidates, q, which === 'search')
  const rows = candidates.filter(
    (i) =>
      (matches(i, q) || contentSearch.matches.has(i.id)) &&
      (!trash || category === 'all' || i.kind === category),
  )

  const chosen = rows.filter((i) => picked.includes(i.id))
  const content = (
    <>
      {
        <div className="bar">
          <Search
            label="名前・内容・タグを検索"
            value={q}
            change={(v) => {
              set(v)
              pick([])
            }}
          />
        </div>
      }
      {selectable && rows.length > 0 && (
        <div className="tools mb-4">
          <Button
            variant="ghost"
            onClick={() => pick(chosen.length === rows.length ? [] : rows.map((i) => i.id))}
          >
            {chosen.length === rows.length ? '選択を解除' : 'すべて選択'}
          </Button>
          {chosen.length > 0 && (
            <>
              <span>{chosen.length}件選択中</span>
              <Button variant="destructive" onClick={() => confirmPurge(chosen)}>
                <Trash /> 完全削除
              </Button>
            </>
          )}
        </div>
      )}
      <FileSearchStatus result={contentSearch} />
      {rows.length ? (
        selectable ? (
          rows.map((i) => (
            <div className="row file trash-row" key={i.id} data-selected={picked.includes(i.id)}>
              <label className="tick">
                <input
                  type="checkbox"
                  aria-label={i.name + 'を選択'}
                  checked={picked.includes(i.id)}
                  onChange={(e) =>
                    pick(e.target.checked ? [...picked, i.id] : picked.filter((id) => id !== i.id))
                  }
                />
              </label>
              <div className="grow min-w-0">
                <small>
                  {kinds[i.kind]} {i.project && context(i, d)}
                </small>
                <div className="name">
                  <ProjectMark item={i} size={20} />
                  {i.name}
                </div>
              </div>
              <time>{date(i.modified)}</time>
              <Actions i={i} d={d} />
              <Icon label={i.name + 'を完全削除'} onClick={() => confirmPurge([i])}>
                <Trash />
              </Icon>
            </div>
          ))
        ) : (
          <Results rows={rows} d={d} query={q} textMatches={contentSearch.matches} />
        )
      ) : (
        !contentSearch.pending &&
        !contentSearch.failed && (
          <Empty>
            {q || (trash && category !== 'all') ? '条件に合う項目はありません' : '項目はありません'}
          </Empty>
        )
      )}
      {confirming.length > 0 && (
        <Form
          title={
            confirming.length === 1
              ? '「' + confirming[0].name + '」を完全削除しますか？'
              : confirming.length + '件を完全削除しますか？'
          }
          action="完全削除"
          danger
          close={() => confirmPurge([])}
          submit={async () => {
            await purgeTrash(confirming)
            pick([])
          }}
        >
          <p>配下の項目や参照カードも削除されます。元に戻すことはできません。</p>
        </Form>
      )}
    </>
  )
  return (
    <>
      <Heading title={sections[which]}>
        {which === 'inbox' && <Create d={d} kind="task" label="タスクを追加" />}
      </Heading>
      {trash ? (
        <Tabs.Root
          value={category}
          onValueChange={(v) => {
            setCategory(v)
            pick([])
          }}
        >
          <Tabs.List className="trash-tabs" aria-label="ゴミ箱のカテゴリ">
            {trashCategories.map(([key, name]) => (
              <Tabs.Trigger key={key} value={key}>
                {name}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
          <Tabs.Content value={category}>{content}</Tabs.Content>
        </Tabs.Root>
      ) : (
        content
      )}
    </>
  )
}
