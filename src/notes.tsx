import { projectHref } from './shared-route'
import { useState } from 'react'
import {
  FileText,
  TextAa,
  TextT,
  MarkdownLogo,
  Chalkboard,
  PencilSimple,
  Plus,
  CaretRight,
} from '@phosphor-icons/react'
import { noteFormats, uid, type Entry } from '../shared/model'
import { editable, save, type Data } from './data'
import { Actions, available, Button, date, Form, Input, link, Search, value, Remove } from './ui'
import { ProjectMark } from './project-appearance'
import './notes.css'

type Format = keyof typeof noteFormats
const marks = {
  standard: FileText,
  plain: TextT,
  rich: TextAa,
  markdown: MarkdownLogo,
  board: Chalkboard,
  handwriting: PencilSimple,
}
function ProjectSelect({
  projects,
  selected,
  change,
  all = false,
  name,
}: {
  projects: Entry[]
  selected: string
  change: (v: string) => void
  all?: boolean
  name?: string
}) {
  const project = projects.find((i) => i.id === selected)
  return (
    <div className="project-select">
      {project && <ProjectMark item={project} size={18} />}
      <select
        aria-label={all ? 'プロジェクトを絞り込む' : '所属プロジェクト'}
        name={name}
        value={selected}
        required={!all}
        onChange={(e) => change(e.target.value)}
      >
        <option value="">{all ? 'すべてのプロジェクト' : 'プロジェクトを選択'}</option>
        {projects.map((i) => (
          <option key={i.id} value={i.id}>
            {i.name}
          </option>
        ))}
      </select>
    </div>
  )
}
export function Notes({ d, p }: { d: Data; p?: Entry }) {
  const [removing, remove] = useState<Entry[]>([])
  const [creating, create] = useState(false)
  const [format, choose] = useState<Format>('standard')
  const [query, search] = useState('')
  const [filter, setFilter] = useState('')
  const [selected, select] = useState(p?.id || '')
  const projects = available(d).filter((i) => i.kind === 'project')
  const items = available(d).filter(
    (i) => i.kind === 'note' && (!(p?.id || filter) || i.project === (p?.id || filter)),
  )
  const term = query.trim().toLowerCase()
  const docs = items.filter(
    (i) =>
      i.noteFormat &&
      (i.name + ' ' + (d.map.get(i.project || '')?.name || '')).toLowerCase().includes(term),
  )
  const legacy = projects
    .filter((proj) => (!p || proj.id === p.id) && (!filter || proj.id === filter))
    .map((proj) => ({
      proj,
      notes: items.filter((i) => i.project === proj.id && !i.noteFormat && !i.board),
    }))
    .filter((r) => r.notes.length && ('既存ボード ' + r.proj.name).toLowerCase().includes(term))
  const destination = (i: Entry) => link(i) + (p ? '' : '?from=all')
  return (
    <section className="note-list">
      <div className={p ? 'resource-heading' : 'heading'}>
        {p ? <h2>メモ</h2> : <h1>メモ</h1>}
        {editable() && (
          <Button
            disabled={!projects.length}
            onClick={() => {
              choose('standard')
              select(p?.id || filter || (projects.length === 1 ? projects[0].id : ''))
              create(true)
            }}
          >
            <Plus /> 新規作成
          </Button>
        )}
      </div>
      {!projects.length && (
        <p>
          先に<a href="#/projects">プロジェクト</a>を作成してください。
        </p>
      )}
      <div className="note-list-tools">
        <Search label="メモを検索" value={query} change={search} />
        {!p && <ProjectSelect projects={projects} selected={filter} change={setFilter} all />}
      </div>
      <div className="note-list-head">
        <span>名前</span>
        <span>形式</span>
        <span>更新日時</span>
        <span />
      </div>
      {docs.map((i) => {
        const Mark = marks[i.noteFormat!]
        const project = d.map.get(i.project || '')
        return (
          <div className="note-file-row" key={i.id}>
            <a href={destination(i)} className="note-file-link">
              <span>
                {i.projectIcon || i.projectColor ? (
                  <ProjectMark item={i} size={22} />
                ) : (
                  <Mark size={23} />
                )}
                <span className="note-name">
                  {i.name}
                  {!p && project && (
                    <span className="note-project">
                      <ProjectMark item={project} size={13} />
                      {project.name}
                    </span>
                  )}
                </span>
              </span>
              <small>{noteFormats[i.noteFormat!]}</small>
              <small>{date(i.modified)}</small>
            </a>
            <Actions i={i} d={d} />
          </div>
        )
      })}
      {legacy.map(({ proj, notes }) => (
        <div className="note-file-row" key={proj.id}>
          <a
            className="note-file-link"
            href={projectHref(proj.id, '/notes/legacy') + (p ? '' : '?from=all')}
          >
            <span>
              <Chalkboard size={23} />
              <span className="note-name">
                既存ボード
                {!p && (
                  <span className="note-project">
                    <ProjectMark item={proj} size={13} />
                    {proj.name}
                  </span>
                )}
              </span>
            </span>
            <small>ボード</small>
            <small>{date(Math.max(...notes.map((i) => i.modified)))}</small>
          </a>
          {editable() && (
            <Button variant="ghost" onClick={() => remove(notes)}>
              削除
            </Button>
          )}
          <CaretRight />
        </div>
      ))}
      {!docs.length && !legacy.length && !!projects.length && (
        <p>{query || filter ? '一致するメモはありません' : 'メモはありません'}</p>
      )}
      {!!removing.length && <Remove items={removing} close={() => remove([])} />}
      {creating && (
        <Form
          title="メモを作成"
          action="作成"
          close={() => create(false)}
          submit={async (f) => {
            const project = projects.find((i) => i.id === selected)
            if (!project) throw new Error('所属プロジェクトを選択してください。')
            const [i] = await save({
              id: uid(),
              kind: 'note',
              project: project.id,
              name: value(f, 'name'),
              noteFormat: format,
              noteContent: '',
            })
            location.hash = destination(i)
          }}
        >
          <label>
            名前
            <Input name="name" autoFocus required maxLength={255} pattern=".*\S.*" />
          </label>
          <label>
            所属プロジェクト
            <ProjectSelect projects={projects} selected={selected} change={select} name="project" />
          </label>
          <fieldset className="note-formats">
            <legend>形式</legend>
            {(Object.keys(noteFormats) as Format[]).map((f) => {
              const Mark = marks[f]
              return (
                <label key={f} data-selected={f === format}>
                  <input
                    type="radio"
                    name="format"
                    value={f}
                    checked={f === format}
                    onChange={() => choose(f)}
                  />
                  <Mark />
                  {noteFormats[f]}
                </label>
              )
            })}
          </fieldset>
        </Form>
      )}
    </section>
  )
}
