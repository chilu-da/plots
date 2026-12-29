import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import {
  ArrowsOut,
  ArrowsIn,
  CaretLeft,
  CaretRight,
  MagnifyingGlass,
  Minus,
  Plus,
  X,
} from '@phosphor-icons/react'
import type { Entry } from '../shared/model'
import { readPreviewFile } from './document-cache'
import { openPDF, pdfIndex, warmPDF } from './document-text'
import { maxTextBytes, containsText } from './text-search'
import { Icon, Search } from './ui'

export function PDFPreview({ file, blob, find = '' }: { file?: Entry; blob?: Blob; find?: string }) {
  const [pdf, setPDF] = useState<PDFDocumentProxy>()
  const [source, setSource] = useState<Blob>()
  const [page, setPage] = useState(1)
  const [query, setQuery] = useState(find)
  const [search, setSearch] = useState(!!find)
  const [texts, setTexts] = useState<string[]>([])
  const [error, setError] = useState('')
  const [indexError, setIndexError] = useState(false)
  const [indexing, setIndexing] = useState(false)
  const [rendered, setRendered] = useState(false)
  const [full, setFull] = useState(false)
  const [zoom, setZoom] = useState(1)
  const canvas = useRef<HTMLCanvasElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const area = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    if (full) dialog.current?.showModal()
    else if (button.current && document.activeElement === document.body) button.current.focus()
    return () => {
      if (full) dialog.current?.close()
    }
  }, [full])
  useEffect(() => {
    let active = true
    let doc: PDFDocumentProxy | undefined
    setPDF(undefined)
    setSource(undefined)
    setPage(1)
    setTexts([])
    setError('')
    setIndexError(false)
    setRendered(false)
    setFirstPaint(false)
    if (file && (file.bytes || 0) > maxTextBytes) {
      setError('16 MiBを超えるPDFはダウンロードして開いてください。')
      return
    }
    // Fetch the viewer code in parallel with the verified file.
    void Promise.all([blob ? Promise.resolve(blob) : readPreviewFile(file!), warmPDF()])
      .then(async ([data]) => {
        const p = await openPDF(data)
        doc = p
        if (active) {
          setSource(data)
          setPDF(p)
        } else void p.destroy()
      })
      .catch(() => {
        if (active) setError('PDFを読み込めませんでした。')
      })
    return () => {
      active = false
      if (doc) void doc.destroy()
    }
  }, [file?.hash, blob])
  useEffect(() => {
    if (!pdf || !area.current) return
    const target = area.current
    const measure = () => setWidth(Math.round(target.clientWidth))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(target)
    return () => observer.disconnect()
  }, [pdf, full])
  useEffect(() => {
    if (!pdf || !canvas.current || !width) return
    let active = true
    let cancel: (() => void) | undefined
    const target = canvas.current
    setRendered(false)
    void pdf
      .getPage(page)
      .then(async (p) => {
        if (!active) return
        const base = p.getViewport({ scale: 1 })
        const displayWidth = Math.min(width, full ? 1200 : width) * zoom
        const scale = Math.min(
          (displayWidth * Math.min(devicePixelRatio || 1, 2)) / base.width,
          2400 / Math.max(base.width, base.height),
        )
        const viewport = p.getViewport({ scale })
        target.width = Math.ceil(viewport.width)
        target.height = Math.ceil(viewport.height)
        target.style.width = displayWidth + 'px'
        const task = p.render({ canvas: target, viewport })
        cancel = () => task.cancel()
        await task.promise
        if (active) {
          setRendered(true)
          // Fetch the adjacent page metadata without rendering it.
          if (page < pdf.numPages) void pdf.getPage(page + 1).catch(() => {})
        }
      })
      .catch(() => {
        if (active) setError('ページを表示できませんでした。')
      })
    return () => {
      active = false
      cancel?.()
    }
  }, [pdf, page, width, full, zoom])
  // First paint takes priority. Extract only for a genuine search, update results
  // as pages finish, and reuse the index already prepared by global search.
  const needed = !!query.trim() && search
  const [firstPaint, setFirstPaint] = useState(false)
  useEffect(() => {
    if (rendered) setFirstPaint(true)
  }, [rendered])
  useEffect(() => {
    if (!source || !needed || !firstPaint) return
    let active = true
    const index = pdfIndex(source)
    setTexts([...index.pages])
    setIndexError(false)
    setIndexing(true)
    const listener = (pages: string[]) => {
      if (active) setTexts(pages)
    }
    index.listeners.add(listener)
    void index.promise
      .then(listener)
      .catch(() => {
        if (active) setIndexError(true)
      })
      .finally(() => {
        if (active) setIndexing(false)
      })
    return () => {
      active = false
      index.listeners.delete(listener)
    }
  }, [source, needed, firstPaint])
  const hits = query.trim() ? texts.flatMap((t, i) => (containsText(t, query) ? [i + 1] : [])) : []
  const firstHit = hits[0]
  useEffect(() => {
    if (firstHit) setPage(firstHit)
  }, [firstHit, query])
  function move(delta: number) {
    const at = hits.indexOf(page)
    if (hits.length)
      setPage(
        hits[at < 0 ? (delta > 0 ? 0 : hits.length - 1) : (at + delta + hits.length) % hits.length],
      )
  }
  const content = error ? (
    <p role="alert">{error}</p>
  ) : !pdf ? (
    <p role="status">読み込み中</p>
  ) : (
    <>
      <div className="file-find pdf-toolbar">
        <Icon label="前のページ" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>
          <CaretLeft />
        </Icon>
        <span>
          {page} / {pdf.numPages}
        </span>
        <Icon label="次のページ" disabled={page === pdf.numPages} onClick={() => setPage((p) => p + 1)}>
          <CaretRight />
        </Icon>
        <Icon
          label={search ? 'ファイル内検索を閉じる' : 'ファイル内検索を開く'}
          onClick={() => setSearch((v) => !v)}
        >
          {search ? <X /> : <MagnifyingGlass />}
        </Icon>
        <Icon
          label="縮小"
          disabled={zoom <= 0.5}
          onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}
        >
          <Minus />
        </Icon>
        <Icon label="拡大" disabled={zoom >= 3} onClick={() => setZoom((z) => Math.min(3, z + 0.25))}>
          <Plus />
        </Icon>
      </div>
      {search && (
        <div className="file-find" role="search" aria-label="ファイル内検索">
          <Search label="ファイル内を検索" value={query} change={setQuery} />
          <Icon label="前の一致ページ" disabled={!hits.length} onClick={() => move(-1)}>
            <CaretLeft />
          </Icon>
          <Icon label="次の一致ページ" disabled={!hits.length} onClick={() => move(1)}>
            <CaretRight />
          </Icon>
          <small role="status">
            {indexError
              ? '本文を取得できませんでした'
              : query.trim()
                ? indexing && !hits.length
                  ? '本文を検索中'
                  : hits.length + 'ページ'
                : ''}
          </small>
        </div>
      )}
      <div ref={area} className="pdf-page-area">
        <canvas
          ref={canvas}
          aria-label={page + 'ページ'}
          style={{ visibility: rendered ? 'visible' : 'hidden' }}
        />
      </div>
    </>
  )
  return (
    <>
      <div className="pdf-preview">
        <div className="pdf-expand">
          <Icon ref={button} label="全画面表示" onClick={() => setFull(true)}>
            <ArrowsOut />
          </Icon>
        </div>
        {!full && content}
      </div>
      {full &&
        createPortal(
          <dialog
            className="pdf-fullscreen"
            ref={dialog}
            aria-label="PDF全画面表示"
            onCancel={(e) => {
              e.preventDefault()
              setFull(false)
            }}
          >
            <div className="pdf-expand">
              <Icon label="全画面表示を終了" onClick={() => setFull(false)}>
                <ArrowsIn />
              </Icon>
            </div>
            {content}
          </dialog>,
          document.body,
        )}
    </>
  )
}
