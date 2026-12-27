import { useState } from 'react'
import { CaretRight, FolderPlus } from '@phosphor-icons/react'
import { uid, type Entry, type FolderScope } from '../shared/model'
import { editable, isShared, save, type Data } from './data'
import { Actions, available, Form, Icon, Input, link, value } from './ui'
import { ProjectMark } from './project-appearance'
import { folderAncestors, folderLabels, folderLocation, folderSections } from './folder-tree'
import { projectHref } from './shared-route'

type ContentScope = Exclude<FolderScope, 'file'>
export function scopedFolderLink(i: Entry, fromAll = false) {
  return link(i) + (fromAll && !isShared() && i.project ? '?from=all' : '')
}

export function FolderBreadcrumbs({
  d,
  p,
  folder,
  scope,
  fromAll,
}: {
  d: Data
  p?: Entry
  folder?: Entry
  scope: ContentScope
  fromAll?: boolean
}) {
  if (!folder) return null
  const global = !p || (!!fromAll && !isShared())
  const root = global ? '#/' + folderSections[scope] : projectHref(p!.id, '/' + folderSections[scope])
  return (
    <nav className="tools mb-4 min-w-0 wrap-anywhere" aria-label="フォルダの階層">
      <a href={root}>{folderLabels[scope]}</a>
      {[...folderAncestors(folder, d.map), folder].map((i) => (
        <span className="tools min-w-0 wrap-anywhere" key={i.id}>
          <CaretRight aria-hidden="true" />
          {i.id === folder.id ? (
            <span aria-current="page">{i.name}</span>
          ) : (
            <a href={scopedFolderLink(i, global)}>{i.name}</a>
          )}
        </span>
      ))}
    </nav>
  )
}

export function CreateScopedFolder({
  d,
  p,
  folder,
  scope,
  defaultProject,
  after,
}: {
  d: Data
  p?: Entry
  folder?: Entry
  scope: ContentScope
  defaultProject?: string
  after?: (i: Entry) => void
}) {
  const [open, set] = useState(false)
  if (!editable()) return null
  const projects = available(d).filter((i) => i.kind === 'project')
  const fixed = !!folder || !!p
  const fallback = defaultProject || (scope === 'note' && projects.length === 1 ? projects[0].id : '')
  return (
    <>
      <Icon
        label="フォルダを作成"
        disabled={scope === 'note' && !projects.length}
        onClick={() => set(true)}
      >
        <FolderPlus />
      </Icon>
      {open && (
        <Form
          title="フォルダを作成"
          action="作成"
          close={() => set(false)}
          submit={async (f) => {
            const project = folder ? folder.project : p?.id || value(f, 'project') || undefined
            if (scope === 'note' && !project) throw new Error('所属プロジェクトを選択してください。')
            if (project && !projects.some((i) => i.id === project))
              throw new Error('所属プロジェクトが見つかりません。')
            const [i] = await save({
              id: uid(),
              kind: 'folder',
              folderScope: scope,
              project,
              parent: folder?.id,
              name: value(f, 'name'),
            })
            after?.(i)
          }}
        >
          <label>
            フォルダ名
            <Input name="name" autoFocus required maxLength={255} pattern=".*\\S.*" />
          </label>
          {!fixed && (
            <label>
              所属プロジェクト
              <select name="project" defaultValue={fallback} required={scope === 'note'}>
                <option value="">{scope === 'note' ? 'プロジェクトを選択' : '受信箱'}</option>
                {projects.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </Form>
      )}
    </>
  )
}

export function FolderRows({
  d,
  rows,
  global,
  showLocation,
}: {
  d: Data
  rows: Entry[]
  global: boolean
  showLocation: boolean
}) {
  if (!rows.length) return null
  return (
    <div className="mb-4" role="group" aria-label="フォルダ">
      {rows.map((i) => (
        <div key={i.id} className="row flex flex-wrap items-center gap-2 py-1">
          <div className="grow min-w-0 basis-32">
            <a href={scopedFolderLink(i, global)} className="name min-w-0 wrap-anywhere">
              <ProjectMark item={i} size={22} />
              <span>{i.name}</span>
            </a>
            {showLocation && (
              <small className="block wrap-anywhere">{folderLocation(i, d.map, global)}</small>
            )}
          </div>
          <Actions i={i} d={d} />
        </div>
      ))}
    </div>
  )
}
