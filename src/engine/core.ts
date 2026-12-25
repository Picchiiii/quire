// Quire's PDF engine. Runs in a worker. Everything here edits PDF structure
// directly, so text stays vector text and images keep their original bytes
// unless an operation is explicitly lossy (compress, image export).
import * as mupdf from 'mupdf'
import type { PDFDocument, PDFObject, PDFPage, Matrix as M, Rect } from 'mupdf'

const { Matrix } = mupdf
type Bytes = Uint8Array
type Entry = { bytes: Bytes; magic: string; password: string; doc: mupdf.Document }
export type Progress = (done: number, total: number) => void
export type RGB = [number, number, number]

export const files = new Map<string, Entry>()
const SAVE = 'garbage=compact,compress'
const SAVE_SMALL = 'garbage=deduplicate,compress,objstms=yes,compression-effort=90'

mupdf.setLog({ error() {}, warning() {} })

const copy = (b: mupdf.Buffer): Bytes => b.asUint8Array().slice()
export const save = (pdf: PDFDocument, opts = SAVE) => copy(pdf.saveToBuffer(opts))

// ---------- documents ----------

export function open(id: string, bytes: Bytes, name: string, password = '') {
  const magic = name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : name
  const doc = mupdf.Document.openDocument(bytes, magic)
  let locked = doc.needsPassword()
  if (locked && password && doc.authenticatePassword(password)) locked = false
  if (locked) {
    doc.destroy()
    return { locked: true, pages: [] as { w: number; h: number }[], repaired: false, encrypted: true }
  }
  if (!doc.isPDF()) doc.layout(595, 842, 11)
  files.get(id)?.doc.destroy()
  files.set(id, { bytes, magic, password, doc })
  const pages = []
  const n = doc.countPages()
  for (let i = 0; i < n; i++) {
    const p = doc.loadPage(i)
    const b = p.getBounds()
    pages.push({ w: b[2] - b[0], h: b[3] - b[1] })
    p.destroy()
  }
  const pdf = doc.asPDF()
  return { locked: false, pages, repaired: !!pdf?.wasRepaired(), encrypted: !!password }
}

export function close(id: string) {
  files.get(id)?.doc.destroy()
  files.delete(id)
}

export function get(id: string) {
  const f = files.get(id)
  if (!f) throw new Error('That file is no longer open. Add it again.')
  return f
}

/** A private copy that is safe to modify. */
export function fresh(id: string): PDFDocument {
  const f = get(id)
  const doc = mupdf.Document.openDocument(f.bytes, f.magic)
  if (doc.needsPassword()) doc.authenticatePassword(f.password)
  const pdf = doc.asPDF()
  if (!pdf) throw new Error('This tool needs a PDF. Convert the file to PDF first.')
  return pdf as PDFDocument
}

// ---------- rendering ----------

export function render(id: string, page: number, scale: number) {
  const p = get(id).doc.loadPage(page)
  const pix = p.toPixmap(Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, true, true)
  // MuPDF gives premultiplied RGBA. Paint white underneath so the result is opaque.
  const w = pix.getWidth(), h = pix.getHeight(), src = pix.getPixels(), stride = pix.getStride()
  const out = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) {
    let s = y * stride, d = y * w * 4
    for (let x = 0; x < w; x++, s += 4, d += 4) {
      const k = 255 - src[s + 3]
      out[d] = src[s] + k; out[d + 1] = src[s + 1] + k; out[d + 2] = src[s + 2] + k; out[d + 3] = 255
    }
  }
  pix.destroy(); p.destroy()
  return { w, h, data: out }
}

export function pageImage(
  id: string, page: number,
  o: { dpi: number; format: 'jpg' | 'png'; quality: number; maxBytes?: number; gray?: boolean },
): { bytes: Bytes; dpi: number; quality: number; w: number; h: number } {
  const p = get(id).doc.loadPage(page)
  const cs = o.gray ? mupdf.ColorSpace.DeviceGray : mupdf.ColorSpace.DeviceRGB
  let dpi = o.dpi
  try {
    for (;;) {
      const b = p.getBounds()
      const px = ((b[2] - b[0]) * dpi / 72) * ((b[3] - b[1]) * dpi / 72)
      if (px > 180e6) { dpi = Math.floor(dpi * Math.sqrt(170e6 / px)); continue }
      const pix = p.toPixmap(Matrix.scale(dpi / 72, dpi / 72), cs, false, true)
      pix.setResolution(dpi, dpi)
      const done = (bytes: Bytes, quality: number) => {
        const r = { bytes, dpi, quality, w: pix.getWidth(), h: pix.getHeight() }
        pix.destroy()
        return r
      }
      if (o.format === 'png') {
        const png = pix.asPNG().slice()
        if (!o.maxBytes || png.length <= o.maxBytes) return done(png, 100)
      } else {
        const enc = (q: number) => pix.asJPEG(q, false).slice()
        let best = enc(o.quality)
        if (!o.maxBytes || best.length <= o.maxBytes) return done(best, o.quality)
        // Highest quality that fits. A full-size encode is slow, so learn how size falls with
        // quality from a small render, jump to the predicted answer, then confirm at full size.
        const k = dpi / 72 / 3
        const mini = p.toPixmap(Matrix.scale(k, k), cs, false, true)
        const tiny = (q: number) => mini.asJPEG(q, false).length
        const ratio = o.maxBytes / best.length, top = tiny(o.quality)
        let lo = 60, hi = o.quality - 1
        while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (tiny(mid) / top <= ratio) lo = mid; else hi = mid - 1 }
        mini.destroy()
        let found = 0, tooBig = o.quality
        for (let q = lo; q >= 60 && q < tooBig && q > found; ) {
          const t = enc(q)
          if (t.length <= o.maxBytes) { found = q; best = t; if (t.length > o.maxBytes * 0.93) break; q++ }
          else { tooBig = q; if (found) break; q = Math.min(q - 1, Math.max(60, Math.floor(q - (100 - q + 4) * (t.length / o.maxBytes - 1) * 2))) }
        }
        if (found) return done(best, found)
      }
      pix.destroy()
      dpi = Math.floor(dpi * 0.85)
      if (dpi < 30) throw new Error('That size limit is too small for this page. Raise it and try again.')
    }
  } finally { p.destroy() }
}

// ---------- page assembly: merge, split, reorder, rotate, delete ----------

export type PageRef =
  | { id: string; page: number; rotate?: number }
  | { blank: true; w: number; h: number }

export type OutlineNode = { title: string; page: number; kids: OutlineNode[] }

export function readOutline(doc: PDFDocument, items = doc.loadOutline()): OutlineNode[] {
  return (items ?? []).map(i => ({
    title: i.title ?? '',
    page: i.uri && i.uri.startsWith('#') ? doc.resolveLink(i.uri) : (i.page ?? -1),
    kids: i.down ? readOutline(doc, i.down) : [],
  }))
}

export function writeOutline(pdf: PDFDocument, nodes: OutlineNode[]) {
  const root = pdf.getTrailer().get('Root')
  const n = pdf.countPages()
  const prune = (l: OutlineNode[]): OutlineNode[] =>
    l.map(x => ({ ...x, kids: prune(x.kids) })).filter(x => (x.page >= 0 && x.page < n) || x.kids.length)
  nodes = prune(nodes)
  if (!nodes.length) { root.delete('Outlines'); return }
  const build = (list: OutlineNode[], parent: PDFObject) => {
    const objs = list.map(() => pdf.addObject({}))
    list.forEach((x, i) => {
      const o = objs[i]
      o.put('Title', pdf.newString(x.title))
      o.put('Parent', parent)
      if (x.page >= 0 && x.page < n) o.put('Dest', [pdf.findPage(x.page), 'Fit'])
      if (i) o.put('Prev', objs[i - 1])
      if (i < objs.length - 1) o.put('Next', objs[i + 1])
      if (x.kids.length) { build(x.kids, o); o.put('Count', -x.kids.length) }
    })
    parent.put('First', objs[0]); parent.put('Last', objs[objs.length - 1])
  }
  const out = pdf.addObject({ Type: 'Outlines' })
  build(nodes, out)
  out.put('Count', nodes.length)
  root.put('Outlines', out)
}

export function assemble(items: PageRef[], o: { bookmarks?: { title: string; id: string }[] } = {}, progress?: Progress): Bytes {
  if (!items.length) throw new Error('No pages are left. Keep at least one page.')
  const count: Record<string, number> = {}
  for (const i of items) if ('id' in i) count[i.id] = (count[i.id] ?? 0) + 1
  const baseId = Object.keys(count).sort((a, b) => count[b] - count[a])[0]
  const pdf = baseId ? fresh(baseId) : new mupdf.PDFDocument()
  const firstOf = items.find(i => 'id' in i) as { id: string } | undefined
  const outlines = new Map<string, OutlineNode[]>()
  if (baseId) outlines.set(baseId, readOutline(pdf))

  const sources = new Map<string, PDFDocument>()
  const source = (id: string) => {
    let s = sources.get(id)
    if (!s) {
      s = fresh(id)
      s.bake(false, true) // form fields can't share one form tree across files, so keep their look
      sources.set(id, s)
      if (!outlines.has(id)) outlines.set(id, readOutline(s))
    }
    return s
  }
  const graft = new Map<string, mupdf.PDFGraftMap>()
  const used = new Set<number>()
  const order: number[] = []
  const inner: { at: number; rect: Rect; id: string; target: number }[] = []
  const placed = new Map<string, number>() // "id:page" -> final index

  items.forEach((it, at) => {
    if ('blank' in it) {
      pdf.insertPage(-1, pdf.addPage([0, 0, it.w, it.h], 0, {}, ''))
      order.push(pdf.countPages() - 1)
    } else {
      const key = it.id + ':' + it.page
      if (!placed.has(key)) placed.set(key, at)
      if (it.id === baseId && !used.has(it.page)) {
        used.add(it.page)
        order.push(it.page)
      } else {
        const src = source(it.id)
        let g = graft.get(it.id)
        if (!g) graft.set(it.id, (g = pdf.newGraftMap()))
        g.graftPage(-1, src, it.page)
        const idx = pdf.countPages() - 1
        order.push(idx)
        // graftPage leaves annotations behind, so carry them over
        const sp = src.loadPage(it.page) as PDFPage
        const annots = sp.getObject().get('Annots')
        if (annots.isArray() && annots.length) {
          for (const l of sp.getLinks()) {
            if (!l.isExternal()) {
              const t = src.resolveLink(l)
              if (t >= 0) inner.push({ at, rect: l.getBounds(), id: it.id, target: t })
            }
          }
          const arr = pdf.newArray()
          annots.forEach(a => {
            const sub = a.get('Subtype').toString()
            if (sub === '/Widget' || sub === '/Popup') return
            if (sub === '/Link' && !a.get('A', 'URI').isString()) return
            for (const k of ['P', 'Popup', 'Parent', 'IRT', 'StructParent']) a.delete(k)
            const c = g!.graftObject(a)
            c.put('P', pdf.findPage(idx))
            arr.push(c.isIndirect() ? c : pdf.addObject(c))
          })
          pdf.findPage(idx).put('Annots', arr)
        }
      }
    }
    progress?.(at + 1, items.length)
  })

  pdf.rearrangePages(order)

  for (const l of inner) {
    const t = placed.get(l.id + ':' + l.target)
    if (t === undefined) continue
    const page = pdf.findPage(l.at)
    const rect = mupdf.Rect.transform(l.rect, Matrix.invert((pdf.loadPage(l.at) as PDFPage).getTransform()))
    const link = pdf.addObject({ Type: 'Annot', Subtype: 'Link', Rect: [...rect], Border: [0, 0, 0], Dest: [pdf.findPage(t), 'Fit'] })
    if (!page.get('Annots').isArray()) page.put('Annots', pdf.newArray())
    page.get('Annots').push(link)
  }
  items.forEach((it, at) => {
    if ('id' in it && it.rotate) {
      const p = pdf.findPage(at)
      const r = p.getInheritable('Rotate')
      p.put('Rotate', (((r.isNumber() ? r.asNumber() : 0) + it.rotate) % 360 + 360) % 360)
    }
  })

  const remap = (id: string, l: OutlineNode[]): OutlineNode[] =>
    l.map(x => ({ title: x.title, page: placed.get(id + ':' + x.page) ?? -1, kids: remap(id, x.kids) }))
  if (o.bookmarks) {
    writeOutline(pdf, o.bookmarks.map(b => ({
      title: b.title,
      page: items.findIndex(i => 'id' in i && i.id === b.id),
      kids: remap(b.id, outlines.get(b.id) ?? []),
    })))
  } else if (Object.keys(count).length > 1 || firstOf) {
    writeOutline(pdf, Object.keys(count).flatMap(id => remap(id, outlines.get(id) ?? [])))
  }
  // One password can't stand for several files, so a combined file has none
  const out = save(pdf, Object.keys(count).length > 1 ? SAVE + ',encrypt=none' : SAVE)
  sources.forEach(s => s.destroy())
  pdf.destroy()
  return out
}

// ---------- drawing on top of (or under) pages ----------

export type FontId = 'Helvetica' | 'Times' | 'Courier'
export type Mark = { page: number; opacity?: number; under?: boolean; blend?: 'Multiply' } & (
  | { type: 'text'; x: number; y: number; size: number; text: string; font: FontId; bold?: boolean; italic?: boolean; color: RGB; angle?: number }
  | { type: 'image'; x: number; y: number; w: number; h: number; image: Bytes; angle?: number }
  | { type: 'rect' | 'ellipse'; x: number; y: number; w: number; h: number; stroke?: RGB; fill?: RGB; width: number }
  | { type: 'path'; points: [number, number][]; color: RGB; width: number; smooth?: boolean }
)

const CP1252: Record<string, number> = {
  '€': 128, '‚': 130, 'ƒ': 131, '„': 132, '…': 133, '†': 134, '‡': 135, 'ˆ': 136, '‰': 137, 'Š': 138, '‹': 139, 'Œ': 140, 'Ž': 142,
  '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151, '˜': 152, '™': 153, 'š': 154, '›': 155, 'œ': 156, 'ž': 158, 'Ÿ': 159,
}
function winAnsi(s: string): number[] | null {
  const out: number[] = []
  for (const c of s) {
    const u = c.codePointAt(0)!
    if ((u >= 32 && u < 127) || (u >= 160 && u < 256)) out.push(u)
    else if (CP1252[c]) out.push(CP1252[c])
    else return null
  }
  return out
}
const hex = (b: number[]) => '<' + b.map(x => x.toString(16).padStart(2, '0')).join('') + '>'
const n3 = (x: number) => String(+x.toFixed(4))
const nums = (...a: number[]) => a.map(n3).join(' ')
const fontName = (f: FontId, b?: boolean, i?: boolean) =>
  f === 'Times' ? (b ? (i ? 'Times-BoldItalic' : 'Times-Bold') : i ? 'Times-Italic' : 'Times-Roman')
    : f + (b || i ? '-' : '') + (b ? 'Bold' : '') + (i ? 'Oblique' : '')

const fontCache = new Map<string, mupdf.Font>()
const baseFont = (name: string) => {
  let f = fontCache.get(name)
  if (!f) fontCache.set(name, (f = new mupdf.Font(name)))
  return f
}
export function textWidth(text: string, size: number, font: FontId, bold?: boolean, italic?: boolean) {
  if (!winAnsi(text) && typeof OffscreenCanvas !== 'undefined') return rasterText(text, size, font, bold, italic, [0, 0, 0], true).w
  const f = baseFont(fontName(font, bold, italic))
  let w = 0
  for (const c of text) w += f.advanceGlyph(f.encodeCharacter(c.codePointAt(0)!))
  return w * size
}

/** Scripts the standard PDF fonts can't draw (Hindi, ₹, emoji…) become a sharp transparent image. */
function rasterText(text: string, size: number, font: FontId, bold: boolean | undefined, italic: boolean | undefined, color: RGB, measureOnly = false) {
  const k = Math.max(4, Math.min(10, 1600 / (size * 10)))
  const css = `${italic ? 'italic ' : ''}${bold ? '700 ' : '400 '}${size * k}px ${font === 'Times' ? 'Times New Roman, Noto Serif, serif' : font === 'Courier' ? 'Courier New, monospace' : 'Arial, Nirmala UI, Noto Sans, sans-serif'}`
  let cv = new OffscreenCanvas(8, 8), cx = cv.getContext('2d')!
  cx.font = css
  const width = cx.measureText(text).width
  if (measureOnly) return { w: width / k, h: 0, asc: 0, blob: null }
  cv = new OffscreenCanvas(Math.ceil(width + size * k * 0.2), Math.ceil(size * k * 1.7))
  cx = cv.getContext('2d')!
  cx.font = css
  cx.fillStyle = `rgb(${color.map(c => Math.round(c * 255)).join()})`
  cx.fillText(text, 0, size * k * 1.15)
  return { w: cv.width / k, h: cv.height / k, asc: size * 1.15, blob: cv.convertToBlob({ type: 'image/png' }) }
}

export class Painter {
  private seq = 0
  private images = new Map<Bytes, PDFObject>()
  private fonts = new Map<string, PDFObject>()
  constructor(public pdf: PDFDocument) {}

  image(bytes: Bytes) {
    let r = this.images.get(bytes)
    if (!r) this.images.set(bytes, (r = this.pdf.addImage(new mupdf.Image(bytes))))
    return r
  }
  font(name: string) {
    let r = this.fonts.get(name)
    if (!r) this.fonts.set(name, (r = this.pdf.addSimpleFont(baseFont(name), 'Latin')))
    return r
  }
  /** Give the page its own resource dictionaries so shared ones are never altered. */
  resources(page: PDFObject) {
    const clone = (d: PDFObject) => {
      const n = this.pdf.newDictionary()
      if (d.isDictionary()) d.forEach((v, k) => n.put(k, v))
      return n
    }
    const res = clone(page.getInheritable('Resources'))
    for (const k of ['Font', 'XObject', 'ExtGState']) res.put(k, clone(res.get(k)))
    page.put('Resources', res)
    return page.get('Resources')
  }
  name(prefix: string) { return `Qr${prefix}${++this.seq}` }

  attach(page: PDFObject, over: string, under: string) {
    const old = page.get('Contents')
    const list = this.pdf.newArray()
    if (under) list.push(this.pdf.addStream(under, {}))
    list.push(this.pdf.addStream('q\n', {}))
    if (old.isArray()) old.forEach(o => list.push(o))
    else if (!old.isNull()) list.push(old)
    list.push(this.pdf.addStream('\nQ\n' + over, {}))
    page.put('Contents', list)
  }

  async paint(index: number, marks: Mark[]) {
    const pg = this.pdf.loadPage(index) as PDFPage
    const obj = pg.getObject()
    const inv = Matrix.invert(pg.getTransform())
    const { over, under } = await this.draw(this.resources(obj), inv, marks)
    this.attach(obj, over, under)
  }

  async draw(res: PDFObject, inv: M, marks: Mark[]) {
    let over = '', under = ''
    for (const m of marks) {
      let s = `q ${nums(...inv)} cm\n`
      if ((m.opacity ?? 1) < 1 || m.blend) {
        const g = this.name('G')
        res.get('ExtGState').put(g, { Type: 'ExtGState', ca: m.opacity ?? 1, CA: m.opacity ?? 1, BM: m.blend ?? 'Normal' })
        s += `/${g} gs\n`
      }
      if (m.type === 'text') {
        const codes = winAnsi(m.text)
        const a = ((m.angle ?? 0) * Math.PI) / 180, c = Math.cos(a), t = Math.sin(a)
        if (codes) {
          const f = this.name('F')
          res.get('Font').put(f, this.font(fontName(m.font, m.bold, m.italic)))
          s += `${nums(...m.color)} rg BT /${f} ${n3(m.size)} Tf ${nums(c, t, t, -c, m.x, m.y)} Tm ${hex(codes)} Tj ET\n`
        } else {
          const r = rasterText(m.text, m.size, m.font, m.bold, m.italic, m.color)
          const png = new Uint8Array(await (await r.blob!).arrayBuffer())
          const x = this.name('X')
          res.get('XObject').put(x, this.image(png))
          s += `${nums(c, t, -t, c, m.x, m.y)} cm ${nums(r.w, 0, 0, -r.h, 0, r.h - r.asc)} cm /${x} Do\n`
        }
      } else if (m.type === 'image') {
        const x = this.name('X')
        res.get('XObject').put(x, this.image(m.image))
        const a = ((m.angle ?? 0) * Math.PI) / 180, c = Math.cos(a), t = Math.sin(a)
        s += `${nums(c, t, -t, c, m.x + m.w / 2, m.y + m.h / 2)} cm ${nums(m.w, 0, 0, -m.h, -m.w / 2, m.h / 2)} cm /${x} Do\n`
      } else if (m.type === 'path') {
        const p = m.points
        s += `${nums(...m.color)} RG ${n3(m.width)} w 1 J 1 j ${nums(...p[0])} m\n`
        if (m.smooth && p.length > 2) {
          for (let i = 1; i < p.length - 1; i++) {
            const mx = (p[i][0] + p[i + 1][0]) / 2, my = (p[i][1] + p[i + 1][1]) / 2
            const q = i === 1 ? p[0] : [(p[i - 1][0] + p[i][0]) / 2, (p[i - 1][1] + p[i][1]) / 2]
            s += nums(q[0] + (2 / 3) * (p[i][0] - q[0]), q[1] + (2 / 3) * (p[i][1] - q[1]),
              mx + (2 / 3) * (p[i][0] - mx), my + (2 / 3) * (p[i][1] - my), mx, my) + ' c\n'
          }
          s += nums(...p[p.length - 1]) + ' l S\n'
        } else {
          for (const q of p.slice(1)) s += nums(...q) + ' l\n'
          if (p.length === 1) s += nums(p[0][0] + 0.01, p[0][1]) + ' l\n'
          s += 'S\n'
        }
      } else {
        const { x, y, w, h } = m
        if (m.fill) s += nums(...m.fill) + ' rg '
        if (m.stroke) s += nums(...m.stroke) + ` RG ${n3(m.width)} w `
        if (m.type === 'rect') s += nums(x, y, w, h) + ' re '
        else {
          const rx = w / 2, ry = h / 2, cx = x + rx, cy = y + ry, K = 0.5523
          s += `${nums(cx + rx, cy)} m ${nums(cx + rx, cy + K * ry, cx + K * rx, cy + ry, cx, cy + ry)} c ` +
            `${nums(cx - K * rx, cy + ry, cx - rx, cy + K * ry, cx - rx, cy)} c ${nums(cx - rx, cy - K * ry, cx - K * rx, cy - ry, cx, cy - ry)} c ` +
            `${nums(cx + K * rx, cy - ry, cx + rx, cy - K * ry, cx + rx, cy)} c h `
        }
        s += (m.fill && m.stroke ? 'B' : m.fill ? 'f' : 'S') + '\n'
      }
      s += 'Q\n'
      if (m.under) under += s
      else over += s
    }
    return { over, under }
  }
}

export type Zone = { page: number; rect: Rect; textOnly?: boolean }

export async function edit(id: string, marks: Mark[], erase: Zone[] = [], progress?: Progress): Promise<Bytes> {
  const pdf = fresh(id)
  redactZones(pdf, erase, null)
  const by = new Map<number, Mark[]>()
  for (const m of marks) by.set(m.page, [...(by.get(m.page) ?? []), m])
  const painter = new Painter(pdf)
  let i = 0
  for (const [page, list] of by) { await painter.paint(page, list); progress?.(++i, by.size) }
  const out = save(pdf)
  pdf.destroy()
  return out
}

// ---------- redaction ----------

function redactZones(pdf: PDFDocument, zones: Zone[], color: RGB | null) {
  const by = new Map<number, Zone[]>()
  for (const z of zones) by.set(z.page, [...(by.get(z.page) ?? []), z])
  for (const [n, list] of by) {
    for (const textOnly of [true, false]) {
      const set = list.filter(z => !!z.textOnly === textOnly)
      if (!set.length) continue
      const page = pdf.loadPage(n) as PDFPage
      for (const z of set) {
        const a = page.createAnnotation('Redact')
        a.setRect(z.rect)
        a.update()
      }
      if (textOnly) page.applyRedactions(false, 0, 0, 0)
      else {
        page.applyRedactions(false, 2, 1, 0)
        // Anything interactive under the box would still leak its contents
        for (const an of [...page.getAnnotations(), ...page.getWidgets()]) {
          const b = an.getBounds()
          if (set.some(z => b[0] < z.rect[2] && b[2] > z.rect[0] && b[1] < z.rect[3] && b[3] > z.rect[1])) page.deleteAnnotation(an)
        }
      }
      page.update()
    }
  }
  return color
}

export async function redact(id: string, zones: Zone[], color: RGB): Promise<Bytes> {
  const pdf = fresh(id)
  redactZones(pdf, zones, color)
  const painter = new Painter(pdf)
  const by = new Map<number, Mark[]>()
  for (const z of zones) {
    const [x0, y0, x1, y1] = z.rect
    by.set(z.page, [...(by.get(z.page) ?? []), { page: z.page, type: 'rect', x: x0, y: y0, w: x1 - x0, h: y1 - y0, fill: color, width: 0 }])
  }
  for (const [p, l] of by) await painter.paint(p, l)
  stripMetadata(pdf)
  const out = save(pdf, 'garbage=deduplicate,compress')
  pdf.destroy()
  return out
}

function stripMetadata(pdf: PDFDocument) {
  const tr = pdf.getTrailer()
  tr.delete('Info')
  tr.get('Root').delete('Metadata')
}

// ---------- text ----------

export type Line = {
  text: string; x0: number; y0: number; x1: number; y1: number; base: number; size: number
  font: FontId; bold: boolean; italic: boolean; color: RGB; block: number; xs: number[]; horizontal: boolean
}

function toRGB(c: readonly number[]): RGB {
  if (c.length === 1) return [c[0], c[0], c[0]]
  if (c.length === 4) return [(1 - c[0]) * (1 - c[3]), (1 - c[1]) * (1 - c[3]), (1 - c[2]) * (1 - c[3])]
  return [c[0] ?? 0, c[1] ?? 0, c[2] ?? 0]
}

export function linesOf(page: mupdf.Page): Line[] {
  const st = page.toStructuredText('preserve-whitespace')
  const out: Line[] = []
  let cur: Line | null = null, block = -1
  st.walk({
    beginTextBlock() { block++ },
    beginLine(b, _w, dir) {
      cur = { text: '', x0: b[0], y0: b[1], x1: b[2], y1: b[3], base: b[3], size: 0, font: 'Helvetica', bold: false, italic: false, color: [0, 0, 0], block, xs: [], horizontal: Math.abs(dir[1]) < 0.02 && dir[0] > 0 }
    },
    onChar(c, origin, font, size, quad, color) {
      if (!cur) return
      if (!cur.size && c.trim()) {
        const nm = font.getName()
        cur.size = size; cur.base = origin[1]; cur.color = toRGB(color)
        cur.bold = font.isBold() || /bold|black|heavy|semibold/i.test(nm)
        cur.italic = font.isItalic() || /italic|oblique/i.test(nm)
        cur.font = font.isMono() || /courier|mono|consol/i.test(nm) ? 'Courier' : font.isSerif() || /times|serif|georgia|garamond|cambria|roman/i.test(nm) ? 'Times' : 'Helvetica'
      }
      cur.text += c
      for (let i = 0; i < c.length; i++) cur.xs.push(quad[0])
    },
    endLine() {
      if (cur && cur.text.trim()) { cur.xs.push(cur.x1); out.push(cur) }
      cur = null
    },
  })
  st.destroy()
  return out
}

export function lines(id: string, page: number) {
  const p = get(id).doc.loadPage(page)
  const r = linesOf(p)
  p.destroy()
  return r
}

export function plainText(id: string, page: number) {
  const p = get(id).doc.loadPage(page)
  const st = p.toStructuredText('preserve-whitespace')
  const t = st.asText()
  st.destroy(); p.destroy()
  return t
}

/** Find text (or a regular expression) and return a box for every hit. */
export function find(id: string, needle: string, regex: boolean, progress?: Progress): Zone[] {
  const re = new RegExp(regex ? needle : needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'), 'gi')
  const doc = get(id).doc, n = doc.countPages(), out: Zone[] = []
  for (let i = 0; i < n; i++) {
    for (const l of lines(id, i)) {
      for (const m of l.text.matchAll(re)) {
        if (!m[0]) continue
        const a = m.index!, b = a + m[0].length
        const x0 = l.horizontal ? l.xs[a] : l.x0
        const x1 = l.horizontal ? (l.xs[b] ?? l.x1) : l.x1
        // Slightly inside vertically so neighbouring lines are never touched
        const h = l.y1 - l.y0
        out.push({ page: i, rect: [x0, l.y0 + h * 0.08, x1, l.y1 - h * 0.08] })
      }
    }
    progress?.(i + 1, n)
  }
  return out
}

// ---------- compress ----------

export type CompressOpts = { level: 'lossless' | 'balanced' | 'small' | 'target'; targetBytes?: number; strip?: boolean }

function displayedSizes(pdf: PDFDocument) {
  const max = new Map<string, number>()
  for (let i = 0; i < pdf.countPages(); i++) {
    const p = pdf.loadPage(i)
    const see = (im: mupdf.Image, m: M) => {
      const k = im.getWidth() + 'x' + im.getHeight()
      max.set(k, Math.max(max.get(k) ?? 0, Math.hypot(m[0], m[1]) / im.getWidth(), Math.hypot(m[2], m[3]) / im.getHeight()))
    }
    const dev = new mupdf.Device({ fillImage: (im, m) => see(im, m), clipImageMask: (im, m) => see(im, m), fillImageMask: (im, m) => see(im, m) })
    try { p.run(dev, Matrix.identity); dev.close() } catch { /* a broken page keeps its images as they are */ }
    dev.destroy(); p.destroy()
  }
  return max
}

async function resample(pix: mupdf.Pixmap, w: number, h: number, quality: number): Promise<Bytes> {
  const rgb = pix.getColorSpace()?.isRGB() ? pix : pix.convertToColorSpace(mupdf.ColorSpace.DeviceRGB)
  const W = rgb.getWidth(), H = rgb.getHeight(), n = rgb.getNumberOfComponents(), src = rgb.getPixels(), st = rgb.getStride()
  const d = new Uint8ClampedArray(W * H * 4)
  for (let y = 0; y < H; y++) for (let x = 0, s = y * st, t = y * W * 4; x < W; x++, s += n, t += 4) {
    d[t] = src[s]; d[t + 1] = src[s + 1]; d[t + 2] = src[s + 2]; d[t + 3] = 255
  }
  if (rgb !== pix) rgb.destroy()
  const bmp = await createImageBitmap(new ImageData(d, W, H), { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' })
  const cv = new OffscreenCanvas(w, h)
  cv.getContext('2d')!.drawImage(bmp, 0, 0)
  bmp.close()
  return new Uint8Array(await (await cv.convertToBlob({ type: 'image/jpeg', quality: quality / 100 })).arrayBuffer())
}

async function shrinkImages(pdf: PDFDocument, dpi: number, quality: number, progress?: Progress) {
  const shown = displayedSizes(pdf)
  const total = pdf.countObjects()
  for (let i = 1; i < total; i++) {
    if (i % 25 === 0) progress?.(i, total)
    let o: PDFObject
    try { o = pdf.newIndirect(i); if (!o.isStream() || o.get('Subtype').toString() !== '/Image') continue } catch { continue }
    if (o.get('ImageMask').valueOf() === true || o.get('BitsPerComponent').valueOf() === 1) continue
    if (!o.get('Mask').isNull() || !o.get('Decode').isNull() || !o.get('SMaskInData').isNull()) continue
    const w = o.get('Width').asNumber(), h = o.get('Height').asNumber()
    if (w * h < 4096) continue
    try {
      const im = pdf.loadImage(o)
      const cs = im.getColorSpace()
      if (!cs || cs.isCMYK() || cs.isLab() || cs.isDeviceN()) continue // converting these would shift colour
      const isMask = cs.isGray()
      const ptPerPx = shown.get(w + 'x' + h) ?? 0
      const s = ptPerPx ? Math.min(1, (dpi / 72) * ptPerPx) : 1
      const nw = Math.max(1, Math.round(w * s)), nh = Math.max(1, Math.round(h * s))
      const before = o.readRawStream().length
      const pix = im.toPixmap()
      let jpg: Bytes
      if (s > 0.92 && !pix.getAlpha()) jpg = pix.asJPEG(quality, false).slice()
      else jpg = await resample(pix, nw, nh, quality)
      const rw = s > 0.92 && !pix.getAlpha() ? w : nw, rh = s > 0.92 && !pix.getAlpha() ? h : nh
      const gray = isMask && s > 0.92
      pix.destroy(); im.destroy()
      if (jpg.length > before * 0.92) continue
      if (isMask && !gray) continue // greyscale (incl. soft masks) is only re-encoded, never resampled to RGB
      o.writeRawStream(jpg)
      o.put('Filter', 'DCTDecode')
      o.delete('DecodeParms')
      o.put('Width', rw); o.put('Height', rh)
      o.put('BitsPerComponent', 8)
      if (!gray || !/Gray/.test(o.get('ColorSpace').toString())) o.put('ColorSpace', gray ? 'DeviceGray' : 'DeviceRGB')
    } catch { /* leave any image we can't decode exactly as it was */ }
  }
}

export async function compress(id: string, o: CompressOpts, progress?: Progress) {
  const original = get(id).bytes
  const run = async (dpi: number, q: number) => {
    const pdf = fresh(id)
    if (o.strip) stripMetadata(pdf)
    if (dpi) {
      await shrinkImages(pdf, dpi, q, progress)
      try { pdf.subsetFonts() } catch { /* keep full fonts */ }
    }
    const out = save(pdf, SAVE_SMALL)
    pdf.destroy()
    return out.length < original.length ? out : original.slice()
  }
  if (o.level === 'lossless') return { bytes: await run(0, 0), note: 'Repacked without touching a single pixel.' }
  if (o.level === 'balanced') return { bytes: await run(200, 84), note: 'Photos kept at up to 200 dpi. Text and line art unchanged.' }
  if (o.level === 'small') return { bytes: await run(120, 68), note: 'Photos reduced to 120 dpi. Text and line art unchanged.' }
  const target = o.targetBytes ?? 1e6
  let best = await run(0, 0), note = 'Reached without any quality loss.'
  if (best.length > target) for (const [d, q] of [[250, 88], [200, 82], [150, 76], [120, 66], [96, 55], [72, 42], [50, 30]]) {
    best = await run(d, q)
    note = `Photos at up to ${d} dpi. Text and line art unchanged.`
    if (best.length <= target) return { bytes: best, note }
  }
  if (best.length > target) note = 'This is the smallest it gets without turning text into pictures.'
  return { bytes: best, note }
}

// ---------- security, metadata, repair ----------

const quote = (s: string) => {
  if (/["\\]/.test(s)) throw new Error('Passwords can\'t contain " or \\. Choose another one.')
  return `"${s}"`
}
export function protect(id: string, o: { user: string; owner?: string; print: boolean; copy: boolean; edit: boolean }) {
  const pdf = fresh(id)
  // PDF permission bits; unused bits must be set
  let perm = -4 & ~(4 | 8 | 16 | 32 | 256 | 1024 | 2048)
  perm |= 512
  if (o.print) perm |= 4 | 2048
  if (o.copy) perm |= 16
  if (o.edit) perm |= 8 | 32 | 256 | 1024
  const owner = o.owner || crypto.randomUUID()
  const out = save(pdf, `${SAVE},encrypt=aes-256,user-password=${quote(o.user)},owner-password=${quote(owner)},permissions=${perm}`)
  pdf.destroy()
  return out
}
export function unlock(id: string) {
  const pdf = fresh(id)
  const out = save(pdf, SAVE + ',encrypt=none')
  pdf.destroy()
  return out
}
export function repair(id: string) {
  const pdf = fresh(id)
  const was = pdf.wasRepaired()
  const out = save(pdf, 'garbage=deduplicate,compress,clean')
  pdf.destroy()
  return { bytes: out, note: was ? 'The file structure was damaged. It has been rebuilt.' : 'No structural damage found. Saved as a clean copy.' }
}
const INFO = ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer'] as const
export function getMeta(id: string) {
  const d = get(id).doc
  return Object.fromEntries(INFO.map(k => [k, d.getMetaData('info:' + k) ?? '']))
}
export function setMeta(id: string, meta: Record<string, string>) {
  const pdf = fresh(id)
  pdf.getTrailer().get('Root').delete('Metadata') // stale XMP would override the new values
  for (const k of INFO) if (k in meta) pdf.setMetaData('info:' + k, meta[k])
  const out = save(pdf)
  pdf.destroy()
  return out
}
export function sanitize(id: string) {
  const pdf = fresh(id)
  stripMetadata(pdf)
  const root = pdf.getTrailer().get('Root')
  for (const k of ['OpenAction', 'AA', 'PieceInfo']) root.delete(k)
  const names = root.get('Names')
  if (names.isDictionary()) { names.delete('JavaScript'); names.delete('EmbeddedFiles') }
  for (let i = 0; i < pdf.countPages(); i++) {
    const p = pdf.loadPage(i) as PDFPage
    for (const k of ['AA', 'PieceInfo', 'Metadata', 'Thumb']) p.getObject().delete(k)
    for (const a of p.getAnnotations()) if (a.getType() === 'FileAttachment') p.deleteAnnotation(a)
  }
  const out = save(pdf, 'garbage=deduplicate,compress')
  pdf.destroy()
  return out
}
export function flatten(id: string) {
  const pdf = fresh(id)
  pdf.bake(true, true)
  const out = save(pdf)
  pdf.destroy()
  return out
}

// ---------- geometry: crop, resize, n-up, booklet ----------

export function crop(id: string, pages: number[], m: { left: number; top: number; right: number; bottom: number }) {
  const pdf = fresh(id)
  for (const i of pages) {
    const p = pdf.loadPage(i) as PDFPage
    const b = p.getBounds()
    const W = b[2] - b[0], H = b[3] - b[1]
    const r: Rect = [W * m.left, H * m.top, W * (1 - m.right), H * (1 - m.bottom)]
    const u = mupdf.Rect.transform(r, Matrix.invert(p.getTransform()))
    p.getObject().put('CropBox', [...u])
    for (const k of ['TrimBox', 'BleedBox', 'ArtBox']) p.getObject().delete(k)
  }
  const out = save(pdf)
  pdf.destroy()
  return out
}

/** Turn a page into a reusable vector form. */
function toForm(pdf: PDFDocument, index: number) {
  const p = pdf.loadPage(index) as PDFPage
  const o = p.getObject()
  const c = o.get('Contents')
  const buf = new mupdf.Buffer()
  if (c.isArray()) c.forEach(s => { buf.writeBuffer(s.readStream()); buf.write('\n') })
  else if (c.isStream()) buf.writeBuffer(c.readStream())
  const b = p.getBounds()
  const form = pdf.addStream(buf, {
    Type: 'XObject', Subtype: 'Form', FormType: 1,
    BBox: [...mupdf.Rect.transform(b, Matrix.invert(p.getTransform()))],
    Resources: o.getInheritable('Resources').isNull() ? {} : o.getInheritable('Resources'),
    ...(o.get('Group').isNull() ? {} : { Group: o.get('Group') }),
  })
  return { form, m: p.getTransform(), w: b[2] - b[0], h: b[3] - b[1] }
}

type Cell = { src: number; x: number; y: number; w: number; h: number }
function relayout(pdf: PDFDocument, sheets: { w: number; h: number; cells: Cell[]; border?: boolean }[], progress?: Progress) {
  pdf.bake(true, true)
  const old = pdf.countPages()
  const cache = new Map<number, ReturnType<typeof toForm>>()
  sheets.forEach((sh, si) => {
    const xo: Record<string, PDFObject> = {}
    let s = ''
    sh.cells.forEach((c, i) => {
      let f = cache.get(c.src)
      if (!f) cache.set(c.src, (f = toForm(pdf, c.src)))
      const k = Math.min(c.w / f.w, c.h / f.h)
      const x = c.x + (c.w - f.w * k) / 2, y = c.y + (c.h - f.h * k) / 2
      const place: M = [k, 0, 0, -k, x, sh.h - y]
      s += `q ${nums(...Matrix.concat(f.m, place))} cm /P${i} Do Q\n`
      if (sh.border) s += `q 0.6 G 0.5 w ${nums(x, sh.h - y - f.h * k, f.w * k, f.h * k)} re S Q\n`
      xo['P' + i] = f.form
    })
    pdf.insertPage(-1, pdf.addPage([0, 0, sh.w, sh.h], 0, { XObject: xo }, s))
    progress?.(si + 1, sheets.length)
  })
  pdf.getTrailer().get('Root').delete('Outlines')
  pdf.rearrangePages(sheets.map((_, i) => old + i))
}

export function nup(id: string, o: { per: number; paper: [number, number]; landscape: 'auto' | 'portrait' | 'landscape'; gap: number; border: boolean; booklet: boolean }, progress?: Progress) {
  const pdf = fresh(id)
  const n = pdf.countPages()
  const b = pdf.loadPage(0).getBounds()
  const tall = b[3] - b[1] >= b[2] - b[0]
  const [ps, pl] = [Math.min(...o.paper), Math.max(...o.paper)]
  const sheets: Parameters<typeof relayout>[1] = []
  if (o.booklet) {
    const total = Math.ceil(n / 4) * 4
    const pair = (l: number, r: number) => {
      const w = pl, h = ps, cw = w / 2 - o.gap * 1.5, ch = h - o.gap * 2
      sheets.push({ w, h, border: o.border, cells: [{ src: l, x: o.gap, y: o.gap, w: cw, h: ch }, { src: r, x: w / 2 + o.gap / 2, y: o.gap, w: cw, h: ch }].filter(c => c.src < n) })
    }
    for (let i = 0; i < total / 4; i++) { pair(total - 1 - 2 * i, 2 * i); pair(2 * i + 1, total - 2 - 2 * i) }
  } else {
    const grid: Record<number, [number, number]> = { 1: [1, 1], 2: [1, 2], 4: [2, 2], 6: [2, 3], 8: [2, 4], 9: [3, 3], 16: [4, 4] }
    let [c, r] = grid[o.per] ?? [2, 2] // for a portrait sheet of landscape-ish cells
    const square = c === r
    let land = o.landscape === 'landscape'
    if (o.landscape === 'auto') land = square ? !tall : tall
    if (land) [c, r] = [Math.max(c, r), Math.min(c, r)]
    const w = land ? pl : ps, h = land ? ps : pl
    const cw = (w - o.gap * (c + 1)) / c, ch = (h - o.gap * (r + 1)) / r
    for (let i = 0; i < n; i += o.per) {
      const cells: Cell[] = []
      for (let j = 0; j < o.per && i + j < n; j++) cells.push({ src: i + j, x: o.gap + (j % c) * (cw + o.gap), y: o.gap + Math.floor(j / c) * (ch + o.gap), w: cw, h: ch })
      sheets.push({ w, h, cells, border: o.border })
    }
  }
  relayout(pdf, sheets, progress)
  const out = save(pdf)
  pdf.destroy()
  return out
}

export function resize(id: string, o: { paper: [number, number]; margin: number }, progress?: Progress) {
  const pdf = fresh(id)
  const [s, l] = [Math.min(...o.paper), Math.max(...o.paper)]
  const sheets = []
  for (let i = 0; i < pdf.countPages(); i++) {
    const b = pdf.loadPage(i).getBounds()
    const land = b[2] - b[0] > b[3] - b[1]
    const w = land ? l : s, h = land ? s : l
    sheets.push({ w, h, cells: [{ src: i, x: o.margin, y: o.margin, w: w - 2 * o.margin, h: h - 2 * o.margin }] })
  }
  relayout(pdf, sheets, progress)
  const out = save(pdf)
  pdf.destroy()
  return out
}

/** Greyscale that keeps text and shapes as vectors, by replaying the page with grey paint. */
export const grayscale = (id: string, progress?: Progress): Bytes => replay(id, 'gray', progress)

/** Spot colours and Lab have no simple formula, so paint one pixel and look at it. */
const seen = new Map<string, RGB>()
function viaPixel(c: number[], cs: mupdf.ColorSpace): RGB {
  const key = cs.getName() + c.map(n3)
  let r = seen.get(key)
  if (!r) {
    const pix = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 1, 1], false), dev = new mupdf.DrawDevice(Matrix.identity, pix), box = new mupdf.Path()
    pix.clear(255)
    box.rect(-1, -1, 2, 2)
    dev.fillPath(box, false, Matrix.identity, cs, c as mupdf.Color, 1)
    dev.close()
    const p = pix.getPixels()
    seen.set(key, (r = [p[0] / 255, p[1] / 255, p[2] / 255]))
    pix.destroy()
  }
  return r
}

/** Redraws every page into a new PDF in one colour space. Text and shapes stay vectors, and every font used is embedded. */
export function replay(id: string, mode: 'gray' | 'rgb', progress?: Progress, hidden?: Word[][]): Bytes {
  const doc = get(id).doc
  const buf = new mupdf.Buffer()
  const w = new mupdf.DocumentWriter(buf, 'pdf', 'compress')
  const gray = mode === 'gray', G = gray ? mupdf.ColorSpace.DeviceGray : mupdf.ColorSpace.DeviceRGB
  const g = (c: number[], cs: mupdf.ColorSpace): [number] | RGB => { const [r, gr, b] = cs && !cs.isGray() && !cs.isRGB() && !cs.isCMYK() ? toRGB(viaPixel(c, cs)) : toRGB(c); return gray ? [0.299 * r + 0.587 * gr + 0.114 * b] : [r, gr, b] }
  const toGray = (im: mupdf.Image) => {
    const cs = im.getColorSpace()
    if (!cs || cs.isGray() || (!gray && cs.isRGB())) return im
    const pix = im.toPixmap()
    const flat = pix.convertToColorSpace(G, false)
    const mask = im.getMask()
    return mask ? new mupdf.Image(flat, mask) : new mupdf.Image(flat)
  }
  const n = doc.countPages()
  for (let i = 0; i < n; i++) {
    const p = doc.loadPage(i)
    const d = w.beginPage(p.getBounds())
    const px = new mupdf.Device({
      fillPath: (a, e, m, c, col, al) => d.fillPath(a, e, m, G, g(col, c), al),
      strokePath: (a, s, m, c, col, al) => d.strokePath(a, s, m, G, g(col, c), al),
      clipPath: (a, e, m) => d.clipPath(a, e, m),
      clipStrokePath: (a, s, m) => d.clipStrokePath(a, s, m),
      fillText: (t, m, c, col, al) => d.fillText(t, m, G, g(col, c), al),
      strokeText: (t, s, m, c, col, al) => d.strokeText(t, s, m, G, g(col, c), al),
      clipText: (t, m) => d.clipText(t, m),
      clipStrokeText: (t, s, m) => d.clipStrokeText(t, s, m),
      ignoreText: (t, m) => {
        if (!hidden) return d.ignoreText(t, m)
        // Invisible (OCR) text would lose its characters here, so hand it back to be written again
        const list = (hidden[i] ??= [])
        let w: Word | null = null
        t.walk({ showGlyph(_f, trm, _g, uni) {
          const q = Matrix.concat(trm, m), size = Math.hypot(q[2], q[3]), c = uni > 0 ? String.fromCodePoint(uni) : ''
          if (w && (!c.trim() || Math.abs(q[5] - w.base) > size * 0.3)) { if (Math.abs(q[5] - w.base) < size * 0.3) w.x1 = Math.max(w.x0 + 1, q[4]); w = null }
          if (!c.trim()) return
          if (!w) list.push((w = { text: '', x0: q[4], x1: 0, y0: q[5] - size, y1: q[5], base: q[5] }))
          w.text += c
          w.x1 = q[4] + size * 0.5
        } })
      },
      fillShade: (s, m, al) => {
        // Shadings carry their own colours: draw just this one to a picture
        const r = mupdf.Rect.transform(s.getBounds(), m), pb = p.getBounds()
        const box: Rect = [Math.max(r[0], pb[0]), Math.max(r[1], pb[1]), Math.min(r[2], pb[2]), Math.min(r[3], pb[3])]
        if (box[2] <= box[0] || box[3] <= box[1]) return
        const k = (gray ? 200 : 300) / 72
        const pix = new mupdf.Pixmap(G, [Math.floor(box[0] * k), Math.floor(box[1] * k), Math.ceil(box[2] * k), Math.ceil(box[3] * k)], false)
        pix.clear(255)
        const dd = new mupdf.DrawDevice(Matrix.identity, pix)
        dd.fillShade(s, Matrix.concat(m, Matrix.scale(k, k)), 1)
        dd.close()
        d.fillImage(new mupdf.Image(pix), [pix.getWidth() / k, 0, 0, pix.getHeight() / k, pix.getX() / k, pix.getY() / k], al)
      },
      fillImage: (im, m, al) => d.fillImage(toGray(im), m, al),
      fillImageMask: (im, m, c, col, al) => d.fillImageMask(im, m, G, g(col, c), al),
      clipImageMask: (im, m) => d.clipImageMask(im, m),
      popClip: () => d.popClip(),
      beginMask: (a, l, c, col) => d.beginMask(a, l, c, col as mupdf.Color),
      endMask: () => d.endMask(),
      beginGroup: (a, _c, iso, k, b, al) => d.beginGroup(a, G, iso, k, b, al),
      endGroup: () => d.endGroup(),
    })
    p.run(px, Matrix.identity)
    px.close()
    w.endPage()
    progress?.(i + 1, n)
  }
  w.close()
  return copy(buf)
}

// ---------- to and from images ----------

export function extractImages(id: string, progress?: Progress) {
  const pdf = fresh(id)
  const out: { name: string; bytes: Bytes }[] = []
  const total = pdf.countObjects()
  const masks = new Set<number>()
  const imgs: PDFObject[] = []
  for (let i = 1; i < total; i++) {
    try {
      const o = pdf.newIndirect(i)
      if (!o.isStream() || o.get('Subtype').toString() !== '/Image') continue
      const sm = o.get('SMask')
      if (sm.isIndirect()) masks.add(sm.asIndirect())
      imgs.push(o)
    } catch { /* unused object number */ }
  }
  imgs.forEach((o, i) => {
    progress?.(i + 1, imgs.length)
    if (masks.has(o.asIndirect())) return
    try {
      const im = pdf.loadImage(o)
      const num = String(out.length + 1).padStart(3, '0')
      let f = o.get('Filter')
      if (f.isArray() && f.length === 1) f = f.get(0)
      const cs = im.getColorSpace()
      if (f.toString() === '/DCTDecode' && !cs?.isCMYK() && o.get('SMask').isNull()) out.push({ name: `image-${num}.jpg`, bytes: copy(o.readRawStream()) })
      else {
        let pix = im.toPixmap()
        if (cs && !cs.isRGB() && !cs.isGray()) pix = pix.convertToColorSpace(mupdf.ColorSpace.DeviceRGB, true)
        out.push({ name: `image-${num}.png`, bytes: pix.asPNG().slice() })
        pix.destroy()
      }
    } catch { /* skip an undecodable image */ }
  })
  pdf.destroy()
  return out
}

export type ImagePage = { bytes: Bytes; orient: number; dpi?: number }
const ORIENT: Record<number, M> = {
  1: [1, 0, 0, 1, 0, 0], 2: [-1, 0, 0, 1, 1, 0], 3: [-1, 0, 0, -1, 1, 1], 4: [1, 0, 0, -1, 0, 1],
  5: [0, -1, -1, 0, 1, 1], 6: [0, -1, 1, 0, 0, 1], 7: [0, 1, 1, 0, 0, 0], 8: [0, 1, -1, 0, 1, 0],
}
/** JPEG bytes are placed in the PDF untouched, so there is no second round of compression. */
export function imagesToPdf(list: ImagePage[], o: { paper: [number, number] | null; margin: number; orientation: 'auto' | 'portrait' | 'landscape' }, progress?: Progress) {
  const pdf = new mupdf.PDFDocument()
  list.forEach((it, i) => {
    const im = new mupdf.Image(it.bytes)
    const ref = pdf.addImage(im)
    const swap = it.orient >= 5
    const pw = swap ? im.getHeight() : im.getWidth(), ph = swap ? im.getWidth() : im.getHeight()
    let W: number, H: number, w: number, h: number
    if (!o.paper) {
      const res = it.dpi ?? 0
      const k = res >= 72 && res <= 1200 ? 72 / res : Math.min(1, 842 / Math.max(pw, ph))
      w = pw * k; h = ph * k; W = w + 2 * o.margin; H = h + 2 * o.margin
    } else {
      const s = Math.min(...o.paper), l = Math.max(...o.paper)
      const land = o.orientation === 'auto' ? pw > ph : o.orientation === 'landscape'
      W = land ? l : s; H = land ? s : l
      const k = Math.min((W - 2 * o.margin) / pw, (H - 2 * o.margin) / ph)
      w = pw * k; h = ph * k
    }
    const m = Matrix.concat(ORIENT[it.orient] ?? ORIENT[1], [w, 0, 0, h, (W - w) / 2, (H - h) / 2])
    pdf.insertPage(-1, pdf.addPage([0, 0, W, H], 0, { XObject: { I: ref } }, `q ${nums(...m)} cm /I Do Q`))
    im.destroy()
    progress?.(i + 1, list.length)
  })
  const out = save(pdf, 'compress')
  pdf.destroy()
  return out
}

/** XPS, EPUB, CBZ, SVG, TXT… → vector PDF. */
export function convertToPdf(id: string, progress?: Progress) {
  const doc = get(id).doc
  const buf = new mupdf.Buffer()
  const w = new mupdf.DocumentWriter(buf, 'pdf', 'compress')
  const n = doc.countPages()
  for (let i = 0; i < n; i++) {
    const p = doc.loadPage(i)
    p.run(w.beginPage(p.getBounds()), Matrix.identity)
    w.endPage(); p.destroy()
    progress?.(i + 1, n)
  }
  w.close()
  return copy(buf)
}

/** ID cards two to an A4 sheet, front above back, at the size of the real card. */
export function cards(list: { bytes: Bytes }[]) {
  const pdf = new mupdf.PDFDocument(), long = (85.6 / 25.4) * 72, short = (54 / 25.4) * 72
  for (let i = 0; i < list.length; i += 2) {
    const own: Record<string, unknown> = {}
    let draw = ''
    list.slice(i, i + 2).forEach((it, k) => {
      const im = new mupdf.Image(it.bytes), w = im.getWidth(), h = im.getHeight(), [bw, bh] = w >= h ? [long, short] : [short, long], z = Math.min(bw / w, bh / h)
      own['I' + k] = pdf.addImage(im)
      draw += `q ${nums(w * z, 0, 0, h * z, (595.28 - w * z) / 2, (k ? 255 : 587) - (h * z) / 2)} cm /I${k} Do Q\n`
      im.destroy()
    })
    pdf.insertPage(-1, pdf.addPage([0, 0, 595.28, 841.89], 0, { XObject: own as any }, draw))
  }
  const out = save(pdf, 'compress')
  pdf.destroy()
  return out
}

// ---------- forms ----------

export type Field = { page: number; index: number; name: string; label: string; kind: 'text' | 'multiline' | 'check' | 'radio' | 'choice'; value: string; on: boolean; options: string[]; rect: Rect; readOnly: boolean; maxLen: number }
export function fields(id: string): Field[] {
  const pdf = fresh(id)
  const out: Field[] = []
  for (let i = 0; i < pdf.countPages(); i++) {
    (pdf.loadPage(i) as PDFPage).getWidgets().forEach((w, index) => {
      if (w.isPushButton() || w.getFieldType() === 'signature') return
      const as = w.getObject().get('AS').toString()
      out.push({
        page: i, index, name: w.getName(), label: w.getLabel(),
        kind: w.isCheckbox() ? 'check' : w.isRadioButton() ? 'radio' : w.isChoice() ? 'choice' : w.isMultiline() ? 'multiline' : 'text',
        value: w.getValue() ?? '', on: as !== '/Off' && as !== 'null', options: w.isChoice() ? w.getOptions() : [],
        rect: w.getBounds(), readOnly: w.isReadOnly(), maxLen: w.isText() ? w.getMaxLen() : 0,
      })
    })
  }
  pdf.destroy()
  return out
}
export function fill(id: string, values: { page: number; index: number; value?: string; on?: boolean }[], flat: boolean) {
  const pdf = fresh(id)
  const pages = new Map<number, PDFPage>()
  for (const v of values) {
    let p = pages.get(v.page)
    if (!p) pages.set(v.page, (p = pdf.loadPage(v.page) as PDFPage))
    const w = p.getWidgets()[v.index]
    if (v.on !== undefined) {
      const as = w.getObject().get('AS').toString()
      if ((as !== '/Off' && as !== 'null') !== v.on) w.toggle()
    } else if (w.isChoice()) w.setChoiceValue(v.value ?? '')
    else w.setTextValue(v.value ?? '')
    w.update()
  }
  pages.forEach(p => p.update())
  if (flat) pdf.bake(false, true)
  const out = save(pdf)
  pdf.destroy()
  return out
}

// ---------- OCR text layer ----------

export type Word = { text: string; x0: number; y0: number; x1: number; y1: number; base: number }
/** Adds invisible, selectable text over the untouched page. */
export function addTextLayer(id: string, pages: { page: number; words: Word[] }[], glyphless: Bytes) {
  const pdf = fresh(id)
  textLayer(pdf, pages, glyphless)
  const out = save(pdf)
  pdf.destroy()
  return out
}
export function textLayer(pdf: PDFDocument, pages: { page: number; words: Word[] }[], glyphless: Bytes) {
  const file = pdf.addStream(glyphless, { Length1: glyphless.length })
  const desc = pdf.addObject({ Type: 'FontDescriptor', FontName: 'GlyphLessFont', Flags: 5, FontBBox: [0, 0, 500, 1000], ItalicAngle: 0, Ascent: 1000, Descent: -1, CapHeight: 1000, StemV: 80, FontFile2: file })
  // Every code maps to glyph 1 (an empty box) while ToUnicode keeps the real character
  const map = new Uint8Array(131072)
  for (let i = 1; i < map.length; i += 2) map[i] = 1
  const cid = pdf.addObject({
    Type: 'Font', Subtype: 'CIDFontType2', BaseFont: 'GlyphLessFont', DW: 500, FontDescriptor: desc, CIDToGIDMap: pdf.addStream(map, {}),
    CIDSystemInfo: { Registry: '(Adobe)', Ordering: '(Identity)', Supplement: 0 },
  })
  const cmap = pdf.addStream(`/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Adobe-Identity-UCS def
/CMapType 2 def
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
1 beginbfrange
<0000> <FFFF> <0000>
endbfrange
endcmap
CMapName currentdict /CMap defineresource pop
end
end`, {})
  const font = pdf.addObject({ Type: 'Font', Subtype: 'Type0', BaseFont: 'GlyphLessFont', Encoding: 'Identity-H', DescendantFonts: [cid], ToUnicode: cmap })
  const painter = new Painter(pdf)
  for (const { page, words } of pages) {
    if (!words.length) continue
    const pg = pdf.loadPage(page) as PDFPage
    const obj = pg.getObject()
    const name = painter.name('T')
    painter.resources(obj).get('Font').put(name, font)
    let s = `q ${nums(...Matrix.invert(pg.getTransform()))} cm BT 3 Tr\n`
    for (const w of words) {
      const t = w.text + ' '
      const size = Math.max(1, w.y1 - w.y0)
      const natural = w.text.length * 0.5 * size
      let h = ''
      for (let i = 0; i < t.length; i++) h += t.charCodeAt(i).toString(16).padStart(4, '0')
      s += `/${name} ${n3(size)} Tf ${n3((100 * (w.x1 - w.x0)) / natural)} Tz 1 0 0 -1 ${nums(w.x0, w.base)} Tm <${h}> Tj\n`
    }
    painter.attach(obj, s + 'ET Q\n', '')
  }
}

// ---------- layout for Word / Excel / PowerPoint export ----------

export type Picture = { rect: Rect; bytes: Bytes; type: 'jpg' | 'png'; w: number; h: number }
export function layout(id: string, page: number, withPictures: boolean) {
  const p = get(id).doc.loadPage(page)
  const b = p.getBounds()
  const pics: Picture[] = []
  if (withPictures) {
    const st = p.toStructuredText('preserve-images')
    st.walk({
      onImageBlock(rect, _m, im) {
        if (rect[2] - rect[0] < 4 || rect[3] - rect[1] < 4) return
        let pix = im.toPixmap()
        if (!pix.getColorSpace()?.isRGB()) pix = pix.convertToColorSpace(mupdf.ColorSpace.DeviceRGB, true)
        pics.push({ rect, bytes: pix.asPNG().slice(), type: 'png', w: pix.getWidth(), h: pix.getHeight() })
        pix.destroy()
      },
    })
    st.destroy()
  }
  const r = { w: b[2] - b[0], h: b[3] - b[1], lines: linesOf(p), pics }
  p.destroy()
  return r
}

/** The page with its text removed, as a picture: the backdrop for editable slides. */
export function backdrop(id: string, page: number, dpi: number) {
  const pdf = fresh(id)
  const p = pdf.loadPage(page) as PDFPage
  const a = p.createAnnotation('Redact')
  a.setRect(p.getBounds()); a.update()
  p.applyRedactions(false, 0, 0, 0)
  const pix = p.toPixmap(Matrix.scale(dpi / 72, dpi / 72), mupdf.ColorSpace.DeviceRGB, false, true)
  const out = pix.asPNG().slice()
  pix.destroy(); pdf.destroy()
  return out
}
