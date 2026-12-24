import { useEffect, useId, useRef, type ReactNode } from 'react'
import { X } from '@phosphor-icons/react'
import { Icon } from './ui'

/** A sibling of .split-primary, never a dialog. Focus is not trapped. */
export function DetailPane({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children: ReactNode
}) {
  const label = useId()
  const panel = useRef<HTMLElement>(null)
  useEffect(() => {
    const scope = panel.current?.closest('.split-view')
    const opener = scope?.querySelector('.split-primary [aria-expanded=true]') || document.activeElement
    panel.current?.focus({ preventScroll: true })
    return () => {
      requestAnimationFrame(() => {
        if (
          opener instanceof HTMLElement &&
          opener.isConnected &&
          !scope?.querySelector('.split-detail')
        )
          opener.focus({ preventScroll: true })
      })
    }
  }, [])
  return (
    <aside
      ref={panel}
      tabIndex={-1}
      className="split-detail"
      aria-labelledby={label}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault()
          onClose()
        }
      }}
    >
      <div className="detail-bar">
        <h2 id={label}>{title}</h2>
        <Icon label="閉じる" onClick={onClose}>
          <X />
        </Icon>
      </div>
      <div className="detail-content">{children}</div>
    </aside>
  )
}
