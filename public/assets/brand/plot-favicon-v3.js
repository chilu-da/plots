// Keep one raster favicon candidate for Safari and other browsers. The dark
// markup in index.html remains the fallback until a light scheme is detected.
;(() => {
  if (typeof window.matchMedia !== 'function') return
  const light = window.matchMedia('(prefers-color-scheme: light)')
  const update = (rel, href) => {
    const current = document.head.querySelector('link[rel="' + rel + '"]')
    if (!current || current.getAttribute('href') === href) return
    const next = current.cloneNode(false)
    next.setAttribute('href', href)
    current.parentNode.replaceChild(next, current)
  }
  const sync = () => {
    update('icon', '/assets/brand/plot-tab-' + (light.matches ? 'light' : 'dark') + '-v3.png')
    update(
      'apple-touch-icon',
      light.matches ? '/assets/brand/plot-touch-light-v3.png' : '/apple-touch-icon.png?v=3',
    )
  }
  sync()
  if (typeof light.addEventListener === 'function') light.addEventListener('change', sync)
  else if (typeof light.addListener === 'function') light.addListener(sync)
  window.addEventListener('pageshow', sync)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) sync()
  })
})()
