// Bookmarks, reading notes, form building, signatures and archiving. Runs in the same worker as core.ts.
import * as mupdf from 'mupdf'
import type { PDFDocument, PDFObject, PDFPage, PDFAnnotation, Rect } from 'mupdf'
import { Painter, textLayer, type Word, files, fresh, get, linesOf, open, readOutline, replay, save, writeOutline, type Line, type Mark, type OutlineNode, type Progress, type RGB } from './core'

const { Matrix } = mupdf
type Bytes = Uint8Array

// ---------- bookmarks ----------

export type Bookmark = { title: string; page: number; level: number }
export function outline(id: string): Bookmark[] {
  const pdf = fresh(id), out: Bookmark[] = []
  const walk = (l: OutlineNode[], level: number) => l.forEach(n => { out.push({ title: n.title, page: Math.max(0, n.page), level }); walk(n.kids, level + 1) })
  walk(readOutline(pdf), 0)
  pdf.destroy()
  return out
}
export function setOutline(id: string, list: Bookmark[]) {
  const pdf = fresh(id), top: OutlineNode[] = [], stack: { level: number; kids: OutlineNode[] }[] = [{ level: -1, kids: top }]
  for (const b of list) {
    const n: OutlineNode = { title: b.title.trim() || `Page ${b.page + 1}`, page: b.page, kids: [] }
    while (stack[stack.length - 1].level >= b.level) stack.pop()
    stack[stack.length - 1].kids.push(n)
    stack.push({ level: b.level, kids: n.kids })
  }
  writeOutline(pdf, top)
  const out = save(pdf)
  pdf.destroy()
  return out
}

/** Guesses the headings: short lines set larger than the body text, or bold on their own. */
export function headings(id: string, progress?: Progress): Bookmark[] {
  const doc = get(id).doc, n = doc.countPages()
  const pages: Line[][] = [], chars = new Map<number, number>(), repeats = new Map<string, number>()
  for (let i = 0; i < n; i++) {
    const p = doc.loadPage(i), l = linesOf(p).filter(x => x.horizontal)
    p.destroy()
    pages.push(l)
    for (const x of l) chars.set(Math.round(x.size * 2) / 2, (chars.get(Math.round(x.size * 2) / 2) ?? 0) + x.text.length)
    new Set(l.map(x => x.text.trim().replace(/\d+/g, '#'))).forEach(t => repeats.set(t, (repeats.get(t) ?? 0) + 1))
    progress?.(i + 1, n)
  }
  const body = [...chars].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 11
  const found: { title: string; page: number; size: number; y: number; block: number }[] = []
  pages.forEach((l, page) => l.forEach((x, i) => {
    const t = x.text.trim().replace(/\s+/g, ' ')
    if (t.length < 2 || t.length > 120 || !/\p{L}/u.test(t)) return
    const running = (repeats.get(x.text.trim().replace(/\d+/g, '#')) ?? 0) > Math.max(2, n * 0.3) && !/^(chapter|unit|part|section|lecture|module|अध्याय)\b/i.test(t)
    if (running) return
    const big = x.size > body * 1.15
    const alone = x.bold && x.size >= body * 0.98 && t.length < 80 && !/[.,;:]$/.test(t) && !(l[i - 1]?.block === x.block && !l[i - 1].bold)
    if (!big && !alone) return
    const last = found[found.length - 1]
    // A heading that wraps is still one heading
    if (last && last.page === page && Math.abs(last.size - x.size) < 0.6 && x.y0 - last.y < x.size * 0.9 && last.title.length < 90) { last.title += ' ' + t; last.y = x.y1; return }
    found.push({ title: t, page, size: Math.round(x.size * 2) / 2, y: x.y1, block: x.block })
  }))
  const sizes = [...new Set(found.map(f => f.size))].sort((a, b) => b - a)
  // Sizes within a point of each other are the same level
  const level = new Map<number, number>()
  let lv = -1, prev = Infinity
  for (const s of sizes) { if (prev - s > 1) lv++; level.set(s, Math.min(3, lv)); prev = s }
  return found.slice(0, 2000).map(f => ({ title: f.title, page: f.page, level: level.get(f.size)! }))
}

// ---------- notes made while reading ----------

export type Note = { key: string; page: number; kind: 'highlight' | 'underline' | 'note'; rects: Rect[]; text: string; comment: string; color: RGB; src?: [page: number, index: number] }
const KIND: Record<string, Note['kind']> = { Highlight: 'highlight', Underline: 'underline', Text: 'note' }

const quadsOf = (a: PDFAnnotation): Rect[] => a.getQuadPoints().map(q => [Math.min(q[0], q[4]), Math.min(q[1], q[3]), Math.max(q[2], q[6]), Math.max(q[5], q[7])])
const under = (lines: Line[], rects: Rect[]) => rects.map(r => {
  const l = lines.filter(x => x.horizontal && (x.y0 + x.y1) / 2 > r[1] && (x.y0 + x.y1) / 2 < r[3])
  return l.map(x => [...x.text].filter((_, i) => { const c = (x.xs[i] + (x.xs[i + 1] ?? x.x1)) / 2; return c > r[0] && c < r[2] }).join('')).join(' ')
}).join(' ').replace(/\s+/g, ' ').trim()

/** Takes highlights, underlines and sticky notes off the page on screen so they can be edited. The file itself is untouched. */
export function liftNotes(id: string): Note[] {
  const pdf = get(id).doc as PDFDocument, out: Note[] = []
  for (let i = 0; i < pdf.countPages(); i++) {
    const p = pdf.loadPage(i) as PDFPage, all = p.getAnnotations()
    if (!all.some(a => a.getType() in KIND)) continue
    const lines = linesOf(p)
    all.forEach((a, n) => {
      const kind = KIND[a.getType()]
      if (!kind) return
      const c = a.getColor(), rects = kind === 'note' ? [a.getBounds()] : quadsOf(a)
      const rgb: RGB = c.length === 3 ? c : c.length === 1 ? [c[0], c[0], c[0]] : [1, 0.89, 0.36]
      out.push({ key: `f${i}.${n}`, page: i, kind, rects, text: kind === 'note' ? '' : under(lines, rects), comment: a.getContents() ?? '', color: rgb, src: [i, n] })
    })
    all.forEach(a => { if (KIND[a.getType()]) p.deleteAnnotation(a) })
    p.update()
  }
  return out
}
/** Puts the on-screen copy back as the file has it. */
export function dropLift(id: string) {
  const f = files.get(id)
  if (f) open(id, f.bytes, f.magic === 'application/pdf' ? 'x.pdf' : f.magic, f.password)
}
export function annotate(id: string, notes: Note[]) {
  const pdf = fresh(id), kept = new Map(notes.filter(n => n.src).map(n => [n.src!.join(), n]))
  for (let i = 0; i < pdf.countPages(); i++) {
    const p = pdf.loadPage(i) as PDFPage
    p.getAnnotations().map((a, n) => [a, n] as const).filter(([a]) => a.getType() in KIND).forEach(([a, n]) => {
      const k = kept.get(i + ',' + n)
      if (!k) return p.deleteAnnotation(a)
      if (k.comment !== (a.getContents() ?? '')) { a.setContents(k.comment); a.update() }
    })
    for (const n of notes) {
      if (n.src || n.page !== i) continue
      const a = p.createAnnotation(n.kind === 'highlight' ? 'Highlight' : n.kind === 'underline' ? 'Underline' : 'Text')
      if (n.kind === 'note') { const [x, y] = n.rects[0]; a.setRect([x, y, x + 20, y + 20]); a.setIcon('Note') }
      else a.setQuadPoints(n.rects.map(([x0, y0, x1, y1]) => [x0, y0, x1, y0, x0, y1, x1, y1]))
      a.setColor(n.color)
      a.setContents(n.comment)
      a.update()
    }
    p.update()
  }
  const out = save(pdf)
  pdf.destroy()
  return out
}

// ---------- building forms ----------

export type NewField = { page: number; kind: 'text' | 'multiline' | 'check' | 'choice'; x: number; y: number; w: number; h: number; name: string; required: boolean; options: string[] }

function acroForm(pdf: PDFDocument) {
  const root = pdf.getTrailer().get('Root')
  if (!root.get('AcroForm').isDictionary()) root.put('AcroForm', pdf.addObject({ Fields: [] }))
  const form = root.get('AcroForm')
  if (!form.get('Fields').isArray()) form.put('Fields', pdf.newArray())
  return form
}
function pushAnnot(page: PDFObject, pdf: PDFDocument, annot: PDFObject) {
  if (!page.get('Annots').isArray()) page.put('Annots', pdf.newArray())
  page.get('Annots').push(annot)
}
/** Field names in use, so a new one never merges with an old one by accident. */
function namesIn(pdf: PDFDocument) {
  const names = new Set<string>()
  const f = pdf.getTrailer().get('Root', 'AcroForm', 'Fields')
  if (f.isArray()) f.forEach(x => { const t = x.get('T'); if (t.isString()) names.add(t.asString()) })
  return names
}
const unique = (name: string, used: Set<string>) => { let n = name, i = 2; while (used.has(n)) n = `${name} ${i++}`; used.add(n); return n }

export function createForm(id: string, list: NewField[]) {
  const pdf = fresh(id), form = acroForm(pdf), used = namesIn(pdf)
  if (!form.get('DR').isDictionary()) form.put('DR', pdf.newDictionary())
  const dr = form.get('DR')
  if (!dr.get('Font').isDictionary()) dr.put('Font', pdf.newDictionary())
  if (dr.get('Font', 'Helv').isNull()) dr.get('Font').put('Helv', pdf.addSimpleFont(new mupdf.Font('Helvetica'), 'Latin'))
  if (!form.get('DA').isString()) form.put('DA', pdf.newString('/Helv 0 Tf 0 g'))
  const touched = new Set<number>()
  for (const f of list) {
    const pg = pdf.loadPage(f.page) as PDFPage, obj = pdf.findPage(f.page), inv = Matrix.invert(pg.getTransform())
    const rot = obj.getInheritable('Rotate'), turn = rot.isNumber() ? ((rot.asNumber() % 360) + 360) % 360 : 0
    const box: Rect = [f.x, f.y, f.x + f.w, f.y + f.h]
    // Dots would nest the field under a parent
    const name = unique(f.name.trim().replace(/\./g, ' ') || 'Field', used)
    const w: Record<string, unknown> = {
      Type: 'Annot', Subtype: 'Widget', F: 4, P: obj, Rect: [...mupdf.Rect.transform(box, inv)], T: pdf.newString(name), TU: pdf.newString(name),
      BS: { W: 1, S: 'S' }, MK: { BC: [0.45, 0.52, 0.49], ...(turn ? { R: turn } : {}) },
    }
    let ff = f.required ? 2 : 0
    if (f.kind === 'check') {
      const { x, y, w: W, h: H } = f
      const frame = `q 1 1 1 rg 0.45 0.52 0.49 RG 1 w ${x + 0.5} ${y + 0.5} ${W - 1} ${H - 1} re B Q\n`
      const tick = `q 0.06 0.15 0.12 RG ${Math.max(1, Math.min(W, H) * 0.12)} w 1 J 1 j ${x + W * 0.22} ${y + H * 0.54} m ${x + W * 0.43} ${y + H * 0.75} l ${x + W * 0.79} ${y + H * 0.27} l S Q\n`
      const look = (s: string) => pdf.addStream(s, { Type: 'XObject', Subtype: 'Form', BBox: [...box], Matrix: [...inv], Resources: {} })
      Object.assign(w, { FT: 'Btn', V: 'Off', AS: 'Off', AP: { N: { Yes: look(frame + tick), Off: look(frame) } } })
    } else {
      Object.assign(w, { FT: f.kind === 'choice' ? 'Ch' : 'Tx', DA: pdf.newString(`/Helv ${f.kind === 'multiline' ? 11 : 0} Tf 0 g`), V: pdf.newString('') })
      if (f.kind === 'multiline') ff |= 1 << 12
      if (f.kind === 'choice') { ff |= 1 << 17; w.Opt = f.options.map(o => pdf.newString(o)) }
    }
    w.Ff = ff
    const ref = pdf.addObject(w)
    pushAnnot(obj, pdf, ref)
    form.get('Fields').push(ref)
    touched.add(f.page)
  }
  form.delete('XFA') // an XFA copy would hide the new fields in Acrobat
  // Read back from a clean copy so every text field gets a drawn appearance
  const draft = save(pdf)
  pdf.destroy()
  const again = mupdf.Document.openDocument(draft, 'application/pdf') as PDFDocument
  if (again.needsPassword()) again.authenticatePassword(get(id).password)
  for (const i of touched) { const p = again.loadPage(i) as PDFPage; for (const w of p.getWidgets()) if (w.isText() || w.isChoice()) { w.getObject().delete('AP'); w.update() } p.update() }
  const out = save(again)
  again.destroy()
  return out
}

// ---------- digital signature ----------

const HOLE = [2111111111, 2122222222, 2133333333]
/** Adds an empty signature and reports which bytes it covers. The certificate never comes here; see sign.ts. */
export async function signHole(id: string, o: { page: number; box: Rect | null; marks: Mark[]; name: string; reason: string; room: number }) {
  const f = get(id)
  if (f.password) throw new Error('Take the password off first with “Remove password”. A signature has to cover the file as people will open it.')
  let pdf = fresh(id)
  // Appending keeps earlier signatures valid. A damaged file has to be rebuilt first.
  if (!pdf.canBeSavedIncrementally()) { const clean = save(pdf); pdf.destroy(); pdf = mupdf.Document.openDocument(clean, 'application/pdf') as PDFDocument }
  const perms = pdf.getTrailer().get('Root', 'Perms', 'DocMDP')
  if (perms.isDictionary()) throw new Error('This PDF is already certified and its author doesn\'t allow changes, so another signature would break it.')
  const page = pdf.findPage(o.page), pg = pdf.loadPage(o.page) as PDFPage, inv = Matrix.invert(pg.getTransform()), form = acroForm(pdf)
  const d = new Date(), z = (n: number) => String(n).padStart(2, '0')
  const when = `D:${d.getUTCFullYear()}${z(d.getUTCMonth() + 1)}${z(d.getUTCDate())}${z(d.getUTCHours())}${z(d.getUTCMinutes())}${z(d.getUTCSeconds())}Z`
  const sig = pdf.addObject({
    Type: 'Sig', Filter: 'Adobe.PPKLite', SubFilter: 'adbe.pkcs7.detached', ByteRange: [0, ...HOLE], Contents: pdf.newByteString(new Uint8Array(o.room)),
    M: pdf.newString(when), Name: pdf.newString(o.name), ...(o.reason.trim() ? { Reason: pdf.newString(o.reason.trim()) } : {}),
  })
  const w: Record<string, unknown> = { Type: 'Annot', Subtype: 'Widget', FT: 'Sig', F: 132, P: page, T: pdf.newString(unique('Signature', namesIn(pdf))), V: sig, Rect: [0, 0, 0, 0] }
  if (o.box) {
    const res = pdf.newDictionary()
    for (const k of ['Font', 'XObject', 'ExtGState']) res.put(k, pdf.newDictionary())
    const { over } = await new Painter(pdf).draw(res, Matrix.identity, o.marks)
    w.Rect = [...mupdf.Rect.transform(o.box, inv)]
    w.AP = { N: pdf.addStream(over, { Type: 'XObject', Subtype: 'Form', BBox: [...o.box], Matrix: [...inv], Resources: res }) }
  }
  const ref = pdf.addObject(w)
  pushAnnot(page, pdf, ref)
  form.get('Fields').push(ref)
  form.put('SigFlags', 3)
  const bytes = pdf.saveToBuffer('incremental').asUint8Array().slice()
  pdf.destroy()

  // Find the two placeholders, both near the end of the file
  const find = (s: string, from: number) => { const t = [...s].map(c => c.charCodeAt(0)); outer: for (let i = from; i <= bytes.length - t.length; i++) { for (let k = 0; k < t.length; k++) if (bytes[i + k] !== t[k]) continue outer; return i } return -1 }
  const tail = Math.max(0, bytes.length - o.room * 2 - 400000)
  let at = find(String(HOLE[0]), tail)
  if (at < 0) at = find(String(HOLE[0]), 0)
  const a = find('<' + '0'.repeat(64), Math.max(0, at - 4096)), b = a + o.room * 2 + 2
  if (at < 0 || a < 0 || bytes[b - 1] !== 0x3e) throw new Error('The signature couldn\'t be placed in this file. Run “Repair” on it, then try again.')
  const end = find(']', at)
  let s = at
  while (bytes[s] !== 0x5b) s--
  const range = [0, a, b, bytes.length - b], text = `[${range.join(' ')}`.padEnd(end - s, ' ')
  for (let i = 0; i < text.length; i++) bytes[s + i] = text.charCodeAt(i)
  const covered = new Uint8Array(bytes.length - (b - a))
  covered.set(bytes.subarray(0, a)); covered.set(bytes.subarray(b), a)
  return { bytes, at: a + 1, digest: new Uint8Array(await crypto.subtle.digest('SHA-256', covered)) }
}

// ---------- PDF/A ----------

const xml = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
/** PDF/A-2b: every font inside the file, one described colour space, nothing that runs or points outside. */
export function pdfa(id: string, icc: Bytes, glyphless: Bytes, progress?: Progress) {
  const src = get(id).doc as PDFDocument, original = fresh(id)
  const meta = Object.fromEntries(['Title', 'Author', 'Subject', 'Keywords'].map(k => [k, src.getMetaData('info:' + k) ?? '']))
  const hidden: Word[][] = []
  const pdf = mupdf.Document.openDocument(replay(id, 'rgb', progress, hidden), 'application/pdf') as PDFDocument
  pdf.subsetFonts()
  textLayer(pdf, hidden.map((words, page) => ({ page, words })).filter(Boolean), glyphless)
  // MuPDF leaves nested drawings to borrow the page's resources; the standard wants them named
  for (let i = 0; i < pdf.countPages(); i++) {
    const res = pdf.findPage(i).get('Resources'), x = res.get('XObject')
    if (x.isDictionary()) x.forEach(o => { if (o.get('Subtype').toString() === '/Form' && o.get('Resources').isNull()) o.put('Resources', res) })
  }
  // Another detail the standard insists on
  for (let i = 1; i < pdf.countObjects(); i++) {
    const o = pdf.newIndirect(i)
    if (!o.isDictionary()) continue
    if (o.get('Subtype').toString() === '/CIDFontType2' && o.get('CIDToGIDMap').isNull()) o.put('CIDToGIDMap', 'Identity')
  }

  // Redrawing leaves links and bookmarks behind, so bring them over
  const n = pdf.countPages()
  for (let i = 0; i < n; i++) {
    const from = original.loadPage(i) as PDFPage, o = from.getBounds(), to = pdf.findPage(i), inv = Matrix.invert((pdf.loadPage(i) as PDFPage).getTransform())
    for (const l of from.getLinks()) {
      const r = l.getBounds(), link: Record<string, unknown> = { Type: 'Annot', Subtype: 'Link', F: 4, Border: [0, 0, 0], Rect: [...mupdf.Rect.transform([r[0] - o[0], r[1] - o[1], r[2] - o[0], r[3] - o[1]], inv)] }
      if (l.isExternal()) { const u = l.getURI(); if (!/^(https?|mailto|tel):/i.test(u)) continue; link.A = { S: 'URI', URI: pdf.newString(u) } }
      else { const t = original.resolveLink(l); if (t < 0 || t >= n) continue; link.Dest = [pdf.findPage(t), 'Fit'] }
      pushAnnot(to, pdf, pdf.addObject(link))
    }
  }
  writeOutline(pdf, readOutline(original))
  original.destroy()

  const tr = pdf.getTrailer(), root = tr.get('Root')
  const info = pdf.newDictionary()
  for (const [k, v] of Object.entries(meta)) if (v) info.put(k, pdf.newString(v))
  info.put('Producer', pdf.newString('Quire'))
  tr.put('Info', pdf.addObject(info))
  const alt = (tag: string, v: string) => (v ? `<dc:${tag}><rdf:Alt><rdf:li xml:lang="x-default">${xml(v)}</rdf:li></rdf:Alt></dc:${tag}>` : '')
  const xmp = `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/">
<pdfaid:part>2</pdfaid:part><pdfaid:conformance>B</pdfaid:conformance><pdf:Producer>Quire</pdf:Producer>${meta.Keywords ? `<pdf:Keywords>${xml(meta.Keywords)}</pdf:Keywords>` : ''}${alt('title', meta.Title)}${alt('description', meta.Subject)}${meta.Author ? `<dc:creator><rdf:Seq><rdf:li>${xml(meta.Author)}</rdf:li></rdf:Seq></dc:creator>` : ''}
</rdf:Description></rdf:RDF></x:xmpmeta>
<?xpacket end="w"?>`
  root.put('Metadata', pdf.addStream(new TextEncoder().encode(xmp), { Type: 'Metadata', Subtype: 'XML' }))
  const profile = pdf.addStream(icc, { N: 3 })
  root.put('OutputIntents', [{ Type: 'OutputIntent', S: 'GTS_PDFA1', OutputConditionIdentifier: pdf.newString('sRGB'), Info: pdf.newString('sRGB IEC61966-2.1'), DestOutputProfile: profile }])
  const rnd = crypto.getRandomValues(new Uint8Array(16))
  tr.put('ID', [pdf.newByteString(rnd), pdf.newByteString(rnd)])
  const out = save(pdf)
  pdf.destroy()
  return out
}
