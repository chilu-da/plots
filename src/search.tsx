import { sharedRoute } from './shared-route'
import { useEffect, useRef, useState } from 'react'
import { Popover } from 'radix-ui'
import { MagnifyingGlass, ArrowUpRight } from '@phosphor-icons/react'
import { available, go, Icon, matches, Search } from './ui'
import { type Data } from './data'
import { kinds } from '../shared/model'
import { ProjectMark } from './project-appearance'
import { useFileContentSearch } from './file-content-search'
import { FileSearchStatus } from './file-search-status'
import { resultHref } from './file-search-status'

export function HeaderSearch({ d }: { d: Data }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const composing = useRef(false)
  const term = query.trim()
  const candidates = available(d)
  const content = useFileContentSearch(candidates, term, open)
  const results = term
    ? candidates.filter((item) => matches(item, term) || content.matches.has(item.id))
    : []
  const destination = '/search?q=' + encodeURIComponent(term)
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        e.key.toLowerCase() !== 'k' ||
        !(e.metaKey || e.ctrlKey) ||
        document.querySelector('[aria-modal=true]')
      )
        return
      e.preventDefault()
      setOpen(true)
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <Icon label="横断検索">
          <MagnifyingGlass />
        </Icon>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          aria-label="横断検索"
          align="end"
          sideOffset={12}
          collisionPadding={16}
          className="search-panel"
        >
          <form
            role="search"
            onCompositionStart={() => {
              composing.current = true
            }}
            onCompositionEnd={() => {
              composing.current = false
            }}
            onSubmit={(e) => {
              e.preventDefault()
              if (term && !composing.current) {
                setOpen(false)
                go(destination)
              }
            }}
          >
            <Search label="名前・内容・タグを検索" value={query} change={setQuery} />
          </form>
          {term && (
            <div className="search-results">
              <FileSearchStatus result={content} />
              {results.length
                ? results.slice(0, 7).map((i) => (
                    <a
                      key={i.id}
                      href={resultHref(i, term, content.matches.has(i.id))}
                      onClick={() => setOpen(false)}
                    >
                      {(i.kind === 'project' || i.projectIcon || i.projectColor) && (
                        <ProjectMark item={i} size={18} />
                      )}
                      <span>
                        {i.name}
                        <small>{kinds[i.kind]}</small>
                      </span>
                      <ArrowUpRight size={17} />
                    </a>
                  ))
                : !content.pending && !content.failed && <p role="status">条件に合う項目はありません</p>}
              {(results.length > 0 || content.pending || content.failed > 0) && (
                <a
                  className="all-results"
                  href={(sharedRoute()?.[0] || '#') + destination}
                  onClick={() => setOpen(false)}
                >
                  検索結果をすべて表示
                </a>
              )}
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
