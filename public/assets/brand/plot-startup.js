// Apply the same appearance setting as the app before the first paint.
// Keep the favicon's independent system appearance handling unchanged.
;(() => {
  let theme = 'system'
  try {
    theme = localStorage.getItem('theme') || 'system'
  } catch {}
  const dark =
    theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.classList.toggle('dark', dark)

  // A failed initial module must not leave the static loading screen forever.
  // This marker disappears as soon as React mounts any of the actual screens.
  const fail = (event) => {
    if (
      !(event instanceof ErrorEvent) &&
      !(event.target instanceof HTMLScriptElement && event.target.type === 'module')
    )
      return
    const startup = document.querySelector('[data-plot-bootstrap]')
    if (!startup) return
    startup.removeAttribute('data-plot-bootstrap')
    startup.removeAttribute('aria-label')
    startup.setAttribute('role', 'alert')
    const detail = document.createElement('div')
    detail.className = 'plot-startup-error'
    detail.textContent = 'Plotを読み込めませんでした。'
    const retry = document.createElement('button')
    retry.type = 'button'
    retry.textContent = '再読み込み'
    retry.addEventListener('click', () => location.reload())
    detail.append(document.createElement('br'), retry)
    startup.append(detail)
  }
  window.addEventListener('error', fail, true)
})()
