// Runs every engine operation inside a real browser and writes the results for check.py to judge.
import { chromium } from 'playwright-core'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
const [dist, fix, out] = process.argv.slice(2)
fs.mkdirSync(out, { recursive: true })
const T = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.css': 'text/css' }
const srv = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0])
  const f = u.startsWith('/fix/') ? path.join(fix, u.slice(5)) : path.join(dist, u === '/' ? 'index.html' : u)
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end() }
  r.writeHead(200, { 'content-type': T[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(r)
}).listen(0)
const br = await chromium.launch({ channel: 'msedge' })
// Two independent pages, each with its own engine, so the slow half doesn't hold up the rest
const runPart = async slow => {
const pg = await br.newPage()
pg.on('console', m => m.type() === 'error' && console.log('console:', m.text()))
await pg.goto(`http://127.0.0.1:${srv.address().port}/`)
await pg.waitForFunction(() => window.quireTest)
await pg.exposeFunction('emit', (n, b64) => fs.writeFileSync(path.join(out, n), Buffer.from(b64, 'base64')))
return pg.evaluate(async slow => {
  const SLOW = /^(ocr|a\.|gray|p\.|o\.|lossless|balanced|small|target)/
  const { engine, convert, store, sign } = window.quireTest, log = []
  const file = async n => new Uint8Array(await (await fetch('/fix/' + n)).arrayBuffer())
  const D = async (n, pw) => store.load(n, await file(n), pw)
  const put = async (n, b) => { const f = new FileReader(); await new Promise(r => { f.onload = r; f.readAsDataURL(new Blob([b])) }); await window.emit(n, f.result.split(',')[1]) }
  const t = async (n, fn) => { if (SLOW.test(n) !== slow) return; const s = performance.now(); try { const r = await fn(); if (r?.bytes) { await put(n, r.bytes); log.push([n, Math.round(performance.now() - s), r.note ?? '']) } else if (r instanceof Uint8Array) { await put(n, r); log.push([n, Math.round(performance.now() - s)]) } else log.push([n, Math.round(performance.now() - s), JSON.stringify(r)]) } catch (e) { log.push([n, 'ERR', e.message]) } }
  const doc = await D('doc.pdf'), scan = await D('scan.pdf'), form = await D('form.pdf'), tab = await D('table.pdf')
  const all = (d, x = {}) => d.pages.map((_, page) => ({ id: d.id, page, ...x }))
  await t('merge.pdf', () => engine.assemble([...all(tab), ...all(doc), ...all(form)], { bookmarks: [{ title: 'T', id: tab.id }, { title: 'D', id: doc.id }, { title: 'F', id: form.id }] }))
  await t('order.pdf', () => engine.assemble([{ id: doc.id, page: 5 }, { id: doc.id, page: 0, rotate: 90 }, { blank: true, w: 300, h: 300 }, { id: doc.id, page: 3, rotate: 90 }, { id: doc.id, page: 0 }]))
  await t('graft.pdf', () => engine.assemble([...all(tab), { id: tab.id, page: 0 }, ...all(doc).slice(0, 1), ...all(doc).slice(4, 5)].concat(Array(3).fill({ id: tab.id, page: 0 }))))
  for (const level of ['lossless', 'balanced', 'small']) await t(level + '.pdf', () => engine.compress(doc.id, { level }))
  await t('target.pdf', () => engine.compress(doc.id, { level: 'target', targetBytes: 150000 }))
  const png = await file('alpha.png')
  await t('edit.pdf', () => engine.edit(doc.id, [0, 3, 4].flatMap(page => [
    { page, type: 'text', x: 100, y: 50, size: 14, text: 'Added “text” é', font: 'Helvetica', bold: true, color: [1, 0, 0] }, { page, type: 'text', x: 100, y: 30, size: 14, text: 'नमस्ते ₹500', font: 'Helvetica', color: [0, 0, 1] },
    { page, type: 'image', x: 300, y: 20, w: 60, h: 60, image: png, angle: 0 }, { page, type: 'rect', x: 400, y: 20, w: 50, h: 50, stroke: [0, .6, 0], width: 2 }, { page, type: 'path', points: [[20, 20], [40, 60], [60, 20], [80, 60]], color: [0, 0, 0], width: 3, smooth: true }]),
    [{ page: 0, rect: [72, 72, 330, 94], textOnly: true }]))
  const z = (await Promise.all([['[\\w.+-]+@[\\w-]+(\\.[\\w-]+)+', true], ['98765 43210', false], ['ABCDE1234F', false]].map(a => engine.find(doc.id, ...a)))).flat()
  log.push(['found', z.length])
  await t('redact.pdf', () => engine.redact(doc.id, [...z, { page: 0, rect: [72, 420, 222, 620] }], [0, 0, 0]))
  await t('protect.pdf', () => engine.protect(doc.id, { user: 'p,w 1', print: true, copy: false, edit: false }))
  const L = await D('locked.pdf'); log.push(['locked flag', L.locked]); const L2 = await store.load('locked.pdf', L.bytes, 'open me', L.id); log.push(['opens', !L2.locked, L2.pages.length])
  await t('unlock.pdf', () => engine.unlock(L.id)); await t('lockedmerge.pdf', () => engine.assemble([...all(tab), ...all(L2)]))
  const B = await D('broken.pdf'); await t('repair.pdf', () => engine.repair(B.id))
  await t('meta.pdf', () => engine.setMeta(doc.id, { Title: 'नया', Author: 'Me', Subject: '', Keywords: '' })); await t('clean.pdf', () => engine.sanitize(doc.id)); await t('flatten.pdf', () => engine.flatten(form.id))
  await t('crop.pdf', () => engine.crop(doc.id, [0, 3, 4], { left: .1, top: .2, right: .1, bottom: .3 }))
  const A4 = [595.28, 841.89], nu = { paper: A4, landscape: 'auto', gap: 10, border: true, booklet: false }
  await t('nup.pdf', () => engine.nup(doc.id, { ...nu, per: 2 })); await t('nup4.pdf', () => engine.nup(doc.id, { ...nu, per: 4 })); await t('booklet.pdf', () => engine.nup(doc.id, { ...nu, per: 2, booklet: true })); await t('resize.pdf', () => engine.resize(doc.id, { paper: [419.53, 595.28], margin: 0 }))
  await t('gray.pdf', () => engine.grayscale(doc.id))
  await t('p.jpg', () => engine.pageImage(doc.id, 0, { dpi: 600, format: 'jpg', quality: 100, maxBytes: 2 * 1048576 })); await t('p.png', () => engine.pageImage(doc.id, 0, { dpi: 150, format: 'png', quality: 100 }))
  const im = await engine.extractImages(doc.id); log.push(['images', im.map(i => i.name + ':' + i.bytes.length).join()]); await put('pulled.jpg', im[0].bytes)
  await t('images.pdf', async () => engine.imagesToPdf(await Promise.all(['photo.jpg', 'rotated.jpg', 'alpha.png', 'pic.webp'].map(async n => convert.readImage(n, await file(n)))), { paper: null, margin: 0, orientation: 'auto' }))
  await t('fields', async () => (await engine.fields(form.id)).map(f => [f.name, f.kind, f.value, f.on, f.options]))
  const ans = [{ page: 0, index: 0, value: 'Hello Quire' }, { page: 0, index: 1, on: true }, { page: 0, index: 2, value: 'Green' }]
  await t('fill.pdf', () => engine.fill(form.id, ans, false)); await t('fillflat.pdf', () => engine.fill(form.id, ans, true))
  const no = () => {}
  await t('ocr.pdf', () => convert.ocr(scan, ['eng'], true, no)); await t('o.docx', () => convert.toWord(doc, no)); await t('o.xlsx', () => convert.toExcel(tab, false, no)); await t('o.pptx', () => convert.toSlides(doc, true, no)); await t('o.md', () => convert.toText(doc, 'md', no))
  await t('cards.pdf', async () => { const b = await file('photo.jpg'); return engine.cards([{ bytes: b }, { bytes: b }, { bytes: b }]) })
  // 1.1: bookmarks, notes, forms, signatures, PDF/A
  await t('toc.pdf', () => engine.setOutline(doc.id, [{ title: 'One', page: 0, level: 0 }, { title: 'अध्याय', page: 1, level: 1 }, { title: 'Deep', page: 2, level: 2 }, { title: 'Two', page: 5, level: 0 }]))
  await t('headings', () => engine.headings(doc.id))
  const notes = [0, 3, 4].flatMap(page => [{ key: 'a', page, kind: 'highlight', rects: [[72, 120, 300, 134]], text: '', comment: 'why?', color: [1, .89, .36] }, { key: 'b', page, kind: 'underline', rects: [[72, 134, 300, 148]], text: '', comment: '', color: [.2, .5, .9] }, { key: 'c', page, kind: 'note', rects: [[400, 60, 420, 80]], text: '', comment: 'नोट', color: [1, .8, .2] }])
  await t('notes.pdf', () => engine.annotate(doc.id, notes))
  await t('notes2.pdf', async () => { const b = await engine.annotate(doc.id, notes), n = await store.load('n.pdf', b), l = await engine.liftNotes(n.id); log.push(['lifted', l.length, l.map(x => x.kind + x.page + x.text.slice(0, 20)).join(',')]); return engine.annotate(n.id, l.filter(x => x.kind !== 'underline').map(x => ({ ...x, comment: x.comment + '!' }))) })
  const F1 = (page, kind, y, x = {}) => ({ page, kind, x: 100, y, w: kind === 'check' ? 16 : 200, h: kind === 'multiline' ? 60 : 20, name: kind, required: false, options: ['Red', 'Green'], ...x })
  await t('built.pdf', () => engine.createForm(doc.id, [0, 3].flatMap(p => [F1(p, 'text', 640, { required: true }), F1(p, 'multiline', 670), F1(p, 'check', 740), F1(p, 'choice', 770)])))
  await t('builtfill.pdf', async () => { const n = await store.load('b.pdf', await engine.createForm(doc.id, [0, 3].flatMap(p => [F1(p, 'text', 640), F1(p, 'multiline', 670), F1(p, 'check', 740), F1(p, 'choice', 770)]))); return engine.fill(n.id, [0, 3].flatMap(page => [{ page, index: 0, value: 'Asha' }, { page, index: 1, value: 'two\nlines' }, { page, index: 2, on: true }, { page, index: 3, value: 'Green' }]), false) })
  await t('formmore.pdf', () => engine.createForm(form.id, [F1(0, 'text', 300, { name: 'f0' })]))
  const marks = o => [{ page: 0, type: 'rect', x: 300, y: 640, w: 200, h: 60, stroke: [0, .4, .3], width: 1 }, { page: 0, type: 'text', text: 'Signed by ' + o, x: 310, y: 670, size: 10, font: 'Helvetica', color: [0, 0, 0] }]
  const cert = await sign.makeCert('Asha आशा', 'pw 1')
  await put('me.p12', cert.bytes)
  await t('signed.pdf', async () => { const r = await sign.sign(doc, cert, 'pw 1', { page: 0, box: [300, 640, 500, 700], marks, reason: 'I approve' }); log.push(['owner', r.owner, r.selfMade]); return r.bytes })
  await t('signed2.pdf', async () => { const a = await sign.sign(doc, cert, 'pw 1', { page: 3, box: [300, 400, 500, 460], marks, reason: '' }), n = await store.load('s.pdf', a.bytes); return (await sign.sign(n, cert, 'pw 1', { page: 0, box: null, marks, reason: '' })).bytes })
  await t('signedbroken.pdf', async () => (await sign.sign(B, cert, 'pw 1', { page: 0, box: null, marks, reason: '' })).bytes)
  await t('wrong pw', async () => { try { sign.openCert(cert, 'no') } catch (e) { return e.message } })
  const get = async u => new Uint8Array(await (await fetch(u)).arrayBuffer()), icc = await get('/srgb.icc'), nil = await get('/ocr/pdf.ttf')
  for (const n of ['doc.pdf', 'form.pdf', 'table.pdf', 'scan.pdf', 'hard.pdf']) await t('a.' + n, async () => engine.pdfa((await D(n)).id, icc, nil))
  await t('a.ocr.pdf', async () => engine.pdfa((await store.load('x.pdf', (await convert.ocr(scan, ['eng'], true, no)).bytes)).id, icc, nil))
  await t('bad pages', async () => { try { store.parsePages('1-99', 6) } catch (e) { return e.message } })
  return log
}, slow)
}
const res = (await Promise.all([runPart(true), runPart(false)])).flat()
for (const r of res) console.log(r.join(' | '))
await br.close(); srv.close()
