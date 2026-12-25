// Puts the pdf.js worker, character maps and standard fonts where the reader can load them.
import { cpSync, mkdirSync } from 'node:fs'
const from = 'node_modules/pdfjs-dist/', to = 'public/pdfjs/'
mkdirSync(to, { recursive: true })
cpSync(from + 'legacy/build/pdf.worker.min.mjs', to + 'worker.mjs')
for (const d of ['cmaps', 'standard_fonts']) cpSync(from + d, to + d, { recursive: true })
