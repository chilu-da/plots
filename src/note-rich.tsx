import { useEffect, useRef, type KeyboardEvent, type FormEvent } from 'react'
import {
  TextB,
  TextItalic,
  TextUnderline,
  ListBullets,
  ListNumbers,
  ArrowCounterClockwise,
  ArrowClockwise,
} from '@phosphor-icons/react'
import { Icon } from './ui'

// Only document formatting is retained; attributes, scripts, embedded content and arbitrary CSS are not.
const tags = new Set([
  'DIV',
  'P',
  'BR',
  'B',
  'STRONG',
  'I',
  'EM',
  'U',
  'S',
  'STRIKE',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'UL',
  'OL',
  'LI',
  'BLOCKQUOTE',
  'PRE',
  'CODE',
  'SPAN',
  'FONT',
])
const colors = [
  '#2469a7',
  '#a52525',
  '#307044',
  '#806019',
  '#7953aa',
  '#66a2de',
  '#de6666',
  '#66de84',
  '#dec066',
  '#b39be3',
]
const fontSizes = ['1', '2', '3', '4', '5', '6', '7']
export function cleanHTML(html: string) {
  const source = document.createElement('template')
  source.innerHTML = html
  const output = document.createElement('div')
  function copy(node: Node, parent: HTMLElement, depth = 0) {
    if (depth > 80) return
    if (node.nodeType === Node.TEXT_NODE) {
      parent.append(document.createTextNode(node.textContent || ''))
      return
    }
    if (!(node instanceof Element)) return
    if (
      [
        'SCRIPT',
        'STYLE',
        'IFRAME',
        'OBJECT',
        'EMBED',
        'TEMPLATE',
        'SVG',
        'MATH',
        'IMG',
        'VIDEO',
        'AUDIO',
        'LINK',
        'META',
      ].includes(node.tagName)
    )
      return
    let dest = parent
    if (tags.has(node.tagName)) {
      dest = document.createElement(node.tagName.toLowerCase())
      if (node.tagName === 'FONT') {
        const size = node.getAttribute('size')
        if (size && fontSizes.includes(size)) dest.setAttribute('size', size)
        const color = node.getAttribute('color')
        if (color && colors.includes(color.toLowerCase()))
          dest.setAttribute('color', color.toLowerCase())
      }
      const style = (node as HTMLElement).style
      if (style) {
        const probe = document.createElement('span')
        for (const c of colors) {
          probe.style.color = c
          if (style.color === probe.style.color) dest.style.color = c
        }
        if (
          [
            '12px',
            '14px',
            '16px',
            '18px',
            '20px',
            '24px',
            '32px',
            'x-small',
            'small',
            'medium',
            'large',
            'x-large',
            'xx-large',
            'xxx-large',
          ].includes(style.fontSize)
        )
          dest.style.fontSize = style.fontSize
        if (['bold', '700'].includes(style.fontWeight)) dest.style.fontWeight = 'bold'
        if (style.fontStyle === 'italic') dest.style.fontStyle = 'italic'
        if (style.textDecoration === 'underline' || style.textDecoration === 'line-through')
          dest.style.textDecoration = style.textDecoration
      }
      parent.append(dest)
    }
    for (const child of node.childNodes) copy(child, dest, depth + 1)
  }
  for (const node of source.content.childNodes) copy(node, output)
  return output.innerHTML
}

export function RichEditor({
  value,
  revision,
  standard,
  readOnly,
  onChange,
}: {
  value: string
  revision: number
  standard: boolean
  readOnly: boolean
  onChange: (value: string) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const selected = useRef<Range | null>(null)
  const composing = useRef(false)
  const last = useRef('')
  useEffect(() => {
    const clean = cleanHTML(value)
    if (clean !== last.current) {
      ref.current!.innerHTML = clean
      last.current = clean
      selected.current = null
    }
  }, [revision, value])
  function remember() {
    const selection = window.getSelection()
    if (selection?.rangeCount && ref.current?.contains(selection.getRangeAt(0).commonAncestorContainer))
      selected.current = selection.getRangeAt(0).cloneRange()
  }
  useEffect(() => {
    document.addEventListener('selectionchange', remember)
    return () => document.removeEventListener('selectionchange', remember)
  }, [])
  function record() {
    if (!ref.current) return
    last.current = cleanHTML(ref.current.innerHTML)
    onChange(last.current)
    remember()
  }
  function restoreSelection() {
    ref.current?.focus()
    if (selected.current && ref.current?.contains(selected.current.commonAncestorContainer)) {
      const selection = window.getSelection()!
      selection.removeAllRanges()
      selection.addRange(selected.current)
    }
  }
  function command(name: string, value?: string) {
    if (readOnly) return
    restoreSelection()
    document.execCommand('styleWithCSS', false, 'false')
    document.execCommand(name, false, value)
    record()
  }
  function shortcut(e: KeyboardEvent) {
    if (!standard || composing.current || e.nativeEvent.isComposing || e.key !== ' ') return
    const selection = window.getSelection()
    if (
      !selection?.isCollapsed ||
      !selection.anchorNode ||
      selection.anchorNode.nodeType !== Node.TEXT_NODE
    )
      return
    const text = selection.anchorNode.textContent || ''
    const marker = text.slice(0, selection.anchorOffset)
    const mapping: Record<string, string> = { '#': 'h1', '##': 'h2', '###': 'h3', '>': 'blockquote' }
    if (!Object.hasOwn(mapping, marker) && !['-', '*', '1.'].includes(marker)) return
    const block = selection.anchorNode.parentElement
    if (!block || block.textContent !== text || selection.anchorOffset !== text.length) return
    e.preventDefault()
    const range = document.createRange()
    range.setStart(selection.anchorNode, 0)
    range.setEnd(selection.anchorNode, selection.anchorOffset)
    selection.removeAllRanges()
    selection.addRange(range)
    document.execCommand('delete', false)
    document.execCommand(
      Object.hasOwn(mapping, marker)
        ? 'formatBlock'
        : marker === '1.'
          ? 'insertOrderedList'
          : 'insertUnorderedList',
      false,
      mapping[marker],
    )
    record()
  }
  function input(e: FormEvent<HTMLDivElement>) {
    if (composing.current || (e.nativeEvent as InputEvent).isComposing) return
    if (standard) {
      const selection = window.getSelection()
      const node = selection?.anchorNode
      if (selection?.isCollapsed && node?.nodeType === Node.TEXT_NODE) {
        const prefix = (node.textContent || '').slice(0, selection.anchorOffset)
        const m = prefix.match(
          /(\*\*([^*\n]+)\*\*|__([^_\n]+)__|~~([^~\n]+)~~|(?<!\*)\*([^*\n]+)\*|(?<!_)_([^_\n]+)_|`([^`\n]+)`)$/,
        )
        if (m) {
          const range = document.createRange()
          range.setStart(node, prefix.length - m[0].length)
          range.setEnd(node, prefix.length)
          const tag = m[2] || m[3] ? 'strong' : m[4] ? 's' : m[7] ? 'code' : 'em'
          const el = document.createElement(tag)
          el.textContent = m[2] || m[3] || m[4] || m[5] || m[6] || m[7]
          range.deleteContents()
          range.insertNode(el)
          range.setStartAfter(el)
          range.collapse(true)
          selection.removeAllRanges()
          selection.addRange(range)
        }
      }
    }
    record()
  }
  return (
    <>
      {!readOnly && (
        <div className="note-tools" role="group" aria-label="書式">
          <select
            aria-label="段落の書式"
            defaultValue=""
            onMouseDown={remember}
            onChange={(e) => {
              command('formatBlock', e.target.value)
              e.target.value = ''
            }}
          >
            <option value="" disabled>
              段落
            </option>
            <option value="p">本文</option>
            <option value="h1">見出し 1</option>
            <option value="h2">見出し 2</option>
            <option value="h3">見出し 3</option>
            <option value="blockquote">引用</option>
            <option value="pre">コード</option>
          </select>
          <Icon label="太字" onMouseDown={(e) => e.preventDefault()} onClick={() => command('bold')}>
            <TextB />
          </Icon>
          <Icon label="斜体" onMouseDown={(e) => e.preventDefault()} onClick={() => command('italic')}>
            <TextItalic />
          </Icon>
          <Icon
            label="下線"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => command('underline')}
          >
            <TextUnderline />
          </Icon>
          <Icon
            label="箇条書き"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => command('insertUnorderedList')}
          >
            <ListBullets />
          </Icon>
          <Icon
            label="番号付きリスト"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => command('insertOrderedList')}
          >
            <ListNumbers />
          </Icon>
          <select
            aria-label="文字サイズ"
            defaultValue=""
            onMouseDown={remember}
            onChange={(e) => {
              command('fontSize', e.target.value)
              e.target.value = ''
            }}
          >
            <option value="" disabled>
              文字サイズ
            </option>
            <option value="2">小</option>
            <option value="3">標準</option>
            <option value="5">大</option>
            <option value="6">特大</option>
          </select>
          <select
            aria-label="文字色"
            defaultValue=""
            onMouseDown={remember}
            onChange={(e) => {
              command('foreColor', e.target.value)
              e.target.value = ''
            }}
          >
            <option value="" disabled>
              文字色
            </option>
            {colors.slice(0, 5).map((color, i) => (
              <option key={color} value={color}>
                {['青', '赤', '緑', '黄土', '紫'][i]}
              </option>
            ))}
            {colors.slice(5).map((color, i) => (
              <option key={color} value={color}>
                {['明るい青', '明るい赤', '明るい緑', '明るい黄', '明るい紫'][i]}
              </option>
            ))}
          </select>
          <Icon label="元に戻す" onMouseDown={(e) => e.preventDefault()} onClick={() => command('undo')}>
            <ArrowCounterClockwise />
          </Icon>
          <Icon label="やり直す" onMouseDown={(e) => e.preventDefault()} onClick={() => command('redo')}>
            <ArrowClockwise />
          </Icon>
        </div>
      )}
      <div
        suppressContentEditableWarning
        contentEditable={!readOnly}
        ref={ref}
        className="note-prose note-editable"
        role="textbox"
        aria-label="本文"
        aria-multiline="true"
        aria-readonly={readOnly}
        onKeyDown={shortcut}
        onInput={input}
        onCompositionStart={() => {
          composing.current = true
        }}
        onCompositionEnd={() => {
          composing.current = false
          record()
        }}
        onMouseUp={remember}
        onKeyUp={remember}
        onBlur={remember}
        onPaste={(e) => {
          e.preventDefault()
          const html = e.clipboardData.getData('text/html')
          if (html && !standard) document.execCommand('insertHTML', false, cleanHTML(html))
          else document.execCommand('insertText', false, e.clipboardData.getData('text/plain'))
          record()
        }}
        onDrop={(e) => {
          if (!readOnly) e.preventDefault()
        }}
      />
    </>
  )
}
