// Copies the OCR engine and language data into the build so it works offline.
import { cpSync, mkdirSync } from 'node:fs'
mkdirSync('public/ocr/core', { recursive: true }); mkdirSync('public/ocr/lang', { recursive: true })
cpSync('node_modules/tesseract.js/dist/worker.min.js', 'public/ocr/worker.min.js')
for (const v of ['', '-simd', '-relaxedsimd']) cpSync(`node_modules/tesseract.js-core/tesseract-core${v}-lstm.wasm.js`, `public/ocr/core/tesseract-core${v}-lstm.wasm.js`)
// Still gzipped inside (the reader detects that), but Android's packager renames anything ending in .gz
for (const l of ['eng', 'hin', 'mar', 'ben', 'tam', 'tel', 'guj', 'kan', 'pan', 'urd']) cpSync(`node_modules/@tesseract.js-data/${l}/4.0.0_best_int/${l}.traineddata.gz`, `public/ocr/lang/${l}.traineddata`)
