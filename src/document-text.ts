import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import { isOCRFormat, isPDFFormat, isTextFormat } from './text-search'

// OCR engines sometimes insert spaces between Japanese glyphs.
function compactJapanese(text: string) {
  return text.replace(
    /([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])\s+(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])/gu,
    '$1',
  )
}

export async function openPDF(blob: Blob) {
  const pdfjs = await import('pdfjs-dist')
  pdfjs.GlobalWorkerOptions.workerSrc = '/assets/document/pdf.worker.min.mjs'
  return pdfjs.getDocument({
    data: await blob.arrayBuffer(),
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
export function recognizeImage(image: Blob | HTMLCanvasElement): Promise<string> {
  const work = ocrQueue.then(async () => {
    const { createWorker } = await import('tesseract.js')
    const worker = await createWorker(['jpn', 'eng'], 1, {
      workerPath: '/assets/document/ocr/worker.min.js',
      corePath: '/assets/document/ocr/',
      langPath: '/assets/document/ocr/',
      workerBlobURL: false,
    })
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
    } finally {
      await worker.terminate()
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

export async function extractDocumentText(blob: Blob, file: { name: string; mime?: string }) {
  if (isPDFFormat(file)) {
    const pdf = await openPDF(blob)
    try {
      return (await pdfTexts(pdf)).join('\n\n')
    } finally {
      await pdf.destroy()
    }
  }
  if (isOCRFormat(file)) return recognizeImage(blob)
  return isTextFormat(file) || file.mime === 'text/plain' ? blob.text() : ''
}
