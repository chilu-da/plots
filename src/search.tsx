import { sharedRoute } from './shared-route'
import { useEffect, useRef, useState } from 'react'
import { Popover } from 'radix-ui'
import { MagnifyingGlass, ArrowUpRight } from '@phosphor-icons/react'
import { available, go, Icon, link, matches, Search } from './ui'
import { type Data } from './data'
import { kinds } from '../shared/model'
import { ProjectMark } from './project-appearance'

export function HeaderSearch({ d }: { d: Data }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const composing = useRef(false)
  const term = query.trim()
  const results = term ? available(d).filter((item) => matches(item, term)) : []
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
              if (term && !composing.current) go(destination)
            }}
          >
            <Search label="名前・内容・タグを検索" value={query} change={setQuery} />
          </form>
          {term && (
            <div className="search-results">
              {results.length ? (
                results.slice(0, 7).map((i) => (
                  <a key={i.id} href={link(i)} onClick={() => setOpen(false)}>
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
              ) : (
                <p role="status">条件に合う項目はありません</p>
              )}
              {results.length > 0 && (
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
