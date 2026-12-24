import { z } from 'zod'
import { serviceCredential } from './integrations.ts'
import { target } from './services.ts'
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
const auth = async (c: Context, id: string, requested?: string) => {
  const item = await target(c, id)
  if (item.provider !== 'figma') fail(400, 'Figmaの連携先を選んでください。')
  const cred = await serviceCredential(c, 'figma')
  const token = cred?.token || c.keys.FIGMA_TOKEN
  if (!token) fail(409, 'Figmaに接続してください。')
  const headers: Record<string, string> = cred?.token
    ? { Authorization: 'Bearer ' + token }
    : { 'X-Figma-Token': token }
  async function read(path: string): Promise<any> {
    const r = await fetch('https://api.figma.com' + path, {
      redirect: 'manual',
      headers: { ...headers, Accept: 'application/json' },
    })
    if (r.status === 429) fail(429, 'Figmaの利用上限に達しました。時間をおいて再試行してください。')
    if ([401, 403].includes(r.status))
      fail(403, 'Figmaのファイルを開く権限がありません。接続中のアカウントを確認してください。')
    if (r.status === 404) fail(404, 'Figmaのファイルまたはレイヤーが見つかりません。')
    if (!r.ok) fail(502, 'Figmaを読み込めませんでした。')
    return r.json()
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
export async function figmaTree(c: Context, id: string, file?: string, node?: string) {
  const { key, read } = await auth(c, id, file)
  if (node) {
    const nodeId = nodeSchema.parse(node)
    const data = await read(
      '/v1/files/' + key + '/nodes?' + new URLSearchParams({ ids: nodeId, depth: '1' }),
    )
    const document: Node | undefined = data.nodes?.[nodeId]?.document
    if (!document || document.id !== nodeId) fail(404, 'レイヤーが見つかりません。')
    return { children: (document.children || []).map(nodeSummary) }
  }
  const data = await read('/v1/files/' + key + '?depth=2')
  if (!Array.isArray(data.document?.children)) fail(502, 'Figmaのページを読み込めませんでした。')
  return {
    name: String(data.name || 'Figma').slice(0, 500),
    pages: data.document.children.map((page: Node) => ({
      ...nodeSummary(page),
      children: (page.children || []).map(nodeSummary),
    })),
    // Local components present in the file-content response only. No library scope is required.
    components: [
      ...Object.entries(data.components || {}).map(([id, metadata]) => ({
        id,
        metadata,
        type: 'COMPONENT',
      })),
      ...Object.entries(data.componentSets || {}).map(([id, metadata]) => ({
        id,
        metadata,
        type: 'COMPONENT_SET',
      })),
    ]
      .filter(({ metadata }) => (metadata as { remote?: boolean })?.remote !== true)
      .map(({ id, metadata, type }) => ({
        id,
        type,
        name: String((metadata as { name?: string })?.name || id).slice(0, 500),
        expandable: false,
      })),
  }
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
  const url = new URL(image)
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
  const imageResponse = await fetch(url, { redirect: 'manual', headers: { Accept: 'image/png' } })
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
