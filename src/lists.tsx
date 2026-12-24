import { useState } from 'react'
import {
  Archive,
  ArrowUpRight,
  CheckCircle,
  Circle,
  ArrowUUpLeft,
  Rows,
  SquaresFour,
} from '@phosphor-icons/react'
import {
  Actions,
  available,
  Button,
  Create,
  date,
  Empty,
  go,
  Heading,
  Icon,
  link,
  matches,
  Search,
  useFilter,
} from './ui'
import { editable, save, type Data } from './data'
import { kinds, type Entry } from '../shared/model'
import { ProjectMark } from './project-appearance'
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
                    {!!i.tags?.length && <small>{i.tags.join('　')}</small>}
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
        <span>{i.tags?.join('　')}</span>
        <div className="ml-auto tools">
          {editable() && (
            <Button variant="ghost" onClick={() => save({ ...i, archived: !i.archived })}>
              {i.archived ? <ArrowUUpLeft /> : <Archive />}
              {i.archived ? 'アーカイブから戻す' : 'アーカイブ'}
            </Button>
          )}
          <Actions d={d} i={i} after={() => go('/projects')} />
        </div>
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
export function Tasks({ d, p, selected }: { d: Data; p?: Entry; selected: string }) {
  const [filter, set] = useFilter('tasks' + p?.id, 'すべて')
  const [q, query] = useState('')
  const rows = available(d).filter(
    (i) =>
      i.kind === 'task' &&
      (!p || i.project === p.id) &&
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
        <div className="ml-auto">
          <Create d={d} kind="task" label="タスクを追加" project={p?.id} />
        </div>
      </div>
      {rows.length ? (
        <div className="tasks">
          <div className="task labels">
            <span>タスク</span>
            <span>状態</span>
            <span>優先度</span>
            <span>期日</span>
            <span>担当者</span>
          </div>
          {rows.map((i) => (
            <div key={i.id} className="task row" data-selected={selected === i.id}>
              <div className="name">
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
                  {!p && <small>{context(i, d)}</small>}
                </div>
              </div>
              <StateMark value={i.state} />
              <span>{i.priority}</span>
              <time>{i.due?.replaceAll('-', '/') || '—'}</time>
              <span>{i.assignee || '—'}</span>
              <Actions i={i} d={d} />
            </div>
          ))}
        </div>
      ) : (
        <Empty>
          {filter === 'すべて' && !q ? 'タスクはありません' : '条件に合うタスクはありません'}
        </Empty>
      )}
    </>
  )
}
export function Results({ rows, d }: { rows: Entry[]; d: Data }) {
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
              <a className="name" href={link(i)}>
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
  const rows = (
    which === 'trash'
      ? d.all.filter(
          (i) =>
            i.deleted &&
            (!i.parent || !d.map.get(i.parent)?.deleted) &&
            (!i.project || !d.map.get(i.project)?.deleted),
        )
      : available(d).filter((i) =>
          which === 'inbox'
            ? !i.project && i.kind !== 'project' && !i.parent
            : which === 'star'
              ? i.star
              : true,
        )
  ).filter((i) => matches(i, q))
  return (
    <>
      <Heading title={sections[which]}>
        {which === 'inbox' && <Create d={d} kind="task" label="タスクを追加" />}
      </Heading>
      {which !== 'search' && (
        <div className="bar">
          <Search label="名前・内容・タグを検索" value={q} change={set} />
        </div>
      )}
      {rows.length ? (
        <Results rows={rows} d={d} />
      ) : (
        <Empty>{q ? '条件に合う項目はありません' : '項目はありません'}</Empty>
      )}
    </>
  )
}
