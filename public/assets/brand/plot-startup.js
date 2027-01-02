/* Theme preference and accessible live colour tokens, adapted from chilu.dev.
   A parser-blocking script: saved colours are applied before the first stylesheet. */
(() => {
  'use strict';
  const root = document.documentElement;
  const key = 'plot:daylight:v1';
  const clamp = (n, a = 0, b = 1) => Math.max(a, Math.min(b, n));
  const hex = a => '#' + a.map(n => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, '0')).join('');
  const mix = (a, b, t) => a.map((n, i) => n + (b[i] - n) * t);
  const rgb8 = a => a.map(n => Math.round(clamp(n, 0, 255)));
  const linear = n => (n /= 255, n < .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4);
  const lum = ([r, g, b]) => .2126 * linear(r) + .7152 * linear(g) + .0722 * linear(b);
  const contrast = (a, b) => (Math.max(lum(a), lum(b)) + .05) / (Math.min(lum(a), lum(b)) + .05);
  const black = [0, 0, 0], white = [255, 255, 255], brand = [102, 162, 222];
  const stops = [
    [0, white], [.3, [237, 233, 229]], [.55, [182, 175, 181]],
    [.73, [113, 113, 123]], [.9, [53, 55, 59]], [1, [31, 32, 33]]
  ];
  function background(t) {
    let i = 0;
    while (i < stops.length - 2 && t > stops[i + 1][0]) i++;
    const a = stops[i], b = stops[i + 1], v = (t - a[0]) / (b[0] - a[0]);
    return rgb8(mix(a[1], b[1], v));
  }
  // Preserve each token's preferred colour when it already passes contrast.
  // Interpolation toward the selected neutral keeps as much of its hue as possible.
  function ensure(preferred, toward, surfaces, ratio) {
    preferred = rgb8(preferred);
    if (surfaces.every(s => contrast(preferred, s) >= ratio)) return preferred;
    let lo = 0, hi = 1;
    for (let i = 0; i < 14; i++) {
      const m = (lo + hi) / 2, candidate = rgb8(mix(preferred, toward, m));
      if (surfaces.every(s => contrast(candidate, s) >= ratio)) hi = m;
      else lo = m;
    }
    return rgb8(mix(preferred, toward, hi));
  }
  function makePalette(value) {
    const bg = background(value), dark = lum(bg) < .17913, ink = dark ? white : black;
    // Keep decorative surfaces on the same side of the contrast boundary as
    // the page. This prevents unreadable menu labels at the day/night midpoint.
    const offset = (light, night) => light + (night - light) * value;
    const surface = ensure(bg.map(n => n + offset(-10, 13)), dark ? black : white, [ink], 4.51);
    const line = ensure(bg.map(n => n + offset(-39, 28)), dark ? black : white, [ink], 4.51);
    const fg = ensure(dark ? white : [31, 31, 31], ink, [bg, surface, line], 4.5);
    const muted = ensure(dark ? [163,164,164] : [95,96,97], ink, [bg, surface], 4.5);
    const accent = ensure(brand, ink, [bg, surface, line], 3);
    const accentInk = contrast(bg, accent) >= 4.5 ? bg : contrast(black, accent) >= 4.5 ? black : white;
    return {
      value, bg: hex(bg), fg: hex(fg), muted: hex(muted), surface: hex(surface),
      line: hex(line), accent: hex(accent), accentInk: hex(accentInk), brand: hex(brand),
      inkLevel: fg[0] / 255, colorScheme: dark ? 'dark' : 'light'
    };
  }
  let value = 1, state = makePalette(value);
  function read() {
    try {
      const raw = localStorage.getItem(key);
      if (raw !== null && raw.trim() !== '' && Number.isFinite(Number(raw))) return clamp(Number(raw));
    } catch {}
    return null;
  }
  function apply(next, { persist = true } = {}) {
    if (next === null || !Number.isFinite(Number(next))) return {...state};
    value = clamp(Number(next));
    state = makePalette(value);
    root.classList.toggle('dark', state.colorScheme === 'dark');
    const tokens = {
      background: state.bg, foreground: state.fg, card: state.surface, popover: state.surface,
      muted: state.surface, 'muted-foreground': state.muted, primary: state.fg,
      'primary-foreground': state.bg, secondary: state.surface, accent: state.surface,
      border: state.line, input: state.line, ring: state.accent
    };
    // At both endpoints Plot's established design tokens remain authoritative.
    for (const [k, v] of Object.entries(tokens)) {
      if (value === 0 || value === 1) root.style.removeProperty('--' + k);
      else root.style.setProperty('--' + k, v);
    }
    root.style.colorScheme = state.colorScheme;
    root.dataset.theme = state.colorScheme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', state.bg);
    document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', state.colorScheme);
    if (persist) { try { localStorage.setItem(key, String(value)); } catch {} }
    const detail = {...state};
    document.dispatchEvent(new CustomEvent('plot:theme', { detail }));
    return detail;
  }
  window.plotAppearance = {
    get: () => value,
    set: apply,
    palette: () => ({...state})
  };
  apply(read() ?? 1, {persist: false});
  window.addEventListener('pageshow', () => {
    // Restored BFCache documents can precede the Settings page's last change.
    const saved = read();
    if (saved !== null && saved !== value) apply(saved, {persist: false});
  });
  window.addEventListener('storage', e => {
    if (e.key !== key && e.key !== null) return;
    apply(read() ?? 1, {persist: false});
  });
})();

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
