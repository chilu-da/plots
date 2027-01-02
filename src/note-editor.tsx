import { useEffect, useRef, useState } from 'react'
import {
  TextAa,
  TextB,
  TextItalic,
  TextUnderline,
  TextStrikethrough,
  ListBullets,
  ListNumbers,
  Quotes,
  CodeBlock,
  ArrowCounterClockwise,
  ArrowClockwise,
  Plus,
} from '@phosphor-icons/react'
import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { TextStyle, TextStyleKit } from '@tiptap/extension-text-style'
import { DOMSerializer } from '@tiptap/pm/model'
import { Markdown } from '@tiptap/markdown'
import Placeholder from '@tiptap/extension-placeholder'
import { noteFormats, type Entry } from '../shared/model'
import { editable, isShared, message, save, session, type Data } from './data'
import { Button, Icon } from './ui'
import { HandwritingEditor } from './handwriting-editor'
type Format = keyof typeof noteFormats

// Retain the saved markup for editing/serialization. The live editor must not
// render a pasted font family, even when the imported CSS marks it !important.
const GothicTextStyle = TextStyle.extend({
  addMarkView() {
    return ({ mark, view, inline }) => {
      const rendered = DOMSerializer.renderSpec(view.dom.ownerDocument, mark.type.spec.toDOM!(mark, inline))
      rendered.dom.style.removeProperty('font-family')
      return rendered
    }
  },
})

const limit = 120000
function draftKey(id: string) {
  return 'plot-note:' + JSON.stringify([session.generation, session.workspace, session.user, id])
}
function readDraft(i: Entry) {
  if (isShared()) return i.noteContent || ''
  try {
    const d = JSON.parse(sessionStorage.getItem(draftKey(i.id)) || 'null')
    if (d?.version === i.version && typeof d.content === 'string') return d.content as string
  } catch {}
  return i.noteContent || ''
}
export function NoteEditor({ i, d }: { i: Entry; d: Data }) {
  const writable = editable()
  const [value, setValue] = useState(() => readDraft(i))
  const [error, show] = useState('')
  const [saving, busy] = useState(false)
  const [dirty, changed] = useState(value !== (i.noteContent || ''))
  const latest = useRef(value),
    saved = useRef(i),
    inFlight = useRef<Promise<void> | null>(null)
  const mounted = useRef(true)
  const saveNow = async () => {
    if (!writable || latest.current === (saved.current.noteContent || '')) return
    if (inFlight.current) {
      await inFlight.current
      if (latest.current !== (saved.current.noteContent || '')) await saveNow()
      return
    }
    if (latest.current.length > limit) {
      if (mounted.current) show('メモの容量上限を超えています')
      return
    }
    const body = latest.current
    if (mounted.current) {
      busy(true)
      show('')
    }
    const pending = (async () => {
      try {
        const [updated] = await save({ ...saved.current, noteContent: body })
        saved.current = updated
        try {
          if (!isShared() && latest.current === body) sessionStorage.removeItem(draftKey(i.id))
          else if (!isShared())
            sessionStorage.setItem(
              draftKey(i.id),
              JSON.stringify({ version: updated.version, content: latest.current }),
            )
        } catch {}
        if (mounted.current) changed(latest.current !== body)
      } catch (e) {
        if (mounted.current) show(message(e))
      } finally {
        if (mounted.current) busy(false)
      }
    })()
    inFlight.current = pending
    await pending
    inFlight.current = null
  }
  useEffect(() => {
    if (i.version > saved.current.version && latest.current === (saved.current.noteContent || '')) {
      saved.current = i
      latest.current = i.noteContent || ''
      setValue(latest.current)
    }
  }, [i.version])
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      void saveNow()
    }
  }, [])
  useEffect(() => {
    if (!dirty || saving || error) return
    const timer = window.setTimeout(() => void saveNow(), 650)
    return () => clearTimeout(timer)
  }, [value, dirty, saving, error])
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (latest.current !== (saved.current.noteContent || '')) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [])
  function update(body: string) {
    if (!writable) return
    latest.current = body
    setValue(body)
    changed(body !== (saved.current.noteContent || ''))
    show('')
    try {
      if (!isShared())
        sessionStorage.setItem(
          draftKey(i.id),
          JSON.stringify({ version: saved.current.version, content: body }),
        )
    } catch {}
  }
  return (
    <section className="note-editor">
      <div className="note-editor-status">
        <small>{noteFormats[i.noteFormat!]}</small>
        {writable && (
          <div role="status" className="note-save-state">
            {error ? (
              <>
                <span>{error}</span>
                <Button variant="secondary" onClick={() => void saveNow()}>
                  再試行
                </Button>
              </>
            ) : saving ? (
              '保存中'
            ) : dirty ? (
              '未保存'
            ) : d.pending.some((x) => x.data.id === i.id) ? (
              '同期待ち'
            ) : (
              '保存済み'
            )}
          </div>
        )}
      </div>
      {i.noteFormat === 'handwriting' ? (
        <HandwritingEditor key={i.id} value={value} writable={writable} update={update} />
      ) : i.noteFormat === 'plain' ? (
        <textarea
          className="note-plain"
          aria-label="メモ本文"
          value={value}
          onChange={(e) => update(e.target.value)}
          readOnly={!writable}
          maxLength={limit}
        />
      ) : (
        <RichEditor
          key={i.id}
          format={i.noteFormat!}
          value={value}
          writable={writable}
          update={update}
        />
      )}
    </section>
  )
}

function RichEditor({
  format,
  value,
  writable,
  update,
}: {
  format: Format
  value: string
  writable: boolean
  update: (s: string) => void
}) {
  const markdown = format === 'markdown'
  const [source, setSource] = useState(false)
  const [blocks, showBlocks] = useState(false)
  const editor = useEditor(
    {
      // A suspended render can outlive Tiptap’s pre-mount disposal timer on WebKit.
      // Create the editor after React commits; never serialize a disposed instance.
      immediatelyRender: false,
      extensions: [
        StarterKit.configure({ link: { openOnClick: false } }),
        ...(markdown ? [] : [TextStyleKit.configure({ textStyle: false }), GothicTextStyle]),
        Markdown,
        Placeholder.configure({ placeholder: 'メモを入力' }),
      ],
      content: value,
      ...(markdown ? { contentType: 'markdown' as const } : {}),
      editable: writable,
      editorProps: {
        attributes: { 'aria-label': 'メモ本文', role: 'textbox', 'aria-multiline': 'true' },
      },
      onUpdate: ({ editor }) => {
        if (!editor.isDestroyed) update(markdown ? editor.getMarkdown() : editor.getHTML())
      },
    },
    [format, writable],
  )
  const [, render] = useState(0)
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const refresh = () => render((v) => v + 1)
    editor.on('transaction', refresh)
    return () => {
      editor.off('transaction', refresh)
    }
  }, [editor])
  useEffect(() => {
    if (!editor || editor.isDestroyed || source) return
    const current = markdown ? editor.getMarkdown() : editor.getHTML()
    if (current !== value && !(value === '' && editor.isEmpty))
      editor.commands.setContent(value, {
        emitUpdate: false,
        ...(markdown ? { contentType: 'markdown' as const } : {}),
      })
  }, [editor, value, source, markdown])
  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.setEditable(writable && !source, false)
  }, [editor, writable, source])
  if (!editor || editor.isDestroyed) return null
  return (
    <>
      <div className="note-toolbar">
        {writable && !source && (
          <>
            {format === 'standard' && (
              <Button variant="ghost" aria-expanded={blocks} onClick={() => showBlocks(!blocks)}>
                <Plus /> ブロック
              </Button>
            )}
            <select
              aria-label="段落の種類"
              value={[1, 2, 3].find((level) => editor.isActive('heading', { level })) || 'p'}
              onChange={(e) => {
                const v = e.target.value
                if (v === 'p') editor.chain().focus().setParagraph().run()
                else
                  editor
                    .chain()
                    .focus()
                    .toggleHeading({ level: Number(v) as 1 | 2 | 3 })
                    .run()
              }}
            >
              <option value="p">本文</option>
              <option value="1">見出し1</option>
              <option value="2">見出し2</option>
              <option value="3">見出し3</option>
            </select>
            <Icon
              label="太字"
              aria-pressed={editor.isActive('bold')}
              onClick={() => editor.chain().focus().toggleBold().run()}
            >
              <TextB />
            </Icon>
            <Icon
              label="斜体"
              aria-pressed={editor.isActive('italic')}
              onClick={() => editor.chain().focus().toggleItalic().run()}
            >
              <TextItalic />
            </Icon>
            {!markdown && (
              <Icon
                label="下線"
                aria-pressed={editor.isActive('underline')}
                onClick={() => editor.chain().focus().toggleUnderline().run()}
              >
                <TextUnderline />
              </Icon>
            )}
            <Icon
              label="取り消し線"
              aria-pressed={editor.isActive('strike')}
              onClick={() => editor.chain().focus().toggleStrike().run()}
            >
              <TextStrikethrough />
            </Icon>
            {!markdown && (
              <>
                <label className="note-color" title="文字色">
                  <TextAa size={19} />
                  <input
                    aria-label="文字色"
                    type="color"
                    value={editor.getAttributes('textStyle').color || '#535455'}
                    onChange={(e) => editor.chain().focus().setColor(e.target.value).run()}
                  />
                </label>
                <select
                  aria-label="文字サイズ"
                  value={editor.getAttributes('textStyle').fontSize || ''}
                  onChange={(e) =>
                    e.target.value
                      ? editor.chain().focus().setFontSize(e.target.value).run()
                      : editor.chain().focus().unsetFontSize().run()
                  }
                >
                  <option value="">サイズ</option>
                  {[12, 14, 16, 18, 20, 24, 28, 32, 40].map((n) => (
                    <option key={n} value={n + 'px'}>
                      {n}px
                    </option>
                  ))}
                </select>
              </>
            )}
            <Icon
              label="箇条書き"
              aria-pressed={editor.isActive('bulletList')}
              onClick={() => editor.chain().focus().toggleBulletList().run()}
            >
              <ListBullets />
            </Icon>
            <Icon
              label="番号付きリスト"
              aria-pressed={editor.isActive('orderedList')}
              onClick={() => editor.chain().focus().toggleOrderedList().run()}
            >
              <ListNumbers />
            </Icon>
            <Icon
              label="引用"
              aria-pressed={editor.isActive('blockquote')}
              onClick={() => editor.chain().focus().toggleBlockquote().run()}
            >
              <Quotes />
            </Icon>
            <Icon
              label="コードブロック"
              aria-pressed={editor.isActive('codeBlock')}
              onClick={() => editor.chain().focus().toggleCodeBlock().run()}
            >
              <CodeBlock />
            </Icon>
            <Icon
              label="元に戻す"
              disabled={!editor.can().undo()}
              onClick={() => editor.chain().focus().undo().run()}
            >
              <ArrowCounterClockwise />
            </Icon>
            <Icon
              label="やり直す"
              disabled={!editor.can().redo()}
              onClick={() => editor.chain().focus().redo().run()}
            >
              <ArrowClockwise />
            </Icon>
          </>
        )}
        {markdown && (
          <Button variant="secondary" onClick={() => setSource(!source)}>
            {source ? '編集画面' : 'Markdownソース'}
          </Button>
        )}
      </div>
      {blocks && writable && !source && format === 'standard' && (
        <div className="note-block-menu">
          {[
            ['本文', () => editor.chain().focus().insertContent('<p></p>').setParagraph().run()],
            [
              '見出し',
              () => editor.chain().focus().insertContent('<h2></h2>').setHeading({ level: 2 }).run(),
            ],
            ['箇条書き', () => editor.chain().focus().toggleBulletList().run()],
            ['番号付きリスト', () => editor.chain().focus().toggleOrderedList().run()],
            ['引用', () => editor.chain().focus().toggleBlockquote().run()],
            ['コード', () => editor.chain().focus().toggleCodeBlock().run()],
            ['区切り線', () => editor.chain().focus().setHorizontalRule().run()],
          ].map(([name, cmd]) => (
            <Button
              key={String(name)}
              variant="ghost"
              onClick={() => {
                ;(cmd as () => boolean)()
                showBlocks(false)
              }}
            >
              {String(name)}
            </Button>
          ))}
        </div>
      )}
      {source ? (
        <div className="note-source-grid">
          <textarea
            className="note-plain"
            aria-label="Markdownソース"
            value={value}
            readOnly={!writable}
            onChange={(e) => {
              update(e.target.value)
              editor.commands.setContent(e.target.value, { contentType: 'markdown', emitUpdate: false })
            }}
          />
          <EditorContent editor={editor} className="note-rich note-source-preview" />
        </div>
      ) : (
        <EditorContent editor={editor} className="note-rich" />
      )}
    </>
  )
}
