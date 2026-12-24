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
