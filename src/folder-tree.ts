import {
  folderScopeOf,
  folderScopeFor,
  folderPathValid,
  folderSubtreeFits,
  visible,
  type Entry,
  type FolderScope,
} from '../shared/model.ts'

export const folderSections = { file: 'files', note: 'notes', task: 'tasks' } as const
export const folderLabels = { file: 'ファイル', note: 'メモ', task: 'タスク' } as const

export function folderSuffix(scope: FolderScope, id: string) {
  return '/' + folderSections[scope] + (scope === 'note' ? '/folder/' : '/') + id
}

/** Return only a valid visible chain of folders, in root-to-leaf order. */
export function folderAncestors(item: Entry, map: Map<string, Entry>): Entry[] {
  const scope = folderScopeFor(item)
  const chain: Entry[] = []
  const seen = new Set([item.id])
  let id = item.parent
  while (id) {
    const folder = map.get(id)
    if (
      !folder ||
      seen.has(id) ||
      !scope ||
      folderScopeOf(folder) !== scope ||
      folder.project !== item.project ||
      !visible(folder, map)
    )
      return []
    seen.add(id)
    chain.unshift(folder)
    id = folder.parent
  }
  return chain
}

export function inFolder(
  item: Entry,
  folder: Entry | undefined,
  map: Map<string, Entry>,
  recursive = false,
) {
  if (!folder) return recursive || !item.parent
  if (
    item.id === folder.id ||
    item.project !== folder.project ||
    folderScopeFor(item) !== folderScopeOf(folder)
  )
    return false
  return recursive
    ? folderAncestors(item, map).some((i) => i.id === folder.id)
    : item.parent === folder.id
}

/** A move never changes the project or the content type, nor enters a descendant. */
export function folderMoveTargets(item: Entry, map: Map<string, Entry>) {
  const scope = folderScopeFor(item)
  if (!scope) return []
  return [...map.values()].filter(
    (i) =>
      i.id !== item.id &&
      i.project === item.project &&
      folderScopeOf(i) === scope &&
      visible(i, map) &&
      !folderAncestors(i, map).some((ancestor) => ancestor.id === item.id) &&
      folderPathValid({ ...item, parent: i.id }, map) &&
      folderSubtreeFits({ ...item, parent: i.id }, map),
  )
}

export function folderLocation(item: Entry, map: Map<string, Entry>, global: boolean) {
  return [
    ...(global ? [item.project ? map.get(item.project)?.name || '' : '受信箱'] : []),
    ...folderAncestors(item, map).map((i) => i.name),
  ]
    .filter(Boolean)
    .join(' / ')
}
