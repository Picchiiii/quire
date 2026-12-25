// Conversions between PDF and other formats that don't belong in the engine worker.
import { engine } from './engine/client'
import type { Line, Picture, Word } from './engine/core'
import * as platform from './platform'
import type { Doc } from './store'

type Step = (n: number) => void
const enc = new TextEncoder()
const hex = (c: readonly number[]) => c.map(x => Math.round(Math.max(0, Math.min(1, x)) * 255).toString(16).padStart(2, '0')).join('').toUpperCase()
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

// ---------- rows and columns ----------

type Row = { cells: Line[]; y0: number; y1: number }
/** Group lines that share a baseline, left to right. */
function rowsOf(lines: Line[]): Row[] {
  const rows: Row[] = []
  for (const l of [...lines].filter(l => l.horizontal).sort((a, b) => a.base - b.base || a.x0 - b.x0)) {
    const r = rows[rows.length - 1]
    if (r && Math.abs(r.cells[0].base - l.base) < Math.max(2, l.size * 0.35)) {
      r.cells.push(l); r.y0 = Math.min(r.y0, l.y0); r.y1 = Math.max(r.y1, l.y1)
    } else rows.push({ cells: [l], y0: l.y0, y1: l.y1 })
  }
  rows.forEach(r => r.cells.sort((a, b) => a.x0 - b.x0))
  return rows
}

/** Break a line wherever there is a gap wide enough to be a column. */
function splitGaps(l: Line): Line[] {
  const out: Line[] = []
  let start = 0
  const cut = (a: number, b: number) => {
    const text = l.text.slice(a, b)
    if (!text.trim()) return
    const lead = text.length - text.trimStart().length
    const end = a + text.trimEnd().length
    out.push({ ...l, text: text.trim(), x0: l.xs[a + lead], x1: l.xs[end] ?? l.x1, xs: l.xs.slice(a + lead, end + 1) })
  }
  for (const m of l.text.matchAll(/\s+/g)) {
    const a = m.index!, b = a + m[0].length
    if ((l.xs[b] ?? l.x1) - l.xs[a] > l.size * 1.3) { cut(start, a); start = b }
  }
  cut(start, l.text.length)
  return out
}

function columnsOf(rows: Row[]) {
  // Columns are the runs of x covered by text in rows that look tabular
  const spans = rows.filter(r => r.cells.length > 1).flatMap(r => r.cells.map(c => [c.x0, c.x1] as [number, number])).sort((a, b) => a[0] - b[0])
  const cols: [number, number][] = []
  for (const s of spans) {
    const c = cols[cols.length - 1]
    if (c && s[0] < c[1] - 1) c[1] = Math.max(c[1], s[1])
    else cols.push([...s])
  }
  return cols
}

// ---------- PDF → Excel ----------

export async function toExcel(d: Doc, oneSheet: boolean, step: Step) {
  const { Workbook } = (await import('exceljs')).default
  const wb = new Workbook()
  let ws = oneSheet ? wb.addWorksheet('PDF') : null
  let found = 0
  for (let i = 0; i < d.pages.length; i++) {
    const rows = rowsOf((await engine.lines(d.id, i)).flatMap(splitGaps))
    const cols = columnsOf(rows)
    if (!oneSheet) ws = wb.addWorksheet('Page ' + (i + 1))
    for (const r of rows) {
      const out: (string | number)[] = []
      let bold = false
      for (const c of r.cells) {
        let k = cols.findIndex(([a, b]) => c.x0 < b && c.x1 > a)
        if (k < 0) k = 0
        out[k] = out[k] === undefined ? cellValue(c.text) : `${out[k]} ${c.text}`
        bold ||= c.bold
        found++
      }
      const row = ws!.addRow(Array.from(out, v => v ?? null))
      if (bold) row.font = { bold: true }
    }
    cols.forEach(([a, b], k) => {
      const col = ws!.getColumn(k + 1)
      col.width = Math.max(col.width ?? 0, Math.min(60, Math.max(8, (b - a) / 5.2)))
    })
    step((i + 1) / d.pages.length)
  }
  if (!found) throw new Error('This PDF has no text to export; it looks scanned. Run “Make searchable” first.')
  return new Uint8Array(await wb.xlsx.writeBuffer())
}
function cellValue(t: string): string | number {
  // Keep things like 007, phone numbers and dates as text
  if (/^[-+]?(\d{1,3}(,\d{2,3})+|\d+)(\.\d+)?$/.test(t) && !/^0\d/.test(t) && t.replace(/\D/g, '').length < 12) return Number(t.replace(/,/g, ''))
  if (/^\((\d[\d,]*(\.\d+)?)\)$/.test(t)) return -Number(t.slice(1, -1).replace(/,/g, ''))
  return t
}

// ---------- PDF → Word ----------

export async function toWord(d: Doc, step: Step) {
  const D = await import('docx')
  const face = { Helvetica: 'Arial', Times: 'Times New Roman', Courier: 'Courier New' }
  const run = (l: Line, text = l.text) => new D.TextRun({ text, bold: l.bold, italics: l.italic, size: Math.max(2, Math.round(l.size * 2)), color: hex(l.color), font: face[l.font] })
  const sections = []
  let found = 0
  for (let i = 0; i < d.pages.length; i++) {
    const { w, h, lines, pics } = await engine.layout(d.id, i, true)
    found += lines.length + pics.length
    const text = lines.filter(l => l.horizontal)
    const left = Math.max(18, Math.min(w / 3, ...text.map(l => l.x0)))
    const right = Math.max(18, Math.min(w / 3, w - Math.max(0, ...text.map(l => l.x1))))
    const top = Math.max(18, Math.min(h / 3, ...text.map(l => l.y0), ...pics.map(p => p.rect[1])))
    type Block = { y0: number; y1: number; x0: number; make: (gap: number) => InstanceType<typeof D.Paragraph> }
    const blocks: Block[] = []
    const groups = new Map<number, Line[]>()
    text.forEach(l => groups.set(l.block, [...(groups.get(l.block) ?? []), l]))
    // Rows with several short cells become tab-aligned; long side-by-side text is a column layout and stays in reading order
    const rows = rowsOf(text.flatMap(splitGaps))
    const tabular = rows.filter(r => r.cells.length > 1 && r.cells.reduce((s, c) => s + c.text.length, 0) / r.cells.length < 32)
    const inTable = (l: Line) => tabular.some(r => l.base > r.y0 && l.base < r.y1 + 1 && Math.abs(r.cells[0].base - l.base) < Math.max(2, l.size * 0.35))
    for (const r of tabular) {
      blocks.push({
        y0: r.y0, y1: r.y1, x0: r.cells[0].x0,
        make: gap => new D.Paragraph({
          spacing: { before: gap }, indent: { left: Math.round((r.cells[0].x0 - left) * 20) },
          tabStops: r.cells.slice(1).map(c => ({ type: D.TabStopType.LEFT, position: Math.round((c.x0 - left) * 20) })),
          children: r.cells.flatMap((c, k) => [...(k ? [new D.TextRun({ text: '\t' })] : []), run(c)]),
        }),
      })
    }
    for (const g of groups.values()) {
      const ls = g.filter(l => !inTable(l))
      if (!ls.length) continue
      const x0 = Math.min(...ls.map(l => l.x0)), x1 = Math.max(...ls.map(l => l.x1))
      // Start a new paragraph where a line ends early or the next one is indented
      const paras: Line[][] = [[]]
      ls.forEach((l, k) => {
        const p = ls[k - 1]
        if (p && (p.x1 < x1 - (x1 - x0) * 0.18 || l.x0 > x0 + l.size * 1.2 || Math.abs(p.size - l.size) > 1 || /^\s*([•▪●–-]|\d+[.)])\s/.test(l.text))) paras.push([])
        paras[paras.length - 1].push(l)
      })
      for (const p of paras) {
        const px0 = Math.min(...p.map(l => l.x0)), px1 = Math.max(...p.map(l => l.x1)), mid = (px0 + px1) / 2
        const centred = Math.abs(mid - w / 2) < 6 && px0 > left + 24
        const atRight = !centred && px0 > w / 2 && w - right - px1 < 6
        const flush = p.length > 2 && p.slice(0, -1).every(l => Math.abs(l.x1 - px1) < 2)
        blocks.push({
          y0: p[0].y0, y1: p[p.length - 1].y1, x0: px0,
          make: gap => new D.Paragraph({
            spacing: { before: gap }, indent: centred || atRight ? undefined : { left: Math.max(0, Math.round((px0 - left) * 20)) },
            alignment: centred ? D.AlignmentType.CENTER : atRight ? D.AlignmentType.RIGHT : flush ? D.AlignmentType.JUSTIFIED : D.AlignmentType.LEFT,
            children: p.map((l, k) => {
              const t = l.text.trim()
              const joined = k < p.length - 1 ? (/[a-z]-$/.test(t) && /^[a-z]/.test(p[k + 1].text.trim()) ? t.slice(0, -1) : t + ' ') : t
              return run(l, joined)
            }),
          }),
        })
      }
    }
    for (const pic of pics) {
      const [x0, y0, x1, y1] = pic.rect
      const k = Math.min(1, (w - 36) / (x1 - x0), (h - 36) / (y1 - y0))
      blocks.push({
        y0, y1, x0,
        make: gap => new D.Paragraph({
          spacing: { before: gap }, indent: { left: Math.max(0, Math.round((x0 - left) * 20)) },
          children: [new D.ImageRun({ type: 'png', data: pic.bytes, transformation: { width: ((x1 - x0) * k * 96) / 72, height: ((y1 - y0) * k * 96) / 72 } })],
        }),
      })
    }
    blocks.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)
    let y = top
    const children = blocks.map(b => { const gap = Math.max(0, Math.min(1400, Math.round((b.y0 - y) * 20 * 0.8))); y = Math.max(y, b.y1); return b.make(gap) })
    sections.push({
      properties: { page: { size: { width: Math.round(Math.min(w, h) * 20), height: Math.round(Math.max(w, h) * 20), orientation: w > h ? D.PageOrientation.LANDSCAPE : D.PageOrientation.PORTRAIT }, margin: { top: Math.round(top * 20), left: Math.round(left * 20), right: Math.round(right * 18), bottom: 360 } } },
      children: children.length ? children : [new D.Paragraph('')],
    })
    step((i + 1) / d.pages.length)
  }
  if (!found) throw new Error('Nothing to export: these pages are empty.')
  const blob = await D.Packer.toBlob(new D.Document({ sections }))
  return new Uint8Array(await blob.arrayBuffer())
}

// ---------- PDF → PowerPoint ----------

export async function toSlides(d: Doc, editable: boolean, step: Step) {
  const Pptx = (await import('pptxgenjs')).default
  const p = new Pptx()
  const first = d.pages[0]
  const k = 10 / first.w // inches per point, first page sets the slide size
  p.defineLayout({ name: 'PDF', width: 10, height: first.h * k })
  p.layout = 'PDF'
  const face = { Helvetica: 'Arial', Times: 'Times New Roman', Courier: 'Courier New' }
  for (let i = 0; i < d.pages.length; i++) {
    const s = p.addSlide()
    const pg = d.pages[i]
    const f = Math.min(first.w / pg.w, first.h / pg.h) * k
    const ox = (10 - pg.w * f) / 2, oy = (first.h * k - pg.h * f) / 2
    const img = editable ? await engine.backdrop(d.id, i, 200) : (await engine.pageImage(d.id, i, { dpi: 250, format: 'png', quality: 100 })).bytes
    s.addImage({ data: 'image/png;base64,' + toB64(img), x: ox, y: oy, w: pg.w * f, h: pg.h * f })
    if (editable) for (const l of await engine.lines(d.id, i)) {
      if (!l.horizontal) continue
      s.addText(l.text.trimEnd(), {
        x: ox + l.x0 * f, y: oy + l.y0 * f, w: (l.x1 - l.x0) * f * 1.06 + 0.05, h: (l.y1 - l.y0) * f, margin: 0, wrap: false, valign: 'middle',
        fontSize: Math.max(1, +(l.size * f * 72).toFixed(1)), fontFace: face[l.font], bold: l.bold, italic: l.italic, color: hex(l.color),
      })
    }
    step((i + 1) / d.pages.length)
  }
  return new Uint8Array((await p.write({ outputType: 'arraybuffer' })) as ArrayBuffer)
}
export function toB64(u: Uint8Array) {
  let s = ''
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000))
  return btoa(s)
}

// ---------- PDF → text ----------

export async function toText(d: Doc, kind: 'txt' | 'md', step: Step) {
  const parts: string[] = []
  for (let i = 0; i < d.pages.length; i++) {
    if (kind === 'txt') parts.push((await engine.plainText(d.id, i)).trim())
    else {
      const ls = await engine.lines(d.id, i)
      const sizes = ls.map(l => Math.round(l.size)).sort((a, b) => a - b)
      const body = sizes[sizes.length >> 1] ?? 11
      let out = '', prev: Line | null = null
      for (const l of ls) {
        const t = l.text.trim()
        const level = l.size > body * 1.7 ? '# ' : l.size > body * 1.3 ? '## ' : l.size > body * 1.12 && l.bold ? '### ' : ''
        const bullet = /^[•▪●]\s*/.test(t)
        const s = bullet ? '- ' + t.replace(/^[•▪●]\s*/, '') : t
        out += !prev ? '' : prev.block !== l.block || level ? '\n\n' : bullet ? '\n' : ' '
        out += level + (l.bold && !level ? `**${s}**` : s)
        prev = l
      }
      parts.push(out)
    }
    step((i + 1) / d.pages.length)
  }
  if (!parts.join('').trim()) throw new Error('This PDF has no text; it looks scanned. Run “Make searchable” first.')
  return enc.encode(parts.join(kind === 'txt' ? '\n\n' : '\n\n---\n\n') + '\n')
}

// ---------- OCR ----------

/** Tidies what the recogniser gets systematically wrong, so searching finds the word. */
function tidy(t: string) {
  // Kannada and Telugu: the sign for “m” is read as the digit zero it resembles
  t = t.replace(/(?<=[\u0c85-\u0ccd])\u0ce6/g, '\u0c82').replace(/(?<=[\u0c05-\u0c4d])\u0c66/g, '\u0c02').replace(/[\u200b\u200c\u200e\u200f]+$/, '')
  // PDF stores right-to-left words in the order they appear from the left, and readers turn them round
  return /[\u0590-\u08ff]/.test(t) && !/^[\d\u0660-\u0669\u06f0-\u06f9.,]+$/.test(t) ? [...t].reverse().join('') : t
}

export async function ocr(d: Doc, langs: string[], skipText: boolean, step: Step) {
  const T = await import('tesseract.js')
  const base = new URL('ocr/', document.baseURI).href
  let page = 0
  const total = d.pages.length
  const w = await T.createWorker(langs, 1, {
    workerPath: base + 'worker.min.js', corePath: base + 'core', langPath: base + 'lang', gzip: false, workerBlobURL: false, cacheMethod: 'none',
    logger: m => { if (m.status === 'recognizing text') step((page + m.progress) / total) },
  })
  try {
    const out: { page: number; words: Word[] }[] = []
    let count = 0, skipped = 0
    for (; page < total; page++) {
      if (skipText && (await engine.plainText(d.id, page)).trim().length > 20) { skipped++; continue }
      const pg = d.pages[page]
      const dpi = Math.min(300, (72 * 5000) / Math.max(pg.w, pg.h))
      const img = await engine.pageImage(d.id, page, { dpi, format: 'png', quality: 100 })
      const { data } = await w.recognize(new Blob([img.bytes as BlobPart], { type: 'image/png' }), {}, { blocks: true })
      const k = 72 / img.dpi
      const words: Word[] = []
      for (const b of data.blocks ?? []) for (const p of b.paragraphs) for (const l of p.lines) {
        const { x0: ax, y0: ay, x1: bx, y1: by } = l.baseline
        for (const wd of l.words) {
          if (!wd.text.trim() || wd.confidence < 5) continue
          const t = bx === ax ? 0 : ((wd.bbox.x0 + wd.bbox.x1) / 2 - ax) / (bx - ax)
          words.push({ text: tidy(wd.text), x0: wd.bbox.x0 * k, y0: l.bbox.y0 * k, x1: wd.bbox.x1 * k, y1: l.bbox.y1 * k, base: (ay + (by - ay) * t) * k })
        }
      }
      count += words.length
      out.push({ page, words })
    }
    if (!count) {
      if (skipped) throw new Error('Every page already has text you can select. Turn off “Skip pages that already have text” to read them again.')
      throw new Error('No readable words were found on these pages.')
    }
    const font = new Uint8Array(await (await fetch(base + 'pdf.ttf')).arrayBuffer())
    return { bytes: await engine.addTextLayer(d.id, out, font), note: `${count.toLocaleString()} words found. The pages look exactly the same, and now you can search and copy.` }
  } finally { await w.terminate() }
}

// ---------- images ----------

function jpegInfo(b: Uint8Array) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  let orient = 1, dpi = 0
  for (let i = 2; i + 4 < b.length && b[i] === 0xff; ) {
    const m = b[i + 1], len = v.getUint16(i + 2)
    if (m === 0xda) break
    if (m === 0xe0 && b[i + 4] === 0x4a && b[i + 11] === 1) dpi = v.getUint16(i + 12)
    if (m === 0xe1 && v.getUint32(i + 4) === 0x45786966) {
      const t = i + 10, le = v.getUint16(t) === 0x4949
      const ifd = t + v.getUint32(t + 4, le)
      const n = v.getUint16(ifd, le)
      for (let k = 0; k < n; k++) if (v.getUint16(ifd + 2 + k * 12, le) === 0x0112) orient = v.getUint16(ifd + 10 + k * 12, le)
    }
    i += 2 + len
  }
  return { orient, dpi: dpi > 72 ? dpi : undefined }
}

/** JPEG and PNG pass through untouched. Anything else is decoded once, to lossless PNG. */
export async function readImage(name: string, bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) { try { return { bytes, ...jpegInfo(bytes) } } catch { return { bytes, orient: 1 } } }
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return { bytes, orient: 1 }
  let blob: Blob = new Blob([bytes as BlobPart])
  if (/\.hei[cf]$/i.test(name)) blob = (await (await import('heic2any')).default({ blob, toType: 'image/png' })) as Blob
  let bmp: ImageBitmap
  try { bmp = await createImageBitmap(blob) } catch { throw new Error(`${name} isn't an image Quire can read.`) }
  const c = new OffscreenCanvas(bmp.width, bmp.height)
  c.getContext('2d')!.drawImage(bmp, 0, 0)
  bmp.close()
  return { bytes: new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer()), orient: 1 }
}

// ---------- anything → PDF ----------

const A4: platform.Sheet = { w: 595.28, h: 841.89, margin: [48, 48, 48, 48] }
const page = (css: string, body: string) => `<!doctype html><meta charset="utf-8"><style>*{-webkit-print-color-adjust:exact;print-color-adjust:exact}${css}</style>${body}`
const DOC_CSS = `body{font:11pt/1.5 Arial,"Nirmala UI","Noto Sans",sans-serif;color:#111;margin:0}h1{font-size:22pt;line-height:1.2}h2{font-size:16pt}h3{font-size:13pt}h1,h2,h3{break-after:avoid}
img{max-width:100%}pre{background:#f3f4f3;padding:10px;white-space:pre-wrap;font:9.5pt/1.45 Consolas,monospace}code{font-family:Consolas,monospace;font-size:.92em}table{border-collapse:collapse}td,th{border:1px solid #bbb;padding:4px 8px}blockquote{margin-left:0;padding-left:12px;border-left:3px solid #bbb}tr,img,pre{break-inside:avoid}`

export const PRINTABLE = /\.(docx?|rtf|odt|pptx?|odp|xlsx?|xlsm|ods|csv|html?|md|markdown|txt)$/i
const ext = (n: string) => n.split('.').pop()!.toLowerCase()

export async function anyToPdf(name: string, bytes: Uint8Array): Promise<{ bytes: Uint8Array; note: string }> {
  await platform.ready
  const e = ext(name)
  let officeFailed = ''
  if (platform.canOfficePdf(e)) {
    const app = /^(doc|rtf|odt)/.test(e) ? 'Word' : /^(pp|odp)/.test(e) ? 'PowerPoint' : 'Excel'
    try { return { bytes: await platform.officeConvert(bytes, name, 'pdf'), note: `Converted by Microsoft ${app} on this laptop, so fonts and layout match the original.` } } catch (err) {
      // Office can be mid-update, unlicensed or showing a dialog. The built-in converter still works.
      if (!/^(docx|pptx|xlsx|xlsm)$/.test(e)) throw err
      officeFailed = `Microsoft ${app} didn't respond, so Quire converted this itself. Check the layout before you send it.`
    }
  }
  const near = officeFailed || 'Converted on this device. Complex layouts can shift slightly; the Windows app uses Microsoft Office for an exact match.'
  if (e === 'docx') return { bytes: await docxToPdf(bytes), note: near }
  if (e === 'pptx') return { bytes: await pptxToPdf(bytes), note: near }
  if (e === 'xlsx' || e === 'xlsm') return { bytes: await xlsxToPdf(bytes), note: near }
  const text = () => new TextDecoder().decode(bytes)
  if (e === 'csv') return { bytes: await platform.htmlToPdf({ html: page(DOC_CSS, table(parseCsv(text()))) }, A4), note: '' }
  if (/^html?$/.test(e)) return { bytes: await platform.htmlToPdf({ html: text() }, A4), note: '' }
  if (/^(md|markdown)$/.test(e)) {
    const { marked } = await import('marked')
    return { bytes: await platform.htmlToPdf({ html: page(DOC_CSS, await marked.parse(text())) }, A4), note: '' }
  }
  if (e === 'txt') return { bytes: await platform.htmlToPdf({ html: page(DOC_CSS, `<div style="white-space:pre-wrap">${esc(text())}</div>`) }, A4), note: '' }
  throw new Error(`.${e} files need Microsoft Office. Convert this one in the Windows app, or save it as .${e.replace(/^(doc|ppt|xls)$/, '$1x')} first.`)
}

const px = (s: string) => (s.endsWith('pt') ? parseFloat(s) : s.endsWith('px') ? parseFloat(s) * 0.75 : parseFloat(s) || 0)

async function docxToPdf(bytes: Uint8Array) {
  const { renderAsync } = await import('docx-preview')
  const body = document.createElement('div'), style = document.createElement('div')
  await renderAsync(bytes, body, style, { useBase64URL: true, inWrapper: false, breakPages: true, ignoreLastRenderedPageBreak: true, experimental: false, className: 'dx' })
  const secs = [...body.querySelectorAll<HTMLElement>('section.dx')]
  const s = secs[0]?.style
  const sheet: platform.Sheet = s ? { w: px(s.width) || 595, h: px(s.minHeight) || 842, margin: [px(s.paddingTop), px(s.paddingRight), px(s.paddingBottom), px(s.paddingLeft)] } : A4
  secs.forEach((x, i) => {
    // The printer applies the page size and margins, so every page gets them, not just the first
    for (const k of ['width', 'minHeight', 'padding', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'] as const) x.style[k] = ''
    if (i) x.style.breakBefore = 'page'
  })
  return platform.htmlToPdf({ html: page('body{margin:0}section.dx{box-shadow:none!important;margin:0!important}p{orphans:2;widows:2}', style.innerHTML + body.innerHTML) }, sheet)
}

async function pptxToPdf(bytes: Uint8Array) {
  const { init } = await import('pptx-preview')
  const host = document.createElement('div')
  host.style.cssText = 'position:fixed;left:-99999px;top:0;width:960px'
  document.body.append(host)
  try {
    const JSZip = (await import('jszip')).default
    const xml = await (await JSZip.loadAsync(bytes)).file('ppt/presentation.xml')?.async('text')
    const m = xml?.match(/<p:sldSz[^>]*?cx="(\d+)"[^>]*?cy="(\d+)"/)
    const ratio = m ? +m[2] / +m[1] : 9 / 16
    const W = 960, H = Math.round(W * ratio)
    await init(host, { width: W, height: H }).preview(bytes.slice().buffer as ArrayBuffer)
    await new Promise(r => setTimeout(r, 400))
    const slides = [...host.querySelectorAll<HTMLElement>('.pptx-preview-slide-wrapper')]
    if (!slides.length) throw new Error('No slides were found in this file.')
    for (const c of host.querySelectorAll('canvas')) { const i = new Image(); i.src = c.toDataURL(); i.style.cssText = c.style.cssText; c.replaceWith(i) }
    for (const i of host.querySelectorAll<HTMLElement>('*')) {
      // Blob addresses don't survive the trip to the print engine
      for (const [get, set] of [[() => (i as HTMLImageElement).src, (v: string) => { (i as HTMLImageElement).src = v }], [() => i.style.backgroundImage, (v: string) => { i.style.backgroundImage = `url(${v})` }]] as const) {
        const u = get()?.match?.(/blob:[^"')]+/)?.[0]
        if (u) set(await dataUrl(await (await fetch(u)).blob()))
      }
    }
    slides.forEach((s, i) => { s.style.margin = '0'; s.style.breakAfter = i < slides.length - 1 ? 'page' : 'auto'; s.style.overflow = 'hidden' })
    return await platform.htmlToPdf({ html: page('body{margin:0}', slides.map(s => s.outerHTML).join('')) }, { w: W * 0.75, h: H * 0.75 + 0.5, margin: [0, 0, 0, 0] })
  } finally { host.remove() }
}
const dataUrl = (b: Blob) => new Promise<string>(r => { const f = new FileReader(); f.onload = () => r(f.result as string); f.readAsDataURL(b) })

async function xlsxToPdf(bytes: Uint8Array) {
  const { Workbook } = (await import('exceljs')).default
  const wb = new Workbook()
  await wb.xlsx.load(bytes.slice().buffer as ArrayBuffer)
  let html = '', widest = 0
  wb.eachSheet(ws => {
    if (ws.state !== 'visible' || !ws.actualRowCount) return
    const n = ws.actualColumnCount
    const cols = Array.from({ length: Math.max(n, ws.columnCount) }, (_, i) => (ws.getColumn(i + 1).width ?? 9) * 7 + 5)
    widest = Math.max(widest, cols.reduce((a, b) => a + b, 0))
    html += `<h3>${esc(ws.name)}</h3><table><colgroup>${cols.map(c => `<col style="width:${c}px">`).join('')}</colgroup>`
    ws.eachRow({ includeEmpty: true }, row => {
      html += '<tr>'
      for (let c = 1; c <= cols.length; c++) {
        const cell = row.getCell(c)
        if (cell.isMerged && cell.master !== cell) continue
        let rs = 1, cs = 1
        if (cell.isMerged) {
          while (c + cs <= cols.length && row.getCell(c + cs).master === cell) cs++
          while (row.number + rs <= ws.rowCount && ws.getRow(row.number + rs).getCell(c).master === cell) rs++
        }
        const f = cell.font, fg = cell.fill?.type === 'pattern' ? cell.fill.fgColor?.argb : undefined
        const right = typeof (cell.result ?? cell.value) === 'number'
        const st = [f?.bold && 'font-weight:700', f?.italic && 'font-style:italic', f?.color?.argb && `color:#${f.color.argb.slice(-6)}`, f?.size && `font-size:${f.size}pt`, fg && `background:#${fg.slice(-6)}`, right && 'white-space:nowrap',
          `text-align:${cell.alignment?.horizontal && /left|right|center/.test(cell.alignment.horizontal) ? cell.alignment.horizontal : right ? 'right' : 'left'}`].filter(Boolean).join(';')
        html += `<td style="${st}"${cs > 1 ? ` colspan=${cs}` : ''}${rs > 1 ? ` rowspan=${rs}` : ''}>${esc(cellText(cell))}</td>`
      }
      html += '</tr>'
    })
    html += '</table>'
  })
  if (!html) throw new Error('This workbook has no visible data.')
  const wide = widest * 0.75 > 500
  const w = wide ? 841.89 : 595.28, h = wide ? 595.28 : 841.89
  const zoom = Math.min(1, (w - 60) / (widest * 0.75))
  return platform.htmlToPdf({ html: page(`body{font:10pt Calibri,Arial,sans-serif;margin:0;zoom:${zoom.toFixed(3)}}table{border-collapse:collapse;table-layout:fixed;margin-bottom:18px}td{border:1px solid #d5d8d6;padding:2px 4px;overflow-wrap:anywhere;vertical-align:bottom}tr{break-inside:avoid}h3{break-after:avoid;margin:0 0 6px}`, html) }, { w, h, margin: [30, 30, 30, 30] })
}
function cellText(c: import('exceljs').Cell) {
  const v = c.result ?? c.value
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  if (typeof v === 'number') {
    const f = c.numFmt ?? ''
    const dp = f.match(/0\.(0+)/)?.[1].length
    if (f.includes('%')) return (v * 100).toFixed(dp ?? 0) + '%'
    const sym = f.match(/[₹$€£]/)?.[0] ?? ''
    return sym + (f.includes(',') ? v.toLocaleString('en-IN', { minimumFractionDigits: dp ?? 0, maximumFractionDigits: dp ?? 2 }) : dp !== undefined ? v.toFixed(dp) : String(+v.toPrecision(12)))
  }
  return c.text ?? ''
}
function parseCsv(s: string) {
  const rows: string[][] = [[]]
  let cur = '', q = false
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cur += '"'; i++ } else q = false } else cur += c }
    else if (c === '"') q = true
    else if (c === ',') { rows[rows.length - 1].push(cur); cur = '' }
    else if (c === '\n') { rows[rows.length - 1].push(cur.replace(/\r$/, '')); cur = ''; rows.push([]) }
    else cur += c
  }
  if (cur || rows[rows.length - 1].length) rows[rows.length - 1].push(cur)
  return rows.filter(r => r.length)
}
const table = (r: string[][]) => '<table>' + r.map((x, i) => '<tr>' + x.map(c => (i ? `<td>${esc(c)}</td>` : `<th>${esc(c)}</th>`)).join('') + '</tr>').join('') + '</table>'

export async function zip(files: platform.OutFile[]) {
  const Z = (await import('jszip')).default
  const z = new Z()
  files.forEach(f => z.file(f.name, f.bytes))
  return z.generateAsync({ type: 'uint8array', compression: 'STORE' })
}
export type { Picture }
