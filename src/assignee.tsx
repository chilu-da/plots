import { useEffect, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Input } from './components/ui/input'
import { assigneeMembers } from './data'
import {
  insertReference,
  mentionQuery,
  normalizeMention,
  rebaseReferences,
  type DraftReference,
  type MentionQuery,
} from './chat-mentions'

type Person = { id: string; name: string }
export function AssigneeInput({
  project,
  body,
  refs,
  change,
}: {
  project: string
  body: string
  refs: DraftReference[]
  change: (body: string, refs: DraftReference[]) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const id = useId()
  const composing = useRef(false)
  const [query, setQuery] = useState<MentionQuery>()
  const [people, setPeople] = useState<Person[]>([])
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const [choice, setChoice] = useState(0)
  const open = !!query && !!project
  useEffect(() => {
    setPeople([])
    setLoaded(false)
    setFailed(false)
    setQuery(undefined)
  }, [project])
  useEffect(() => {
    if (!open) return
    let live = true
    setLoaded(false)
    setFailed(false)
    assigneeMembers(project)
      .then((list) => {
        if (live) {
          setPeople(list)
          setLoaded(true)
        }
      })
      .catch(() => {
        if (live) setFailed(true)
      })
    return () => {
      live = false
    }
  }, [project, open])
  const matches = query
    ? people.filter((p) => normalizeMention(p.name).includes(normalizeMention(query.text))).slice(0, 20)
    : []
  const active = Math.min(choice, matches.length - 1)
  function update(value: string, caret: number, nextRefs = refs) {
    if (composing.current) return
    setQuery(mentionQuery(value, caret, nextRefs))
    setChoice(0)
  }
  function select(person: Person) {
    if (!query || refs.length >= 20) return
    const result = insertReference(body, refs, query, { ...person, kind: 'person' })
    if (result.body.length > 100) return
    flushSync(() => {
      change(result.body, result.refs)
      setQuery(undefined)
    })
    input.current?.focus()
    input.current?.setSelectionRange(result.caret, result.caret)
  }
  return (
    <div className="relative min-w-0">
      <Input
        ref={input}
        name="assignee"
        aria-label="担当者"
        aria-autocomplete="list"
        aria-controls={open ? id : undefined}
        aria-activedescendant={open && active >= 0 ? id + '-' + active : undefined}
        maxLength={100}
        value={body}
        onChange={(e) => {
          const value = e.target.value
          const nextRefs = rebaseReferences(body, value, refs)
          change(value, nextRefs)
          update(value, e.target.selectionStart ?? value.length, nextRefs)
        }}
        onClick={(e) => update(e.currentTarget.value, e.currentTarget.selectionStart ?? body.length)}
        onBlur={() => setQuery(undefined)}
        onCompositionStart={() => {
          composing.current = true
          setQuery(undefined)
        }}
        onCompositionEnd={(e) => {
          composing.current = false
          update(e.currentTarget.value, e.currentTarget.selectionStart ?? body.length)
        }}
        onKeyDown={(e) => {
          if (composing.current || e.nativeEvent.isComposing || !open) return
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            setQuery(undefined)
          } else if (matches.length && ['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) {
            e.preventDefault()
            if (e.key === 'Enter') select(matches[active])
            else setChoice((active + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length)
          }
        }}
      />
      {open && (
        <div className="assignee-suggestions" id={id} role="listbox" aria-label="担当者の候補">
          {loaded &&
            matches.map((p, i) => (
              <button
                key={p.id}
                id={id + '-' + i}
                type="button"
                role="option"
                aria-selected={active === i}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => select(p)}
              >
                {p.name}
              </button>
            ))}
          {failed ? (
            <small>メンバーを取得できません。</small>
          ) : !loaded ? (
            <small role="status">読み込み中</small>
          ) : (
            !matches.length && <small>該当するメンバーはいません</small>
          )}
        </div>
      )}
    </div>
  )
}
