// Copy pinned, locally installed parser/OCR assets, never load executable code
// or send document contents to a third-party service at runtime.
import { cpSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
const require = createRequire(import.meta.url)
const root = 'dist/assets/document'
const pdf = dirname(require.resolve('pdfjs-dist/package.json'))
const ocr = dirname(require.resolve('tesseract.js/package.json'))
const core = dirname(createRequire(join(ocr, 'package.json')).resolve('tesseract.js-core/package.json'))
mkdirSync(join(root, 'ocr'), { recursive: true })
for (const name of ['cmaps', 'standard_fonts', 'wasm', 'LICENSE'])
  cpSync(join(pdf, name), join(root, name), { recursive: true })
cpSync(join(pdf, 'build/pdf.worker.min.mjs'), join(root, 'pdf.worker.min.mjs'))
for (const name of ['worker.min.js', 'worker.min.js.LICENSE.txt'])
  cpSync(join(ocr, 'dist', name), join(root, 'ocr', name))
for (const name of ['tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'LICENSE'])
  cpSync(join(core, name), join(root, 'ocr', name))
for (const lang of ['jpn', 'eng']) {
  const folder = dirname(require.resolve('@tesseract.js-data/' + lang + '/package.json'))
  cpSync(
    join(folder, '4.0.0_best_int', lang + '.traineddata.gz'),
    join(root, 'ocr', lang + '.traineddata.gz'),
  )
}
