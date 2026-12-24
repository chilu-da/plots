import type { ReactNode } from 'react'

// Render Markdown as elements rather than injecting the user's text as HTML.
function inline(text: string, depth = 0): ReactNode[] {
  if (depth > 6) return [text]
  const out: ReactNode[] = []
  const token = /(`[^`]+\`|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|\*[^*]+\*|_[^_]+_|\[[^\]]+\]\([^)]+\))/g
  let pos = 0
  for (const m of text.matchAll(token)) {
    out.push(text.slice(pos, m.index))
    pos = m.index! + m[0].length
    const t = m[0],
      key = m.index
    if (t[0] === '`') out.push(<code key={key}>{t.slice(1, -1)}</code>)
    else if (t.startsWith('**') || t.startsWith('__'))
      out.push(<strong key={key}>{inline(t.slice(2, -2), depth + 1)}</strong>)
    else if (t.startsWith('~~')) out.push(<s key={key}>{inline(t.slice(2, -2), depth + 1)}</s>)
    else if (t[0] === '[') {
      const at = t.indexOf('](')
      const url = t.slice(at + 2, -1)
      out.push(
        /^https?:\/\//i.test(url) ? (
          <a key={key} href={url} rel="noopener noreferrer" target="_blank">
            {t.slice(1, at)}
          </a>
        ) : (
          t
        ),
      )
    } else out.push(<em key={key}>{inline(t.slice(1, -1), depth + 1)}</em>)
  }
  out.push(text.slice(pos))
  return out
}
export function Markdown({ source }: { source: string }) {
  const lines = source.replaceAll('\r\n', '\n').split('\n')
  const out: ReactNode[] = []
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n],
      key = n
    if (line.startsWith('```')) {
      const code: string[] = []
      while (++n < lines.length && !lines[n].startsWith('```')) code.push(lines[n])
      out.push(
        <pre key={key}>
          <code>{code.join('\n')}</code>
        </pre>,
      )
    } else if (/^#{1,6}\s/.test(line)) {
      const [, marks, rest] = line.match(/^(#{1,6})\s+(.*)$/)!
      const H = ('h' + marks.length) as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6'
      out.push(<H key={key}>{inline(rest)}</H>)
    } else if (/^\s*([-*+] |\d+\. )/.test(line)) {
      const ordered = /^\s*\d+\. /.test(line)
      const re = ordered ? /^\s*\d+\. / : /^\s*[-*+] /
      const items: ReactNode[] = []
      do {
        const raw = lines[n].replace(re, '')
        const task = raw.match(/^\[([ xX])\]\s+(.*)$/)
        items.push(
          <li key={n}>
            {task ? (
              <>
                <input
                  type="checkbox"
                  disabled
                  checked={task[1].toLowerCase() === 'x'}
                  aria-label={task[2]}
                />{' '}
                {inline(task[2])}
              </>
            ) : (
              inline(raw)
            )}
          </li>,
        )
        n++
      } while (n < lines.length && re.test(lines[n]))
      n--
      const L = ordered ? 'ol' : 'ul'
      out.push(<L key={key}>{items}</L>)
    } else if (/^> ?/.test(line)) {
      out.push(<blockquote key={key}>{inline(line.replace(/^> ?/, ''))}</blockquote>)
    } else if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      out.push(<hr key={key} />)
    } else if (line.trim()) out.push(<p key={key}>{inline(line)}</p>)
    else out.push(<br key={key} />)
  }
  return <div className="note-prose">{out}</div>
}
