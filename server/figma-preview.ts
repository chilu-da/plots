import { z } from 'zod'
import { serviceCredential } from './integrations.ts'
import { previewTarget } from './preview-auth.ts'
import type { FigmaNode, FigmaTree } from '../shared/resources.ts'
import { fail, type Context } from './store.ts'

const keySchema = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/)
const nodeSchema = z.string().regex(/^[a-zA-Z0-9:;_-]{1,512}$/)
type Node = { id: string; name?: string; type: string; children?: Node[] }
const expandable = new Set([
  'DOCUMENT',
  'CANVAS',
  'FRAME',
  'GROUP',
  'COMPONENT',
  'COMPONENT_SET',
  'INSTANCE',
  'SECTION',
  'BOOLEAN_OPERATION',
  'WIDGET',
])
function nodeSummary(n: Node) {
  return {
    id: n.id,
    name: String(n.name || n.type).slice(0, 500),
    type: n.type,
    expandable: expandable.has(n.type),
  }
}
const auth = async (c: Context, id: string, requested?: string, requestSignal?: AbortSignal) => {
  requestSignal ??= AbortSignal.timeout(15000)
  const item = await previewTarget(c, id, 'figma')
  const cred = await serviceCredential(c, 'figma')
  const token = cred?.token || c.keys.FIGMA_TOKEN
  if (!token) fail(409, 'Figmaに接続してください。')
  const headers: Record<string, string> = cred?.token
    ? { Authorization: 'Bearer ' + token }
    : { 'X-Figma-Token': token }
  async function read(path: string, maxBytes = 16 * 1024 * 1024, signal = requestSignal): Promise<any> {
    const r = await fetch('https://api.figma.com' + path, {
      redirect: 'manual',
      headers: { ...headers, Accept: 'application/json' },
      ...(signal ? { signal } : {}),
    })
    if (r.status === 429) fail(429, 'Figmaの利用上限に達しました。時間をおいて再試行してください。')
    if ([401, 403].includes(r.status))
      fail(403, 'Figmaのファイルを開く権限がありません。接続中のアカウントを確認してください。')
    if (r.status === 404) fail(404, 'Figmaのファイルまたはレイヤーが見つかりません。')
    if (!r.ok) fail(502, 'Figmaを読み込めませんでした。')
    const tooLarge = () =>
      fail(413, 'Figmaの読み込み上限を超えました。Figmaでファイルを開いてください。')
    if (Number(r.headers.get('content-length')) > maxBytes) {
      await r.body?.cancel()
      tooLarge()
    }
    if (!r.body) fail(502, 'Figmaを読み込めませんでした。')
    const reader = r.body.getReader()
    let bytes = 0
    // Count decompressed bytes, including chunked responses without Content-Length.
    const decoder = new TextDecoder()
    const parts: string[] = []
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > maxBytes) {
        await reader.cancel()
        tooLarge()
      }
      parts.push(decoder.decode(value, { stream: true }))
    }
    parts.push(decoder.decode())
    try {
      return JSON.parse(parts.join(''))
    } catch {
      fail(502, 'Figmaを読み込めませんでした。')
    }
  }
  let key: string
  if (item.target!.startsWith('https://www.figma.com/files/project/')) {
    key = keySchema.parse(requested)
    const folderId = item.target!.split('/').pop()!
    // Revalidate membership for every request so moved/deleted files and OAuth changes cannot leak cached data.
    const data = await read('/v2/folders/' + folderId + '/files')
    if (!Array.isArray(data.files) || !data.files.some((f: { key: string }) => f.key === key))
      fail(404, 'この連携先にファイルがありません。')
  } else {
    key = keySchema.parse(new URL(item.target!).pathname.split('/')[2])
    if (requested && requested !== key) fail(404, 'この連携先にファイルがありません。')
  }
  return { key, read }
}
export async function figmaTree(c: Context, id: string, file?: string): Promise<FigmaTree> {
  const { key, read } = await auth(c, id, file)
  const data = await read('/v1/files/' + key + '?depth=5')
  if (!Array.isArray(data.document?.children)) fail(502, 'Figmaのページを読み込めませんでした。')
  let remaining = 2500,
    truncated = false
  function compact(n: Node, depth: number): FigmaNode | undefined {
    if (--remaining < 0) {
      truncated = true
      return
    }
    if (!nodeSchema.safeParse(n?.id).success || typeof n.type !== 'string')
      fail(502, 'Figmaのレイヤー構造を読み込めませんでした。')
    const children: FigmaNode[] = []
    if (depth >= 5 && expandable.has(n.type)) truncated = true
    if (depth < 5 && Array.isArray(n.children))
      for (const child of n.children) {
        if (remaining <= 0) {
          truncated = true
          break
        }
        const value = compact(child, depth + 1)
        if (value) children.push(value)
      }
    return { id: n.id, name: String(n.name || '').slice(0, 255), type: n.type.slice(0, 60), children }
  }
  const pages: FigmaNode[] = []
  for (const page of data.document.children) {
    if (remaining <= 0) {
      truncated = true
      break
    }
    const value = compact(page, 1)
    if (value) pages.push(value)
  }
  return { name: String(data.name || 'Figma').slice(0, 255), pages, truncated }
}
export async function figmaComponents(
  c: Context,
  id: string,
  file?: string,
  requestSignal?: AbortSignal,
) {
  // Full file content can be expensive; fetch only from the explicit Components tab.
  // Do not request library scopes, and never use metadata-only entries as a component list.
  const timeout = AbortSignal.timeout(25000)
  const signal = requestSignal ? AbortSignal.any([requestSignal, timeout]) : timeout
  let data: any
  try {
    const { key, read } = await auth(c, id, file, signal)
    data = await read('/v1/files/' + key, 16 * 1024 * 1024, signal)
  } catch (e) {
    if (timeout.aborted) fail(504, 'Figmaの読み込みがタイムアウトしました。再読み込みしてください。')
    throw e
  }
  if (!data.document || !Array.isArray(data.document.children))
    fail(502, 'Figmaのコンポーネントを読み込めませんでした。')
  const stack: Node[] = [data.document],
    visited = new Set<string>()
  const components: ReturnType<typeof nodeSummary>[] = []
  let count = 0
  while (stack.length) {
    const node = stack.pop()!
    if (++count > 100000 || components.length > 5000)
      fail(413, 'コンポーネント一覧の読み込み上限を超えました。Figmaでファイルを開いてください。')
    if (
      !node ||
      typeof node.id !== 'string' ||
      !nodeSchema.safeParse(node.id).success ||
      typeof node.type !== 'string'
    )
      fail(502, 'Figmaのレイヤー構造を読み込めませんでした。')
    if (visited.has(node.id)) continue
    visited.add(node.id)
    if (node.type === 'COMPONENT' || node.type === 'COMPONENT_SET') {
      const metadata =
        node.type === 'COMPONENT' ? data.components?.[node.id] : data.componentSets?.[node.id]
      if (metadata?.remote !== true) components.push({ ...nodeSummary(node), expandable: false })
    }
    // Instance subtrees represent references, not definitions in this file.
    if (node.type !== 'INSTANCE' && Array.isArray(node.children)) {
      if (node.children.length + stack.length + count > 100000)
        fail(413, 'コンポーネント一覧の読み込み上限を超えました。Figmaでファイルを開いてください。')
      for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i])
    }
  }
  if (components.length > 5000)
    fail(413, 'コンポーネント一覧の読み込み上限を超えました。Figmaでファイルを開いてください。')
  return { components }
}
export async function figmaImage(c: Context, id: string, file?: string, node?: string) {
  const nodeId = nodeSchema.parse(node)
  const { key, read } = await auth(c, id, file)
  const result = await read(
    '/v1/images/' + key + '?' + new URLSearchParams({ ids: nodeId, format: 'png', scale: '1' }),
  )
  const image = result.images?.[nodeId]
  if (!image) fail(404, 'このレイヤーは画像として表示できません。')
  // Never fetch arbitrary URLs, credentials/redirects, or forward the signed URL to the browser.
  let url: URL
  try {
    url = new URL(image)
  } catch {
    fail(502, 'Figmaの画像配信先を確認できませんでした。')
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !(
      /^(?:figma-alpha-api|s3-alpha-sig)\.figma\.com$/i.test(url.hostname) ||
      /^(?:figma-alpha-api|figma-alpha)\.s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/i.test(url.hostname)
    )
  )
    fail(502, 'Figmaの画像配信先を確認できませんでした。')
  const imageResponse = await fetch(url, {
    redirect: 'manual',
    headers: { Accept: 'image/png' },
    signal: AbortSignal.timeout(15000),
  })
  if (!imageResponse.ok) fail(502, '画像を読み込めませんでした。再読み込みしてください。')
  if (imageResponse.headers.get('content-type')?.split(';')[0] !== 'image/png' || !imageResponse.body)
    fail(502, 'Figmaの画像形式を確認できませんでした。')
  const max = 20 * 1024 * 1024
  if (Number(imageResponse.headers.get('content-length')) > max)
    fail(413, '画像が大きすぎるため、レイヤーを選んでください。')
  const reader = imageResponse.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel()
      fail(413, '画像が大きすぎるため、レイヤーを選んでください。')
    }
    chunks.push(value)
  }
  const output = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    output.set(chunk, offset)
    offset += chunk.byteLength
  }
  if (output.length < 8 || ![137, 80, 78, 71, 13, 10, 26, 10].every((x, i) => output[i] === x))
    fail(502, 'Figmaの画像形式を確認できませんでした。')
  return new Response(output, {
    headers: {
      'Content-Type': 'image/png',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  })
}
