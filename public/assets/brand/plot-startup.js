// Plot always opens in dark mode, including before the application bundle loads.
document.documentElement.classList.add('dark')

// A failed initial module load cannot be handled by React because React is not
// running yet. Keep the original splash structure and expose a recovery action.
function showStartupError() {
  const splash = document.querySelector('[data-plot-bootstrap]')
  if (!splash || splash.querySelector('[role="alert"]')) return
  splash.removeAttribute('role')
  splash.removeAttribute('aria-label')
  const error = document.createElement('div')
  error.className = 'plot-startup-error'
  const message = document.createElement('p')
  message.setAttribute('role', 'alert')
  message.textContent = 'Plotを読み込めませんでした。'
  const retry = document.createElement('button')
  retry.type = 'button'
  retry.textContent = '再読み込み'
  retry.addEventListener('click', () => location.reload())
  error.append(message, retry)
  splash.append(error)
}
window.addEventListener('error', event => {
  const target = event.target
  if (target instanceof HTMLScriptElement && target.type === 'module' &&
      new URL(target.src, location.href).origin === location.origin) {
    showStartupError()
  }
}, true)
