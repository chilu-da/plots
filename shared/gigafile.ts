// Only actual sharing URLs on numbered GigaFile download servers are accepted.
export function gigafileURL(value: string): string | undefined {
  try {
    const url = new URL(value.trim())
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      !/^\d{1,4}\.gigafile\.(nu|jp)$/.test(url.hostname) ||
      !/^\/\d{4}-[a-zA-Z0-9-]{8,128}\/?$/.test(url.pathname)
    )
      return
    return url.origin + url.pathname.replace(/\/$/, '')
  } catch {
    return
  }
}
export function linkedGigafileFile(i: {
  kind: string
  url?: string
  hash?: string
  provider?: string
  target?: string
}) {
  return (
    i.kind === 'file' && !i.hash && !i.provider && !i.target && !!i.url && gigafileURL(i.url) === i.url
  )
}
export function gigafileFallbackName(url: string) {
  return 'ファイル ' + new URL(url).pathname.slice(1)
}
