import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import { isOCRFormat, isPDFFormat, isTextFormat } from './text-search'

// OCR engines sometimes insert spaces between Japanese glyphs.
function compactJapanese(text: string) {
  return text.replace(
    /([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])\s+(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])/gu,
    '$1',
  )
}

export const warmPDF = () => import('pdfjs-dist')

export async function openPDF(blob: Blob) {
  const [pdfjs, data] = await Promise.all([warmPDF(), blob.arrayBuffer()])
  pdfjs.GlobalWorkerOptions.workerSrc = '/assets/document/pdf.worker.min.mjs'
  return pdfjs.getDocument({
    data,
    cMapUrl: '/assets/document/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/assets/document/standard_fonts/',
    wasmUrl: '/assets/document/wasm/',
    isEvalSupported: false,
  }).promise
}

// Limit image memory and serialize OCR, so several simultaneous searches cannot
// spawn several large WASM engines on a phone.
let ocrQueue: Promise<unknown> = Promise.resolve()
let engine: Awaited<ReturnType<(typeof import('tesseract.js'))['createWorker']>> | undefined
let idle: ReturnType<typeof setTimeout> | undefined
export function recognizeImage(image: Blob | HTMLCanvasElement): Promise<string> {
  const work = ocrQueue.then(async () => {
    clearTimeout(idle)
    const { createWorker } = await import('tesseract.js')
    const worker = (engine ??= await createWorker(['jpn', 'eng'], 1, {
      workerPath: '/assets/document/ocr/worker.min.js',
      corePath: '/assets/document/ocr/',
      langPath: '/assets/document/ocr/',
      workerBlobURL: false,
    }))
    try {
      let input = image
      if (image instanceof Blob) {
        const bitmap = await createImageBitmap(image)
        try {
          const ratio = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height))
          const canvas = document.createElement('canvas')
          canvas.width = Math.max(1, Math.round(bitmap.width * ratio))
          canvas.height = Math.max(1, Math.round(bitmap.height * ratio))
          canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
          input = canvas
        } finally {
          bitmap.close()
        }
      }
      return compactJapanese((await worker.recognize(input)).data.text)
    } catch (error) {
      engine = undefined
      await worker.terminate()
      throw error
    } finally {
      if (engine === worker)
        idle = setTimeout(() => {
          engine = undefined
          void worker.terminate()
        }, 30000)
    }
  })
  ocrQueue = work.catch(() => {})
  return work
}

export async function pageText(page: PDFPageProxy) {
  const content = await page.getTextContent()
  const text = content.items
    .map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : ''))
    .join('')
  if (text.trim()) return compactJapanese(text)
  const base = page.getViewport({ scale: 1 })
  const viewport = page.getViewport({ scale: Math.min(2, 2400 / Math.max(base.width, base.height)) })
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(viewport.width)
  canvas.height = Math.ceil(viewport.height)
  await page.render({ canvas, viewport }).promise
  try {
    return await recognizeImage(canvas)
  } finally {
    canvas.width = canvas.height = 0
  }
}

export async function pdfTexts(pdf: PDFDocumentProxy, onPage?: (page: number, text: string) => void) {
  const texts: string[] = []
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n)
    const text = await pageText(page)
    texts.push(text)
    onPage?.(n, text)
    page.cleanup()
  }
  return texts
}

type PDFIndex = {
  pages: string[]
  promise: Promise<string[]>
  listeners: Set<(pages: string[]) => void>
}
const indices = new WeakMap<Blob, PDFIndex>()
// A search result and its viewer share extraction for the exact same verified blob.
export function pdfIndex(blob: Blob) {
  const existing = indices.get(blob)
  if (existing) return existing
  const pages: string[] = []
  const listeners = new Set<(pages: string[]) => void>()
  const promise = openPDF(blob).then(async (pdf) => {
    try {
      return await pdfTexts(pdf, (n, text) => {
        pages[n - 1] = text
        listeners.forEach((listener) => listener([...pages]))
      })
    } finally {
      await pdf.destroy()
    }
  })
  const index = { pages, promise, listeners }
  indices.set(blob, index)
  void promise.catch(() => {
    if (indices.get(blob) === index) indices.delete(blob)
  })
  return index
}

export async function extractDocumentText(blob: Blob, file: { name: string; mime?: string }) {
  if (isPDFFormat(file)) return (await pdfIndex(blob).promise).join('\n\n')
  if (isOCRFormat(file)) return recognizeImage(blob)
  return isTextFormat(file) || file.mime === 'text/plain' ? blob.text() : ''
}
