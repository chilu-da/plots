import { projectHref } from './shared-route'
import { ProjectMark } from './project-appearance'
import { useEffect, useRef, useState } from 'react'
import {
  DownloadSimple,
  FolderPlus,
  UploadSimple,
  FileArrowUp,
  Trash,
  CaretRight,
  ArrowSquareOut,
  LinkSimple,
} from '@phosphor-icons/react'
import {
  api,
  addFile,
  addGigafile,
  editable,
  canUpload,
  isShared,
  download,
  message,
  readFile,
  save,
  problem,
  type Data,
} from './data'
import { type Entry, maxBytes, linkedDriveFile, folderScopeOf } from '../shared/model'
import { gigafileURL, linkedGigafileFile } from '../shared/gigafile'
import {
  date,
  Actions,
  available,
  Button,
  Editor,
  Empty,
  Form,
  Icon,
  Input,
  link,
  matches,
  Remove,
  Search,
  size,
  value,
} from './ui'
import { uid } from '../shared/model'
import { context } from './lists'
import { DrivePreview } from './drive-preview'
import { isOwner } from './data'
import { DetailPane } from './side-detail'
import { useFileContentSearch, readDocumentText } from './file-content-search'
import { isPDFFormat, isOCRFormat, isTextFormat, searchableText } from './text-search'
import { PDFPreview } from './pdf-preview'
import { TextPreview } from './text-preview'
import { FileSearchStatus } from './file-search-status'

export function picture(file: Entry) {
  return !!file.hash && (isOCRFormat(file) || /^image\/(jpeg|png|gif|webp|avif)$/.test(file.mime || ''))
}
export function Picture({ file }: { file: Entry }) {
  const [url, set] = useState('')
  useEffect(() => {
    let live = true,
      src = ''
    readFile(file)
      .then((b) => {
        if (live)
          set(
            (src = URL.createObjectURL(
              b.slice(
                0,
                b.size,
                isOCRFormat(file)
                  ? /\.png$/i.test(file.name) || file.mime === 'image/png'
                    ? 'image/png'
                    : 'image/jpeg'
                  : file.mime,
              ),
            )),
          )
      })
      .catch(() => set('error'))
    return () => {
      live = false
      URL.revokeObjectURL(src)
    }
  }, [file.hash])
  return url === 'error' ? (
    <span>画像を読み込めません</span>
  ) : url ? (
    <img draggable={false} src={url} alt={file.name} />
  ) : null
}
function Preview({ i, close, find }: { i: Entry; close: () => void; find: string }) {
  if (linkedGigafileFile(i))
    return (
      <DetailPane title={i.name} onClose={close}>
        <span>プレビューは利用できません。</span>
        <Button asChild>
          <a href={i.url} target="_blank" rel="noreferrer">
            <DownloadSimple />
            ダウンロード
          </a>
        </Button>
      </DetailPane>
    )
  if (linkedDriveFile(i))
    return (
      <DetailPane title={i.name} onClose={close}>
        {isOwner() && (
          <DrivePreview key={i.id + ':' + i.version} id={i.id} name={i.name} file find={find} />
        )}
        <Button asChild variant="secondary">
          <a href={i.url} target="_blank" rel="noreferrer">
            <ArrowSquareOut />
            Google Driveで開く
          </a>
        </Button>
      </DetailPane>
    )
  return <BlobPreview i={i} close={close} find={find} />
}
function BlobPreview({ i, close, find }: { i: Entry; close: () => void; find: string }) {
  const [text, set] = useState<string>()
  const [versions, setVersions] = useState<Entry[]>([])
  const [error, show] = useState('')
  const [more, next] = useState(!isShared() && i.version > 1)
  async function load() {
    try {
      const before = versions.at(-1)?.version ?? i.version
      const rows = await api<Entry[]>('files/' + i.id + '/versions?before=' + before)
      setVersions([...versions, ...rows])
      next(rows.length === 30)
    } catch (e) {
      show(message(e))
    }
  }
  async function restore(v: Entry) {
    if (!confirm('「' + v.name + '」の内容を新しい版として保存しますか？')) return
    try {
      await save({ ...i, hash: v.hash, name: v.name, bytes: v.bytes, mime: v.mime })
      close()
    } catch (e) {
      show(message(e))
    }
  }
  const document = searchableText(i) && isTextFormat(i)
  const plain = document || (/^(text\/|application\/json)/.test(i.mime || '') && i.bytes! <= 1024 * 1024)
  useEffect(() => {
    let active = true
    set(undefined)
    show('')
    if (plain || (find && isOCRFormat(i) && searchableText(i)))
      (document || isOCRFormat(i) ? readDocumentText(i) : readFile(i).then((b) => b.text()))
        .then((value) => {
          if (active) set(value)
        })
        .catch((e) => {
          if (active) show(message(e))
        })
    return () => {
      active = false
    }
  }, [i.id, i.hash, plain, document, find])
  return (
    <DetailPane title={i.name} onClose={close}>
      {isPDFFormat(i) ? (
        <PDFPreview file={i} find={find} />
      ) : picture(i) ? (
        <>
          <Picture file={i} />
          {find && text !== undefined && <TextPreview text={text} initialQuery={find} />}
        </>
      ) : plain ? (
        text !== undefined ? (
          <TextPreview text={text} initialQuery={find} />
        ) : (
          <div className="preview-text">{!error && <span role="status">読み込み中</span>}</div>
        )
      ) : (
        <span>プレビュー対象外の形式またはサイズです。</span>
      )}
      <div className="tools justify-between">
        <span>{size(i.bytes!)}</span>
        <Button
          onClick={() =>
            readFile(i)
              .then((blob) => download(blob, i.name))
              .catch((e) => show(message(e)))
          }
        >
          <DownloadSimple />
          ダウンロード
        </Button>
      </div>
      {versions.map((v) => (
        <div className="line" key={v.version}>
          <div>
            {v.name}
            <small>
              第{v.version}版　{date(v.modified)}　{size(v.bytes!)}
            </small>
          </div>
          <div className="tools">
            <Icon
              label={'第' + v.version + '版をダウンロード'}
              onClick={() =>
                readFile(v)
                  .then((b) => download(b, v.name))
                  .catch((e) => show(message(e)))
              }
            >
              <DownloadSimple />
            </Icon>
            {editable() && v.hash !== i.hash && (
              <Button variant="secondary" onClick={() => restore(v)}>
                この版を復元
              </Button>
            )}
          </div>
        </div>
      ))}
      {more && (
        <Button variant="ghost" onClick={load}>
          {versions.length ? '以前の版を表示' : 'バージョン履歴'}
        </Button>
      )}
      {error && <p role="alert">{error}</p>}
    </DetailPane>
  )
}
function Move({
  items,
  d,
  close,
  after,
}: {
  items: Entry[]
  d: Data
  close: () => void
  after: () => void
}) {
  const all = available(d)
  const blocked = new Set(items.map((i) => i.id))
  function path(i: Entry): string {
    return (i.parent ? path(d.map.get(i.parent)!) : context(i, d)) + ' / ' + i.name
  }
  const folders = all.filter((i) => {
    if (folderScopeOf(i) !== 'file') return false
    let n: Entry | undefined = i
    while (n) {
      if (blocked.has(n.id)) return false
      n = n.parent ? d.map.get(n.parent) : undefined
    }
    return true
  })
  return (
    <Form
      title={items.length + '件を移動'}
      action="移動"
      close={close}
      submit={async (f) => {
        const destination = value(f, 'dest')
        const dest = d.map.get(destination)
        if (
          destination &&
          (!dest ||
            !all.some((i) => i.id === destination) ||
            (dest.kind !== 'project' && !folders.some((i) => i.id === destination)))
        )
          problem('移動先が見つかりません。')
        const project = dest?.kind === 'project' ? dest.id : dest?.project
        if (
          items.some(
            (i) =>
              i.kind === 'folder' &&
              i.project !== project &&
              d.all.some((child) => child.parent === i.id),
          )
        )
          problem('中身があるフォルダは別のプロジェクトへ移せません。')
        await save(
          ...items.map((i) => ({
            ...i,
            project,
            parent: dest?.kind === 'folder' ? dest.id : undefined,
          })),
        )
        after()
      }}
    >
      <label>
        移動先
        <select name="dest">
          {!isShared() && <option value="">受信箱</option>}
          {all
            .filter((i) => i.kind === 'project')
            .map((i) => (
              <option value={i.id} key={i.id}>
                {i.name}
              </option>
            ))}
          {folders.map((i) => (
            <option key={i.id} value={i.id}>
              {path(i)}
            </option>
          ))}
        </select>
      </label>
    </Form>
  )
}
export function Files({
  d,
  p,
  folder,
  selected,
  previewId,
  find,
}: {
  d: Data
  p?: Entry
  folder?: Entry
  selected: string
  previewId: string
  find?: string
}) {
  const [q, query] = useState(''),
    [picked, pick] = useState<string[]>([]),
    [mode, set] = useState(''),
    [busy, progress] = useState(''),
    [transfer, setTransfer] = useState<{ sent: number; total: number }>(),
    [errors, show] = useState<string[]>([])
  const input = useRef<HTMLInputElement>(null)
  const uploading = useRef(false)
  const linking = useRef(false)
  const [linkBusy, setLinkBusy] = useState(false)
  const [replace, setReplace] = useState<Entry>()
  function open(id: string) {
    const [path, query] = location.hash.split('?')
    const params = new URLSearchParams(query)
    if (id) {
      params.set('preview', id)
      if (q.trim() && content.matches.has(id)) params.set('find', q.trim())
      else params.delete('find')
      const dest = path + '?' + params.toString()
      if (dest === location.hash) return
      sessionStorage.setItem(
        'scroll:' + location.hash.slice(1),
        String(document.querySelector('main')?.scrollTop || 0),
      )
      if ((document.querySelector('main')?.clientWidth ?? 0) > 880)
        sessionStorage.setItem(
          'scroll:' + dest.slice(1),
          String(document.querySelector('main')?.scrollTop || 0),
        )
      if (previewId) history.replaceState(history.state, '', dest)
      else history.pushState({ plotFilePreview: true }, '', dest)
    } else if (history.state?.plotFilePreview) {
      history.back()
      return
    } else {
      params.delete('preview')
      params.delete('find')
      if (selected) params.delete('select')
      history.replaceState(history.state, '', path + (params.size ? '?' + params.toString() : ''))
    }
    window.dispatchEvent(new Event('projects:navigate'))
  }
  const delegatedPreview = previewId || selected
  const preview = delegatedPreview
    ? available(d).find(
        (i) => i.id === delegatedPreview && i.kind === 'file' && (!p || i.project === p.id),
      )
    : undefined
  const [drag, setDrag] = useState(false)
  const scope = folder?.project ?? p?.id
  const candidates = available(d).filter(
    (i) => (i.kind === 'file' || folderScopeOf(i) === 'file') && (!scope || i.project === scope),
  )
  const content = useFileContentSearch(candidates, q)
  const rows = candidates
    .filter((i) => (q.trim() ? matches(i, q) || content.matches.has(i.id) : i.parent === folder?.id))
    .sort((a, b) => Number(b.kind === 'folder') - Number(a.kind === 'folder'))
  const chosen = rows.filter((i) => picked.includes(i.id))
  const crumbs: Entry[] = []
  for (let n = folder; n; n = n.parent ? d.map.get(n.parent) : undefined) crumbs.unshift(n)
  async function add(files: File[], original?: Entry) {
    if (uploading.current || !canUpload()) return
    uploading.current = true
    const failed: string[] = []
    for (const file of files) {
      progress(file.name)
      setTransfer(undefined)
      try {
        if (file.size > maxBytes) problem('1ファイルの上限は16 GiBです。')
        await addFile(
          file,
          original?.project ?? scope,
          original?.parent ?? folder?.id,
          original,
          (sent, total) => setTransfer({ sent, total }),
        )
      } catch (e) {
        failed.push(file.name + '　' + message(e))
      }
    }
    show(failed)
    progress('')
    setTransfer(undefined)
    uploading.current = false
    setReplace(undefined)
  }
  async function addLink(text: string) {
    const url = gigafileURL(text)
    if (!url) problem('ギガファイル便の共有URLを入力してください。')
    if (!editable() || linking.current) return
    const exists = available(d).find(
      (i) => linkedGigafileFile(i) && i.url === url && i.project === scope && i.parent === folder?.id,
    )
    if (exists) {
      query('')
      open(exists.id)
      return
    }
    linking.current = true
    setLinkBusy(true)
    try {
      await addGigafile(url, scope, folder?.id)
      query('')
      pick([])
      show([])
    } finally {
      linking.current = false
      setLinkBusy(false)
    }
  }
  // Paste directly into the file tab. Never intercept ordinary text input or other dialogs.
  useEffect(() => {
    function paste(e: ClipboardEvent) {
      if (!editable() || e.defaultPrevented || document.querySelector('[role="dialog"]')) return
      if (e.target instanceof Element && e.target.closest('input, textarea, [contenteditable="true"]'))
        return
      const url = gigafileURL(e.clipboardData?.getData('text/plain') || '')
      if (!url) return
      e.preventDefault()
      void addLink(url).catch((error) => show([message(error)]))
    }
    document.addEventListener('paste', paste)
    return () => document.removeEventListener('paste', paste)
  })
  const reset = () => pick([])
  return (
    <section
      className={'files split-view' + (drag ? ' drag' : '') + (preview ? ' has-detail' : '')}
      onDragOver={(e) => {
        e.preventDefault()
        if (canUpload()) setDrag(true)
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDrag(false)
        void add([...e.dataTransfer.files])
      }}
    >
      <div className="split-primary">
        <div className="bar">
          <Search
            value={q}
            change={(s) => {
              query(s)
              reset()
            }}
            label="ファイル・フォルダを検索"
          />
          {editable() && (
            <div className="tools ml-auto">
              <Icon label="リンクから追加" disabled={linkBusy} onClick={() => set('gigafile')}>
                <LinkSimple />
              </Icon>
              <Icon label="フォルダを作成" onClick={() => set('folder')}>
                <FolderPlus />
              </Icon>
              {canUpload() && (
                <Button
                  disabled={!!busy}
                  onClick={() => {
                    setReplace(undefined)
                    if (input.current) {
                      input.current.multiple = true
                      input.current.click()
                    }
                  }}
                >
                  <UploadSimple />
                  アップロード
                </Button>
              )}
              <input
                ref={input}
                aria-label="ファイルを選択"
                type="file"
                multiple={!replace}
                hidden
                onChange={(e) => {
                  void add(Array.from(e.target.files || []), replace)
                  e.target.value = ''
                }}
              />
            </div>
          )}
        </div>
        {crumbs.length > 0 && !q && (
          <div className="tools mb-5">
            <a href={p ? projectHref(p.id, '/files') : '#/files'}>ファイル</a>
            {crumbs.map((i) => (
              <span className="tools" key={i.id}>
                <CaretRight />
                <a href={link(i)}>{i.name}</a>
              </span>
            ))}
          </div>
        )}
        {busy && (
          <progress
            className="upload-progress"
            aria-label={busy + (isShared() ? 'のアップロード' : 'のアップロード準備')}
            max={transfer ? Math.max(1, transfer.total) : undefined}
            value={transfer ? (transfer.total ? transfer.sent : 1) : undefined}
          />
        )}
        {errors.map((e, k) => (
          <p role="alert" key={k}>
            {e}
          </p>
        ))}
        {!!chosen.length && (
          <div className="tools mb-4">
            <span>{chosen.length}件選択中</span>
            <Button variant="ghost" onClick={() => set('move')}>
              移動
            </Button>
            <Button variant="ghost" onClick={() => set('remove')}>
              <Trash />
              ゴミ箱に移す
            </Button>
            <Button variant="ghost" onClick={reset}>
              選択を解除
            </Button>
          </div>
        )}
        <FileSearchStatus result={content} />
        {!rows.length
          ? !content.pending &&
            !content.failed && (
              <Empty>{q.trim() ? '条件に合うファイルはありません' : 'ファイルはありません'}</Empty>
            )
          : rows.map((i) => {
              const pending = d.pending.find((x) => x.data.id === i.id)
              return (
                <div
                  className="row file"
                  key={i.id}
                  data-selected={selected === i.id || picked.includes(i.id)}
                >
                  {editable() && (
                    <label className="tick">
                      <input
                        aria-label={i.name + 'を選択'}
                        type="checkbox"
                        checked={picked.includes(i.id)}
                        onChange={(e) =>
                          pick(e.target.checked ? [...picked, i.id] : picked.filter((x) => x !== i.id))
                        }
                      />
                    </label>
                  )}
                  <div className="grow min-w-0">
                    {i.kind === 'folder' ? (
                      <a className="name" href={link(i)}>
                        <ProjectMark item={i} size={22} />
                        {i.name}
                      </a>
                    ) : (
                      <button
                        className="name"
                        aria-expanded={preview?.id === i.id}
                        onClick={() => open(i.id)}
                      >
                        <ProjectMark item={i} size={22} />
                        {i.name}
                      </button>
                    )}
                    <small>
                      {!p && context(i, d) + '　'}
                      {i.kind === 'file' &&
                        !linkedGigafileFile(i) &&
                        (linkedDriveFile(i) ? 'Google Drive' : size(i.bytes!))}{' '}
                      {pending?.error && '未送信'}
                    </small>
                    {pending?.progress !== undefined && !pending.error && (
                      <progress
                        className="upload-progress"
                        aria-label={i.name + 'のアップロード'}
                        max={Math.max(1, i.bytes || 0)}
                        value={pending.progress}
                      />
                    )}
                  </div>
                  <div className="tools gap-0">
                    {i.kind === 'file' && (
                      <>
                        {linkedGigafileFile(i) ? (
                          <Button asChild size="icon" variant="ghost">
                            <a
                              href={i.url}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={i.name + 'をダウンロード'}
                            >
                              <DownloadSimple />
                            </a>
                          </Button>
                        ) : linkedDriveFile(i) ? (
                          <Button asChild size="icon" variant="ghost">
                            <a
                              href={i.url}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={i.name + 'をGoogle Driveで開く'}
                            >
                              <ArrowSquareOut />
                            </a>
                          </Button>
                        ) : (
                          <>
                            <Icon
                              label={i.name + 'をダウンロード'}
                              onClick={() => readFile(i).then((b) => download(b, i.name))}
                            >
                              <DownloadSimple />
                            </Icon>
                            {canUpload() && (
                              <Icon
                                label="新しい版をアップロード"
                                disabled={!!busy}
                                onClick={() => {
                                  setReplace(i)
                                  if (input.current) {
                                    input.current.multiple = false
                                    input.current.click()
                                  }
                                }}
                              >
                                <FileArrowUp />
                              </Icon>
                            )}
                          </>
                        )}
                      </>
                    )}
                    <Actions i={i} d={d} />
                  </div>
                </div>
              )
            })}
        {linkBusy && <progress className="upload-progress" aria-label="ファイルを追加中" />}
        {mode === 'gigafile' && (
          <Form
            title="リンクから追加"
            action="追加"
            close={() => set('')}
            submit={async (f) => addLink(value(f, 'url'))}
          >
            <label>
              ギガファイル便の共有URL
              <Input
                name="url"
                type="url"
                required
                autoFocus
                onPaste={(e) => {
                  const url = gigafileURL(e.clipboardData.getData('text/plain'))
                  if (!url) return
                  e.preventDefault()
                  set('')
                  void addLink(url).catch((error) => show([message(error)]))
                }}
              />
            </label>
          </Form>
        )}
        {mode === 'folder' && (
          <Editor
            item={{ id: uid(), kind: 'folder', name: '', parent: folder?.id, project: scope }}
            d={d}
            close={() => set('')}
          />
        )}
        {mode === 'move' && <Move d={d} items={chosen} after={reset} close={() => set('')} />}
        {mode === 'remove' && chosen.length > 0 && (
          <Remove items={chosen} after={reset} close={() => set('')} />
        )}
      </div>
      {preview && (
        <Preview
          key={preview.id + ':' + preview.version}
          i={preview}
          close={() => open('')}
          find={find || ''}
        />
      )}
    </section>
  )
}
