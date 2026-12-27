import { folderScopeOf, idSchema, linkedDriveFile } from '../shared/model.ts'
import { fail, get, owner, type Context } from './store.ts'

export async function previewTarget(c: Context, id: string, provider: 'figma' | 'drive', file = false) {
  owner(c)
  const item = await get(c, idSchema.parse(id))
  if (
    !item ||
    item.deleted ||
    item.purged ||
    item.provider !== provider ||
    !item.target ||
    (file ? !linkedDriveFile(item) : item.kind !== 'connection') ||
    !item.project
  )
    fail(404, '連携先が見つかりません。')
  const allow = c.keys.ALLOWED_TARGETS?.split(',').map((x) => x.trim())
  if (allow && !allow.includes(provider + ':' + item.target))
    fail(403, 'この連携先の API は許可されていません。')
  const project = await get(c, item.project)
  if (!project || project.kind !== 'project' || project.deleted || project.purged)
    fail(404, 'プロジェクトが見つかりません。')
  let parent = item.parent
  const seen = new Set<string>()
  while (parent) {
    if (seen.has(parent) || seen.size >= 20) fail(404, 'ファイルの場所を確認できません。')
    seen.add(parent)
    const folder = await get(c, parent)
    if (
      !folder ||
      folderScopeOf(folder) !== 'file' ||
      folder.deleted ||
      folder.purged ||
      folder.project !== item.project
    )
      fail(404, 'ファイルの場所を確認できません。')
    parent = folder.parent
  }
  return item
}
