import { useState } from 'react'
import {
  FileText,
  TextAa,
  TextT,
  MarkdownLogo,
  Chalkboard,
  Plus,
  CaretRight,
} from '@phosphor-icons/react'
import { noteFormats, uid, type Entry } from '../shared/model'
import { editable, save, type Data } from './data'
import { Actions, available, Button, date, Form, Input, link, Search, value } from './ui'
import './notes.css'

type Format = keyof typeof noteFormats
const marks = {
  standard: FileText,
  plain: TextT,
  rich: TextAa,
  markdown: MarkdownLogo,
  board: Chalkboard,
}
export function Notes({ d, p }: { d: Data; p: Entry }) {
  const [creating, create] = useState(false)
  const [format, choose] = useState<Format>('standard')
  const [query, search] = useState('')
  const items = available(d).filter((i) => i.kind === 'note' && i.project === p.id)
  const docs = items.filter((i) => i.noteFormat && i.name.toLowerCase().includes(query.toLowerCase()))
  const legacy = items.filter((i) => !i.noteFormat && !i.board)
  return (
    <section className="note-list">
      <div className="resource-heading">
        <h2>メモ</h2>
        {editable() && (
          <Button
            onClick={() => {
              choose('standard')
              create(true)
            }}
          >
            <Plus /> 新規作成
          </Button>
        )}
      </div>
      <Search label="メモを検索" value={query} change={search} />
      <div className="note-list-head">
        <span>名前</span>
        <span>形式</span>
        <span>更新日時</span>
        <span />
      </div>
      {docs.map((i) => {
        const Mark = marks[i.noteFormat!]
        return (
          <div className="note-file-row" key={i.id}>
            <a href={link(i)} className="note-file-link">
              <span>
                <Mark size={23} />
                {i.name}
              </span>
              <small>{noteFormats[i.noteFormat!]}</small>
              <small>{date(i.modified)}</small>
            </a>
            <Actions i={i} d={d} />
          </div>
        )
      })}
      {!!legacy.length && '既存ボード'.includes(query) && (
        <div className="note-file-row">
          <a className="note-file-link" href={'#/p/' + p.id + '/notes/legacy'}>
            <span>
              <Chalkboard size={23} />
              既存ボード
            </span>
            <small>ボード</small>
            <small>{date(Math.max(...legacy.map((i) => i.modified)))}</small>
          </a>
          <CaretRight />
        </div>
      )}
      {!docs.length && (!legacy.length || !'既存ボード'.includes(query)) && (
        <p>{query ? '一致するメモはありません' : 'メモはありません'}</p>
      )}
      {creating && (
        <Form
          title="メモを作成"
          action="作成"
          close={() => create(false)}
          submit={async (f) => {
            const [i] = await save({
              id: uid(),
              kind: 'note',
              project: p.id,
              name: value(f, 'name'),
              noteFormat: format,
              noteContent: '',
            })
            location.hash = link(i)
          }}
        >
          <label>
            名前
            <Input name="name" autoFocus required maxLength={255} />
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
