// Prints a sentence in each bundled OCR language with a Windows font, then reads it back. Usage: node test/langs.mjs <test bundle> <out>
import { chromium } from 'playwright-core'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
const [dist, out] = process.argv.slice(2)
const srv = http.createServer((q, r) => { const u = decodeURIComponent(q.url.split('?')[0]), f = path.join(dist, u === '/' ? 'index.html' : u); if (!fs.existsSync(f)) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.css': 'text/css' }[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(r) }).listen(0)
const br = await chromium.launch({ channel: 'msedge' }), pg = await br.newPage()
await pg.goto(`http://127.0.0.1:${srv.address().port}/`); await pg.waitForFunction(() => window.quireTest)
const res = await pg.evaluate(async () => {
  const { engine, convert, store } = window.quireTest, T = { eng: 'The library opens at nine in the morning', hin: 'पुस्तकालय सुबह नौ बजे खुलता है', mar: 'वाचनालय सकाळी नऊ वाजता उघडते', ben: 'গ্রন্থাগার সকাল নয়টায় খোলে', tam: 'நூலகம் காலை ஒன்பது மணிக்கு திறக்கும்', tel: 'గ్రంథాలయం ఉదయం తొమ్మిది గంటలకు తెరుస్తారు', guj: 'પુસ્તકાલય સવારે નવ વાગ્યે ખુલે છે', kan: 'ಗ್ರಂಥಾಲಯ ಬೆಳಿಗ್ಗೆ ಒಂಬತ್ತು ಗಂಟೆಗೆ ತೆರೆಯುತ್ತದೆ', pan: 'ਲਾਇਬ੍ਰੇਰੀ ਸਵੇਰੇ ਨੌਂ ਵਜੇ ਖੁੱਲ੍ਹਦੀ ਹੈ', urd: 'کتب خانہ صبح نو بجے کھلتا ہے' }, r = []
  for (const [l, t] of Object.entries(T)) {
    const c = new OffscreenCanvas(1700, 300), x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 1700, 300); x.fillStyle = '#000'; x.font = '64px "Nirmala UI","Segoe UI"'; if (l === 'urd') { x.direction = 'rtl'; x.fillText(t, 1600, 160) } else x.fillText(t, 70, 160)
    const png = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer()), d = await store.load('s.pdf', await engine.imagesToPdf([{ bytes: png, orient: 1, dpi: 300 }], { paper: null, margin: 0, orientation: 'auto' }))
    try { const o = await store.load('o.pdf', (await convert.ocr(d, [l], false, () => {})).bytes), g = (await engine.plainText(o.id, 0)).replace(/\s+/g, ' ').trim(), a = new Set(t.normalize().split(' ')), hit = g.normalize().split(' ').filter(w => a.has(w)).length; r.push([l, hit + '/' + a.size, g]) } catch (e) { r.push([l, 'ERR', e.message]) }
  }
  return r
})
fs.writeFileSync(path.join(out, 'langs.txt'), res.map(r => r.join(' | ')).join('\n')); await br.close(); srv.close()
