import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { CaretUp, CaretDown, MagnifyingGlass, X } from '@phosphor-icons/react'
import { Icon, Search } from './ui'
import { textMatches } from './text-search'

export function TextPreview({ text, initialQuery = '' }: { text: string; initialQuery?: string }) {
  const [query, setQuery] = useState(initialQuery)
  const [open, setOpen] = useState(!!initialQuery)
  const [active, setActive] = useState(0)
  const bar = useRef<HTMLDivElement>(null)
  const composing = useRef(false)
  const current = useRef<HTMLElement>(null)
  const matches = useMemo(() => textMatches(text, query), [text, query])
  const index = Math.min(active, Math.max(0, matches.length - 1))
  function change(value: string) {
    setActive(0)
    setQuery(value)
  }
  function move(delta: number) {
    if (matches.length) setActive((index + delta + matches.length) % matches.length)
  }
  useEffect(() => {
    if (open) bar.current?.querySelector('input')?.focus({ preventScroll: true })
  }, [open])
  useEffect(() => {
    if (open && matches.length) current.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [open, index, matches])

  // Avoid millions of mark nodes for very repetitive files: keep the current hit and
  // a window of neighboring hits highlighted, while preserving every byte of the preview.
  const content: ReactNode[] = []
  let offset = 0
  if (open && matches.length) {
    const first = Math.max(0, index - 250)
    const last = Math.min(matches.length, index + 251)
    for (let n = first; n < last; n++) {
      const hit = matches[n]
      content.push(text.slice(offset, hit.start))
      content.push(
        <mark key={hit.start} ref={n === index ? current : undefined} data-current={n === index}>
          {text.slice(hit.start, hit.end)}
        </mark>,
      )
      offset = hit.end
    }
  }
  content.push(text.slice(offset))
  return (
    <div
      className="text-file-preview"
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
          e.preventDefault()
          setOpen(true)
          bar.current?.querySelector('input')?.focus()
        }
        if (open && e.key === 'Escape') {
          e.preventDefault()
          setOpen(false)
        }
      }}
    >
      <div className="file-find" ref={bar} role="search" aria-label="ファイル内検索">
        {open ? (
          <>
            <form
              onCompositionStart={() => {
                composing.current = true
              }}
              onCompositionEnd={() => {
                composing.current = false
              }}
              onSubmit={(e) => {
                e.preventDefault()
                if (!composing.current) move(1)
              }}
            >
              <Search value={query} change={change} label="ファイル内を検索" />
            </form>
            <span className="file-find-count" role="status">
              {query.trim() ? (matches.length ? index + 1 + ' / ' + matches.length : '0件') : ''}
            </span>
            <Icon label="前の一致" disabled={!matches.length} onClick={() => move(-1)}>
              <CaretUp />
            </Icon>
            <Icon label="次の一致" disabled={!matches.length} onClick={() => move(1)}>
              <CaretDown />
            </Icon>
            <Icon label="ファイル内検索を閉じる" onClick={() => setOpen(false)}>
              <X />
            </Icon>
          </>
        ) : (
          <Icon label="ファイル内検索を開く" onClick={() => setOpen(true)}>
            <MagnifyingGlass />
          </Icon>
        )}
      </div>
      <div className="preview-text" tabIndex={0}>
        <pre aria-label="ファイルの内容" className="whitespace-pre-wrap">{content}</pre>
      </div>
    </div>
  )
}
