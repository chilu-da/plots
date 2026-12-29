import { useEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { CaretLeft, CaretRight, MagnifyingGlass, X } from '@phosphor-icons/react'
import type { Entry } from '../shared/model'
import { readFile } from './data'
import { openPDF, pdfTexts } from './document-text'
import { maxTextBytes, containsText } from './text-search'
import { Icon, Search } from './ui'

export function PDFPreview({ file, blob, find = '' }: { file?: Entry; blob?: Blob; find?: string }) {
  const [pdf, setPDF] = useState<PDFDocumentProxy>()
  const [page, setPage] = useState(1)
  const [query, setQuery] = useState(find)
  const [search, setSearch] = useState(!!find)
  const [started, setStarted] = useState(!!find)
  const [texts, setTexts] = useState<string[]>([])
  const [error, setError] = useState('')
  const [indexError, setIndexError] = useState(false)
  const [indexing, setIndexing] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let active = true
    let doc: PDFDocumentProxy | undefined
    setPDF(undefined)
    setPage(1)
    setTexts([])
    setError('')
    setIndexError(false)
    if (file && (file.bytes || 0) > maxTextBytes) {
      setError('16 MiBを超えるPDFはダウンロードして開いてください。')
      return
    }
    void (blob ? Promise.resolve(blob) : readFile(file!))
      .then(openPDF)
      .then((p) => {
        doc = p
        if (active) setPDF(p)
        else void p.destroy()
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
    if (!pdf || !canvas.current) return
    let active = true
    let cancel: (() => void) | undefined
    const target = canvas.current
    void pdf
      .getPage(page)
      .then((p) => {
        if (!active) return
        const base = p.getViewport({ scale: 1 })
        const viewport = p.getViewport({ scale: Math.min(2, 2400 / Math.max(base.width, base.height)) })
        target.width = Math.ceil(viewport.width)
        target.height = Math.ceil(viewport.height)
        const task = p.render({ canvas: target, viewport })
        cancel = () => task.cancel()
        return task.promise
      })
      .catch(() => {
        if (active) setError('ページを表示できませんでした。')
      })
    return () => {
      active = false
      cancel?.()
    }
  }, [pdf, page])
  useEffect(() => {
    if (!pdf || !started || texts.length === pdf.numPages) return
    let active = true
    setIndexing(true)
    void pdfTexts(pdf)
      .then((result) => {
        if (active) setTexts(result)
      })
      .catch(() => {
        if (active) setIndexError(true)
      })
      .finally(() => {
        if (active) setIndexing(false)
      })
    return () => {
      active = false
    }
  }, [pdf, started, texts.length])
  const hits = query.trim() ? texts.flatMap((t, i) => (containsText(t, query) ? [i + 1] : [])) : []
  const hitKey = hits.join(',')
  useEffect(() => {
    if (hitKey) setPage(Number(hitKey.split(',')[0]))
  }, [hitKey, query])
  function move(delta: number) {
    if (!hits.length) return
    const at = hits.indexOf(page)
    setPage(hits[at < 0 ? (delta > 0 ? 0 : hits.length - 1) : (at + delta + hits.length) % hits.length])
  }
  if (error) return <p role="alert">{error}</p>
  if (!pdf) return <p role="status">読み込み中</p>
  return (
    <div className="pdf-preview">
      <div className="file-find">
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
          onClick={() => {
            setSearch((v) => !v)
            setStarted(true)
          }}
        >
          {search ? <X /> : <MagnifyingGlass />}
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
            {indexing
              ? '本文を検索中'
              : indexError
                ? '本文を取得できませんでした'
                : query.trim()
                  ? hits.length + 'ページ'
                  : ''}
          </small>
        </div>
      )}
      <canvas
        ref={canvas}
        style={{ display: 'block', width: '100%', height: 'auto', background: 'white' }}
        aria-label={page + 'ページ'}
      />
    </div>
  )
}
