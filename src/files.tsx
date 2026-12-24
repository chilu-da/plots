import { useEffect, useRef, useState } from 'react'
import {
  DownloadSimple,
  File as FileIcon,
  Folder,
  FolderPlus,
  UploadSimple,
  FileArrowUp,
  Trash,
  CaretRight,
} from '@phosphor-icons/react'
import { api, addFile, editable, download, message, readFile, save, problem, type Data } from './data'
import { type Entry, maxBytes } from '../shared/model'
import {
  date,
  Actions,
  available,
  Button,
  Editor,
  Empty,
  Form,
  Icon,
  link,
  matches,
  Modal,
  Remove,
  Search,
  size,
  value,
} from './ui'
import { uid } from '../shared/model'
import { context } from './lists'

export function picture(file: Entry) {
  return /^image\/(jpeg|png|gif|webp|avif)$/.test(file.mime || '')
}
export function Picture({ file }: { file: Entry }) {
  const [url, set] = useState('')
  useEffect(() => {
    let live = true,
      src = ''
    readFile(file)
      .then((b) => {
        if (live) set((src = URL.createObjectURL(b.slice(0, b.size, file.mime))))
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
function Preview({ i, close }: { i: Entry; close: () => void }) {
  const [text, set] = useState('')
  const [versions, setVersions] = useState<Entry[]>([])
  const [error, show] = useState('')
  const [more, next] = useState(i.version > 1)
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
  const plain = /^(text\/|application\/json)/.test(i.mime || '') && i.bytes! <= 1024 * 1024
  useEffect(() => {
    if (plain)
      readFile(i)
        .then((b) => b.text())
        .then(set)
        .catch((e) => set(message(e)))
  }, [])
  return (
    <Modal title={i.name} close={close}>
      {picture(i) ? (
        <Picture file={i} />
      ) : plain ? (
        <pre className="whitespace-pre-wrap">{text}</pre>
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
    </Modal>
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
    if (i.kind !== 'folder') return false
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
        const dest = d.map.get(value(f, 'dest'))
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
          <option value="">受信箱</option>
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
}: {
  d: Data
  p?: Entry
  folder?: Entry
  selected: string
}) {
  const [q, query] = useState(''),
    [picked, pick] = useState<string[]>([]),
    [mode, set] = useState(''),
    [busy, progress] = useState(''),
    [errors, show] = useState<string[]>([])
  const input = useRef<HTMLInputElement>(null)
  const [replace, setReplace] = useState<Entry>()
  const [preview, open] = useState<Entry>()
  const [drag, setDrag] = useState(false)
  const scope = folder?.project ?? p?.id
  const rows = available(d)
    .filter(
      (i) =>
        ['file', 'folder'].includes(i.kind) &&
        (!scope || i.project === scope) &&
        (q ? matches(i, q) : i.parent === folder?.id),
    )
    .sort((a, b) => Number(b.kind === 'folder') - Number(a.kind === 'folder'))
  const chosen = rows.filter((i) => picked.includes(i.id))
  const crumbs: Entry[] = []
  for (let n = folder; n; n = n.parent ? d.map.get(n.parent) : undefined) crumbs.unshift(n)
  async function add(files: File[], original?: Entry) {
    if (busy || !editable()) return
    const failed: string[] = []
    for (const file of files) {
      progress(file.name)
      try {
        if (file.size > maxBytes) problem('1ファイルの上限は16 GiBです。')
        await addFile(file, original?.project ?? scope, original?.parent ?? folder?.id, original)
      } catch (e) {
        failed.push(file.name + '　' + message(e))
      }
    }
    show(failed)
    progress('')
    setReplace(undefined)
  }
  const reset = () => pick([])
  return (
    <section
      className={drag ? 'drag files' : 'files'}
      onDragOver={(e) => {
        e.preventDefault()
        setDrag(true)
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDrag(false)
        void add([...e.dataTransfer.files])
      }}
    >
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
            <Icon label="フォルダを作成" onClick={() => set('folder')}>
              <FolderPlus />
            </Icon>
            <Button
              disabled={!!busy}
              onClick={() => {
                setReplace(undefined)
                input.current?.click()
              }}
            >
              <UploadSimple />
              アップロード
            </Button>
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
          <a href={p ? '#/p/' + p.id + '/files' : '#/files'}>ファイル</a>
          {crumbs.map((i) => (
            <span className="tools" key={i.id}>
              <CaretRight />
              <a href={link(i)}>{i.name}</a>
            </span>
          ))}
        </div>
      )}
      {busy && <p role="status">読み込み中　{busy}</p>}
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
      {!rows.length ? (
        <Empty>{q ? '条件に合うファイルはありません' : 'ファイルはありません'}</Empty>
      ) : (
        rows.map((i) => {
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
                    <Folder size={22} />
                    {i.name}
                  </a>
                ) : (
                  <button className="name" onClick={() => open(i)}>
                    <FileIcon size={22} />
                    {i.name}
                  </button>
                )}
                <small>
                  {!p && context(i, d) + '　'}
                  {i.kind === 'file' && size(i.bytes!)}{' '}
                  {pending &&
                    (pending.error
                      ? '未送信'
                      : pending.progress
                        ? '転送済み ' + size(pending.progress)
                        : '送信待ち')}
                </small>
              </div>
              <div className="tools gap-0">
                {i.kind === 'file' && (
                  <>
                    <Icon
                      label={i.name + 'をダウンロード'}
                      onClick={() => readFile(i).then((b) => download(b, i.name))}
                    >
                      <DownloadSimple />
                    </Icon>
                    {editable() && (
                      <Icon
                        label="新しい版をアップロード"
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
                <Actions i={i} d={d} />
              </div>
            </div>
          )
        })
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
      {preview && <Preview i={preview} close={() => open(undefined)} />}
    </section>
  )
}
