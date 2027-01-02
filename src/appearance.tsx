import { useEffect, useRef, useState } from 'react'

type Palette = { value: number; bg: string }
type Daylight = HTMLElement & { value: number; hostBackground: string }
declare global {
  interface Window {
    plotAppearance?: {
      get(): number
      palette(): Palette
      set(value: number, opts?: { persist: boolean }): Palette
    }
  }
}

export const themeLabel = () => {
  const v = window.plotAppearance?.get() ?? 1
  return v === 1 ? 'ダーク' : v === 0 ? 'ライト' : '中間'
}
export function subscribeTheme(callback: () => void) {
  document.addEventListener('plot:theme', callback)
  return () => document.removeEventListener('plot:theme', callback)
}

export function Appearance() {
  const host = useRef<HTMLDivElement>(null)
  const [fallback, setFallback] = useState(false)
  useEffect(() => {
    if (fallback) return
    let disposed = false
    let cleanup = () => {}
    import('./daylight-control.js')
      .then(() => {
        const theme = window.plotAppearance
        if (disposed || !host.current) return
        if (!theme) {
          setFallback(true)
          return
        }
        const el = document.createElement('daylight-mode') as Daylight
        el.setAttribute('value', String(theme.get()))
        el.hostBackground = theme.palette().bg
        let dirty = false
        const input = () => {
          dirty = true
          theme.set(el.value, { persist: false })
        }
        const commit = () => {
          dirty = false
          theme.set(el.value)
        }
        const commitUnfinished = () => {
          if (dirty) commit()
        }
        const sync = () => {
          const { bg, value } = theme.palette()
          el.hostBackground = bg
          if (Math.abs(el.value - value) > 1e-9) {
            dirty = false
            el.value = value
          }
        }
        const noGraphics = () => setFallback(true)
        el.addEventListener('daylightunavailable', noGraphics)
        el.addEventListener('modeinput', input)
        el.addEventListener('modechange', commit)
        document.addEventListener('plot:theme', sync)
        window.addEventListener('pagehide', commitUnfinished)
        host.current.replaceChildren(el)
        cleanup = () => {
          commitUnfinished()
          window.removeEventListener('pagehide', commitUnfinished)
          document.removeEventListener('plot:theme', sync)
          el.removeEventListener('daylightunavailable', noGraphics)
          el.removeEventListener('modeinput', input)
          el.removeEventListener('modechange', commit)
          el.remove()
        }
      })
      .catch(() => {
        if (!disposed) setFallback(true)
      })
    return () => {
      disposed = true
      cleanup()
    }
  }, [fallback])
  return (
    <section aria-label="モード">
      <h2>モード</h2>
      {fallback ? (
        <input
          aria-label="モード"
          type="range"
          min="0"
          max="1"
          step="0.025"
          defaultValue={window.plotAppearance?.get() ?? 1}
          onChange={(e) => window.plotAppearance?.set(e.currentTarget.valueAsNumber)}
        />
      ) : (
        <div ref={host} style={{ aspectRatio: '1.76' }} />
      )}
    </section>
  )
}
