import { useRef, useState } from 'react'
import { Archive, ArrowUUpLeft, CaretDown, Gear, PencilSimple, Star, Trash } from '@phosphor-icons/react'
import { DropdownMenu } from 'radix-ui'
import { editable, isShared, save, type Data } from './data'
import { Editor, Form, go, Input, Remove, value } from './ui'
import { ProjectMark } from './project-appearance'
import type { Entry } from '../shared/model'

export function ProjectMenu({ project, d }: { project: Entry; d: Data }) {
  const [mode, setMode] = useState<'settings' | 'rename' | 'remove' | ''>('')
  const openingDialog = useRef(false)
  const selectDialog = (next: typeof mode) => {
    openingDialog.current = true
    setMode(next)
  }
  const close = () => setMode('')
  const title = (
    <>
      <ProjectMark item={project} size={22} />
      <span className="project-name-text">{project.name}</span>
    </>
  )
  if (!editable())
    return (
      <h1 className="frame-title" title={project.name}>
        {title}
      </h1>
    )
  return (
    <>
      <h1 className="frame-title project-menu-title" title={project.name}>
        <DropdownMenu.Root modal={false}>
          <DropdownMenu.Trigger className="project-menu-trigger" aria-label={project.name}>
            {title}
            <CaretDown size={14} className="project-menu-caret" aria-hidden="true" />
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              className="project-menu"
              aria-labelledby={undefined}
              aria-label="プロジェクトの管理"
              align="start"
              sideOffset={6}
              collisionPadding={12}
              onCloseAutoFocus={(event) => {
                if (openingDialog.current) {
                  event.preventDefault()
                  openingDialog.current = false
                }
              }}
            >
              <DropdownMenu.Item onSelect={() => selectDialog('settings')}>
                <Gear size={20} />
                プロジェクト設定
              </DropdownMenu.Item>
              <DropdownMenu.Item onSelect={() => selectDialog('rename')}>
                <PencilSimple size={20} />
                名前を変更
              </DropdownMenu.Item>
              <DropdownMenu.Item onSelect={() => void save({ ...project, star: !project.star })}>
                <Star size={20} weight={project.star ? 'fill' : 'regular'} />
                {project.star ? 'スターを外す' : 'スターを付ける'}
              </DropdownMenu.Item>
              <DropdownMenu.Item onSelect={() => void save({ ...project, archived: !project.archived })}>
                {project.archived ? <ArrowUUpLeft size={20} /> : <Archive size={20} />}
                {project.archived ? 'アーカイブから戻す' : 'アーカイブ'}
              </DropdownMenu.Item>
              {!isShared() && (
                <>
                  <DropdownMenu.Separator />
                  <DropdownMenu.Item
                    className="project-menu-danger"
                    onSelect={() => selectDialog('remove')}
                  >
                    <Trash size={20} />
                    削除
                  </DropdownMenu.Item>
                </>
              )}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </h1>
      {mode === 'settings' && (
        <Editor
          d={d}
          item={project}
          close={close}
          title="プロジェクト設定"
          className="project-settings-dialog"
        />
      )}
      {mode === 'rename' && (
        <Form
          title="名前を変更"
          action="保存"
          close={close}
          className="project-settings-dialog"
          submit={async (f) => {
            await save({ ...project, name: value(f, 'name') })
          }}
        >
          <label>
            プロジェクト名
            <Input
              name="name"
              autoFocus
              required
              maxLength={255}
              pattern=".*\S.*"
              defaultValue={project.name}
            />
          </label>
        </Form>
      )}
      {mode === 'remove' && <Remove items={[project]} close={close} after={() => go('/projects')} />}
    </>
  )
}
