import { useRef, useState } from 'react'
import {
  Archive,
  ArrowUUpLeft,
  CaretDown,
  Gear,
  PencilSimple,
  Star,
  Trash,
  SquaresFour,
  Users,
  House,
  FileText,
  CheckSquare,
  NotePencil,
  Tray,
  ClockCounterClockwise,
} from '@phosphor-icons/react'
import { DropdownMenu } from 'radix-ui'
import { editable, isShared, isOwner, save } from './data'
import { Form, go, Input, Remove, value } from './ui'
import { ProjectMark } from './project-appearance'
import type { Entry } from '../shared/model'
import { projectHref, projectSettingsHref } from './shared-route'
import { Brand } from './brand'

export function ProjectMenu({ project, tab, path }: { project: Entry; tab: string; path: string }) {
  const [mode, setMode] = useState<'rename' | 'remove' | ''>('')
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
              aria-label="プロジェクトメニュー"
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
              <DropdownMenu.Item asChild>
                <a href="#/projects">
                  <House size={20} />
                  ホーム
                </a>
              </DropdownMenu.Item>
              <DropdownMenu.Item asChild>
                <a
                  href={projectHref(project.id, '/overview')}
                  aria-current={tab === 'overview' ? 'page' : undefined}
                  data-area="overview"
                >
                  <SquaresFour size={20} />
                  概要
                </a>
              </DropdownMenu.Item>
              <DropdownMenu.Item asChild>
                <a
                  href={projectHref(project.id, '/members')}
                  aria-current={tab === 'members' ? 'page' : undefined}
                  data-area="members"
                >
                  <Users size={20} />
                  メンバー
                </a>
              </DropdownMenu.Item>
              {editable() && (
                <>
                  <DropdownMenu.Separator />
                  <DropdownMenu.Item asChild>
                    <a href={projectSettingsHref(project.id, path)}>
                      <Gear size={20} />
                      プロジェクト設定
                    </a>
                  </DropdownMenu.Item>
                  <DropdownMenu.Item onSelect={() => selectDialog('rename')}>
                    <PencilSimple size={20} />
                    名前を変更
                  </DropdownMenu.Item>
                  <DropdownMenu.Item onSelect={() => void save({ ...project, star: !project.star })}>
                    <Star size={20} weight={project.star ? 'fill' : 'regular'} />
                    {project.star ? 'スターを外す' : 'スターを付ける'}
                  </DropdownMenu.Item>
                  <DropdownMenu.Item
                    onSelect={() => void save({ ...project, archived: !project.archived })}
                  >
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
                </>
              )}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </h1>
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

export function WorkspaceMenu({ title, path }: { title: string; path: string }) {
  const entries = [
    ['projects', 'ホーム', House],
    ['files', 'ファイル', FileText],
    ['tasks', 'タスク', CheckSquare],
    ['notes', 'メモ', NotePencil],
    ['inbox', '受信箱', Tray],
    ['star', 'スター', Star],
    ['trash', 'ゴミ箱', Trash],
    ['settings/audit', '変更履歴', ClockCounterClockwise],
  ] as const
  return (
    <h1 className="frame-title project-menu-title" title={title || 'Plot'}>
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger className="project-menu-trigger" aria-label={title || 'Plot'}>
          {title ? <span className="project-name-text">{title}</span> : <Brand size={22} />}
          <CaretDown size={14} className="project-menu-caret" aria-hidden="true" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            className="project-menu"
            aria-labelledby={undefined}
            aria-label="ワークスペースメニュー"
            align="start"
            sideOffset={6}
            collisionPadding={12}
          >
            {entries
              .filter(([key]) => key !== 'settings/audit' || isOwner())
              .map(([key, label, I]) => (
                <DropdownMenu.Item asChild key={key}>
                  <a href={'#/' + key} aria-current={path === '/' + key ? 'page' : undefined}>
                    <I size={20} />
                    {label}
                  </a>
                </DropdownMenu.Item>
              ))}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </h1>
  )
}
