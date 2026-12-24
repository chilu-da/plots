import { gigafileFallbackName, gigafileURL } from '../shared/gigafile.ts'
import { fail } from './store.ts'

function plainText(value: string) {
  return value
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (match, entity: string) => {
      const named: Record<string, string> = {
        amp: '&',
        lt: '<',
        gt: '>',
        quot: '"',
        apos: "'",
        nbsp: ' ',
      }
      if (entity[0] !== '#') return named[entity.toLowerCase()] ?? match
      const n =
        entity[1].toLowerCase() === 'x'
          ? Number.parseInt(entity.slice(2), 16)
          : Number.parseInt(entity.slice(1), 10)
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''
    })
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, 255)
}
export function gigafileName(html: string, url: string) {
  const single = html.match(/<([\w-]+)\b[^>]*\bid\s*=\s*["']dl["'][^>]*>([\s\S]*?)<\/\1\s*>/i)
  const name = single ? plainText(single[2]) : ''
  // A masked filename is not a real name. The user can rename the reference.
  if (name && !name.includes('*')) return name
  return gigafileFallbackName(url)
}

export async function gigafileMetadata(value: string, request = fetch) {
  const url = gigafileURL(value)
  if (!url) fail(400, 'ギガファイル便の共有URLを入力してください。')
  const fallback = { url, name: gigafileFallbackName(url) }
  // Fetch only the sharing HTML, never download.php or a file body.
  // Do not follow redirects, send cookies, or accept user-controlled hosts.
  let response: Response
  try {
    response = await request(url, {
      redirect: 'manual',
      headers: { Accept: 'text/html' },
      signal: AbortSignal.timeout(5000),
    })
  } catch {
    return fallback
  }
  if (response.status === 404 || response.status === 410) {
    await response.body?.cancel()
    fail(404, 'ファイルが見つからないか、ダウンロード期限が切れています。')
  }
  if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('text/html')) {
    await response.body?.cancel()
    return fallback
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let html = '',
    bytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > 1024 * 1024) return fallback
      html += decoder.decode(value, { stream: true })
    }
    html += decoder.decode()
    return { url, name: gigafileName(html, url) }
  } catch {
    return fallback
  } finally {
    await reader.cancel().catch(() => {})
  }
}
