/** Keep a shared project's capability in its own URL namespace. */
export function sharedRoute(hash = location.hash) {
  return /^#\/(share|shared)\/([a-f0-9-]+)(?=\/|\?|$)/.exec(hash)
}
export function projectHref(id: string, suffix = '') {
  const shared = sharedRoute()
  return (shared ? shared[0] : '#/p/' + id) + suffix
}
export function scopedPath(hash: string, project: string) {
  const route = sharedRoute('#' + hash)
  return route ? '/p/' + project + hash.slice(route[0].length - 1) : hash
}

/** Settings return only to a route within the same project, including folders/filters. */
export function projectSettingsHref(id: string, path: string) {
  const from = path.slice(('/p/' + id).length) || '/overview'
  return projectHref(id, '/settings?from=' + encodeURIComponent(from))
}
export function projectSettingsBackHref(id: string, path: string) {
  const from = new URLSearchParams(path.split('?')[1]).get('from') || '/overview'
  const valid =
    /^\/(overview|files|tasks|notes|connections|chat|members)(?:[/?]|$)/.test(from) &&
    !from.includes('#')
  return projectHref(id, valid ? from : '/overview')
}
