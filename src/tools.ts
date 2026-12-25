import type { LucideIcon } from 'lucide-react'
import {
  Combine, Scissors, LayoutGrid, FileOutput, FileX2, RotateCw, Crop, Grid2x2, BookOpen, Scaling, Shrink, Wrench, ScanText, Contrast, Layers2,
  Images, ScanLine, FileText, Presentation, Sheet, Globe, FileCode2, FileImage, FileType2, Table2, MonitorPlay, TextQuote, ImageDown,
  PenLine, Signature, ClipboardPen, Stamp, Hash, PanelTop, Lock, LockOpen, EyeOff, ShieldCheck, Tags, BookOpenText, GitCompareArrows,
  ListTree, SquarePen, BadgeCheck, Archive, Aperture, Workflow, FolderCog, Wifi, Link2 } from 'lucide-react'
import { engine } from './engine/client'
import type { Mark, PageRef, RGB, FontId } from './engine/core'
import * as convert from './convert'
import * as platform from './platform'
import { sign, type CertFile } from './sign'
import { type Doc, type Out, engineCanConvert, parsePages, size, stem } from './store'

export type Vals = Record<string, any>
export type Opt = { key: string; label: string; help?: string; when?: (v: Vals) => boolean } & (
  | { type: 'choice'; def: string; items: [value: string, label: string, hint?: string][]; look?: 'cards' }
  | { type: 'text' | 'password'; def: string; placeholder?: string }
  | { type: 'number'; def: number; min: number; max: number; step?: number; unit?: string }
  | { type: 'range'; def: number; min: number; max: number; step?: number; unit?: string }
  | { type: 'toggle'; def: boolean }
  | { type: 'color'; def: string }
  | { type: 'image'; def: null }
  | { type: 'multi'; def: string[]; items: [value: string, label: string][] }
  | { type: 'cert'; def: null }
  | { type: 'position'; def: string }
)
export type Space = 'files' | 'pages' | 'editor' | 'crop' | 'form' | 'compare' | 'scan' | 'read' | 'preview' | 'web' | 'toc' | 'maker' | 'flow' | 'batch' | 'link' | 'share'
export type Ctx = { docs: Doc[]; v: Vals; step: (n: number) => void; items: PageRef[]; picked: number[] }
export type Tool = {
  id: string; name: string; hint: string; icon: LucideIcon; group: string; words?: string
  accept: 'pdf' | 'image' | 'print' | 'any' | 'none'; min?: number; max?: number; space?: Space; verb: string
  opts?: Opt[]; marks?: (v: Vals, d: Doc, page: number) => Mark[]; run?: (c: Ctx) => Promise<Out[]>
}

export const rgb = (h: string): RGB => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255) as RGB
const PAPER: Record<string, [number, number]> = { a4: [595.28, 841.89], letter: [612, 792], legal: [612, 1008], a3: [841.89, 1190.55], a5: [419.53, 595.28] }
const paperItems: [string, string][] = [['a4', 'A4'], ['letter', 'Letter'], ['legal', 'Legal'], ['a3', 'A3'], ['a5', 'A5']]
const each = async (c: Ctx, fn: (d: Doc) => Promise<Uint8Array | { bytes: Uint8Array; note?: string }>, suffix: string, ext = 'pdf'): Promise<Out[]> => {
  const out: Out[] = []
  for (const d of c.docs) {
    const r = await fn(d)
    const o = r instanceof Uint8Array ? { bytes: r } : r
    out.push({ name: `${stem(d.name)}${suffix}.${ext}`, from: d.bytes.length, password: d.password, ...o })
  }
  return out
}
const pagesOpt: Opt = { key: 'pages', type: 'text', label: 'Pages', def: '', placeholder: 'All pages', help: 'For example 1-3, 5, 8-' }
const fontOpt: Opt = { key: 'font', type: 'choice', label: 'Typeface', def: 'Helvetica', items: [['Helvetica', 'Sans'], ['Times', 'Serif'], ['Courier', 'Mono']] }

export async function toPdf(d: Doc): Promise<{ bytes: Uint8Array; note: string }> {
  if (d.kind === 'image') return { bytes: await engine.imagesToPdf([await convert.readImage(d.name, d.bytes)], { paper: null, margin: 0, orientation: 'auto' }), note: '' }
  if (engineCanConvert(d.name)) return { bytes: await engine.convertToPdf(d.id), note: '' }
  return convert.anyToPdf(d.name, d.bytes)
}
/** Version 1.0 remembered this as text. */
const LANG: Opt = { key: 'lang', type: 'multi', label: 'Languages', def: ['eng'], help: 'Pick every language on the page. Fewer is faster and more accurate.', items: [['eng', 'English'], ['hin', 'Hindi'], ['mar', 'Marathi'], ['ben', 'Bengali'], ['tam', 'Tamil'], ['tel', 'Telugu'], ['guj', 'Gujarati'], ['kan', 'Kannada'], ['pan', 'Punjabi'], ['urd', 'Urdu']] }
const langs = (x: string | string[]) => { const l = Array.isArray(x) ? x : x.split('+'); if (!l.length) throw new Error('Pick at least one language.'); return l }
const officeRun = (c: Ctx) => each(c, toPdf, '')

function placed(d: Doc, page: number, text: string, at: string, sz: number, margin: number, widthOf: number): [number, number] {
  const { w, h } = d.pages[page]
  const [v, hz] = [at[0], at[1]]
  return [hz === 'l' ? margin : hz === 'r' ? w - margin - widthOf : (w - widthOf) / 2, v === 't' ? margin + sz * 0.8 : v === 'b' ? h - margin : h / 2 + sz * 0.35]
}
// Width estimate good enough for alignment; measured with the same metrics the PDF fonts use
const cv = document.createElement('canvas').getContext('2d')!
export const measure = (t: string, s: number, f: FontId, b?: boolean, i?: boolean) => {
  cv.font = `${i ? 'italic ' : ''}${b ? 700 : 400} 100px ${f === 'Times' ? '"Times New Roman",Tinos,serif' : f === 'Courier' ? '"Courier New",monospace' : 'Arial,Arimo,Helvetica,sans-serif'}`
  return (cv.measureText(t).width * s) / 100
}

function numberMarks(v: Vals, d: Doc, page: number): Mark[] {
  let list: number[]
  try { list = parsePages(v.pages, d.pages.length) } catch { return [] }
  const k = list.indexOf(page)
  if (k < 0) return []
  const n = k + v.start, total = v.start + list.length - 1
  const text = { n: `${n}`, page: `Page ${n}`, of: `${n} / ${total}`, pageof: `Page ${n} of ${total}` }[v.style as string]!
  let at = v.at as string
  if (v.mirror && page % 2) at = at.replace(/[lr]$/, x => (x === 'l' ? 'r' : 'l'))
  const [x, y] = placed(d, page, text, at, v.size, v.margin, measure(text, v.size, v.font, v.bold))
  return [{ page, type: 'text', text, x, y, size: v.size, font: v.font, bold: v.bold, color: rgb(v.color) }]
}
function headMarks(v: Vals, d: Doc, page: number): Mark[] {
  if (v.skip && page === 0) return []
  const out: Mark[] = []
  const today = new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })
  for (const [key, at] of [['tl', 'tl'], ['tc', 'tc'], ['tr', 'tr'], ['bl', 'bl'], ['bc', 'bc'], ['br', 'br']]) {
    const t = String(v[key] ?? '').replace(/\{page\}/gi, String(page + 1)).replace(/\{pages\}/gi, String(d.pages.length)).replace(/\{date\}/gi, today).replace(/\{file\}/gi, stem(d.name))
    if (!t.trim()) continue
    const [x, y] = placed(d, page, t, at, v.size, v.margin, measure(t, v.size, v.font))
    out.push({ page, type: 'text', text: t, x, y, size: v.size, font: v.font, color: rgb(v.color) })
  }
  return out
}
function waterMarks(v: Vals, d: Doc, page: number): Mark[] {
  try { if (!parsePages(v.pages, d.pages.length).includes(page)) return [] } catch { return [] }
  const { w: W, h: H } = d.pages[page]
  const out: Mark[] = []
  const common = { page, opacity: v.opacity / 100, under: v.layer === 'under' }
  const ang = -v.angle, a = (ang * Math.PI) / 180
  const text = v.kind === 'text'
  if (text && !v.text.trim()) return []
  if (!text && !v.image) return []
  const tw = text ? measure(v.text, 1, v.font, v.bold) : 0
  const s = (Math.min(W, H) * v.scale) / 100
  const w = s, size = text ? w / tw : 0, h = text ? size : (s * v.image.h) / v.image.w
  const spots: [number, number][] = []
  if (v.tile) {
    const dx = Math.max(w * 1.25, 40), dy = Math.max(h * 3, w * 0.55, 40)
    for (let y = dy / 2, r = 0; y < H + dy / 2; y += dy, r++) for (let x = (r % 2 ? 0 : dx / 2); x < W + dx / 2; x += dx) spots.push([x, y])
  } else {
    const m = 30, at = v.at as string
    const bw = Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a)), bh = Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a))
    spots.push([at[1] === 'l' ? m + bw / 2 : at[1] === 'r' ? W - m - bw / 2 : W / 2, at[0] === 't' ? m + bh / 2 : at[0] === 'b' ? H - m - bh / 2 : H / 2])
  }
  for (const [x, y] of spots) {
    if (text) out.push({ ...common, type: 'text', text: v.text, size, font: v.font, bold: v.bold, color: rgb(v.color), angle: ang, x: x - (w / 2) * Math.cos(a) - size * 0.35 * Math.sin(a), y: y - (w / 2) * Math.sin(a) + size * 0.35 * Math.cos(a) })
    else out.push({ ...common, type: 'image', image: v.image.bytes, x: x - w / 2, y: y - h / 2, w, h, angle: ang })
  }
  return out
}
const markRun = (fn: (v: Vals, d: Doc, p: number) => Mark[], suffix: string) => (c: Ctx) =>
  each(c, d => {
    if (c.v.pages) parsePages(c.v.pages, d.pages.length)
    const marks = d.pages.flatMap((_, i) => fn(c.v, d, i))
    if (!marks.length) throw new Error('There is nothing to add yet. Fill in the options first.')
    return engine.edit(d.id, marks)
  }, suffix)

/** Where the signature box goes, and what it says. */
function certBox(v: Vals, d: Doc): { page: number; box: [number, number, number, number] } {
  const page = v.page === 'first' ? 0 : d.pages.length - 1, { w: W, h: H } = d.pages[page], w = Math.min(210, W * 0.6), h = 54, m = 34, at = v.at as string
  const x = at[1] === 'l' ? m : at[1] === 'r' ? W - m - w : (W - w) / 2, y = at[0] === 't' ? m : at[0] === 'b' ? H - m - h : (H - h) / 2
  return { page, box: [x, y, x + w, y + h] }
}
function certMarks(v: Vals, d: Doc, page: number, owner?: string): Mark[] {
  const p = certBox(v, d), [x, y, x1, y1] = p.box
  if (!v.show || p.page !== page) return []
  const line = (text: string, dy: number, size: number, bold = false): Mark => ({ page, type: 'text', text, x: x + 12, y: y + dy, size: Math.min(size, (size * (x1 - x - 20)) / Math.max(1, measure(text, size, 'Helvetica', bold))), font: 'Helvetica', bold, color: [0.06, 0.15, 0.12] })
  return [
    { page, type: 'rect', x, y, w: x1 - x, h: y1 - y, fill: [0.95, 0.98, 0.96], stroke: [0.055, 0.353, 0.29], width: 0.8 }, { page, type: 'rect', x, y, w: 4, h: y1 - y, fill: [0.055, 0.353, 0.29], width: 0 },
    line('Digitally signed by', 15, 8), line(owner ?? (v.cert as CertFile | null)?.owner ?? 'Name on your certificate', 30, 12.5, true),
    line(new Date().toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) + (v.reason.trim() ? ', ' + v.reason.trim() : ''), 44, 8),
  ]
}

export const GROUPS = ['Save time', 'Arrange pages', 'Write and sign', 'Read and study', 'Shrink and fix', 'Turn into PDF', 'Get out of PDF', 'Protect'] as const
/** Each group has its own colour, so a tool can be found by eye. */
export const HUE: Record<string, string> = { 'Save time': 'magenta', 'Arrange pages': 'green', 'Write and sign': 'ink', 'Read and study': 'olive', 'Shrink and fix': 'amber', 'Turn into PDF': 'sky', 'Get out of PDF': 'violet', Protect: 'red' }

export const TOOLS: Tool[] = [
  // ---- Save time ----
  { id: 'flow', name: 'Workflows', hint: 'Run several tools in one go', icon: Workflow, group: 'Save time', words: 'chain automate steps recipe macro one tap', accept: 'any', space: 'flow', verb: 'Run workflow' },
  ...(platform.kind === 'windows' ? [{ id: 'batch', name: 'Whole folder', hint: 'Run a tool on every PDF in a folder', icon: FolderCog, group: 'Save time', words: 'batch bulk many directory', accept: 'none', space: 'batch', verb: 'Run on this folder' } as Tool] : []),
  { id: 'share', name: 'Share a link', hint: 'Let others view, comment or sign online', icon: Link2, group: 'Save time', words: 'send url online host upload password expiry view only download', accept: 'pdf', max: 1, space: 'share', verb: '' },
  { id: 'link', name: 'Phone and laptop', hint: 'Send files over your own Wi-Fi', icon: Wifi, group: 'Save time', words: 'transfer share qr wifi send mobile', accept: 'none', space: 'link', verb: '' },
  // ---- Arrange ----
  {
    id: 'merge', name: 'Merge', hint: 'Join several files into one PDF', icon: Combine, group: 'Arrange pages', words: 'combine join', accept: 'pdf', min: 2, verb: 'Merge files',
    opts: [{ key: 'marks', type: 'toggle', label: 'Bookmark each file', def: true, help: 'Adds a jump link to the start of every file' }, { key: 'even', type: 'toggle', label: 'Start each file on a right-hand page', def: false, help: 'Adds a blank page where needed, for two-sided printing' }],
    run: async ({ docs, v }) => {
      const items: PageRef[] = []
      docs.forEach((d, k) => {
        d.pages.forEach((_, page) => items.push({ id: d.id, page }))
        const l = d.pages[d.pages.length - 1]
        if (v.even && items.length % 2 && k < docs.length - 1) items.push({ blank: true, w: l.w, h: l.h })
      })
      return [{ name: stem(docs[0].name) + ' merged.pdf', bytes: await engine.assemble(items, v.marks ? { bookmarks: docs.map(d => ({ title: stem(d.name), id: d.id })) } : {}), from: docs.reduce((s, d) => s + d.bytes.length, 0), note: `${docs.length} files, ${items.length} pages. Nothing was recompressed.${docs.some(d => d.encrypted) ? ' The merged file has no password; add one with “Add password”.' : ''}`, password: '' }]
    },
  },
  {
    id: 'split', name: 'Split', hint: 'Cut one PDF into several', icon: Scissors, group: 'Arrange pages', words: 'separate divide', accept: 'pdf', max: 1, verb: 'Split PDF',
    opts: [
      { key: 'by', type: 'choice', label: 'Split', def: 'every', items: [['every', 'Every few pages'], ['ranges', 'By ranges'], ['size', 'By file size']] },
      { key: 'n', type: 'number', label: 'Pages in each file', def: 1, min: 1, max: 9999, when: v => v.by === 'every' },
      { key: 'ranges', type: 'text', label: 'Ranges', def: '', placeholder: '1-3, 4-6, 7-', help: 'Each range between commas becomes its own file', when: v => v.by === 'ranges' },
      { key: 'mb', type: 'number', label: 'Largest file', def: 10, min: 0.1, max: 2000, step: 0.1, unit: 'MB', when: v => v.by === 'size' },
    ],
    run: async ({ docs: [d], v, step }) => {
      const total = d.pages.length
      const make = (g: number[]) => engine.assemble(g.map(page => ({ id: d.id, page })))
      const label = (g: number[]) => `${stem(d.name)} p${g[0] + 1}${g.length > 1 ? '-' + (g[g.length - 1] + 1) : ''}.pdf`
      const out: Out[] = []
      if (v.by === 'size') {
        const cap = v.mb * 1048576
        for (let i = 0; i < total; ) {
          // Largest run of pages that fits, by bisection
          let lo = 1, hi = total - i, best = await make([i])
          let n = 1
          while (lo < hi) {
            const mid = (lo + hi + 1) >> 1
            const b = await make(Array.from({ length: mid }, (_, k) => i + k))
            if (b.length <= cap) { lo = mid; n = mid; best = b } else hi = mid - 1
          }
          out.push({ name: label(Array.from({ length: n }, (_, k) => i + k)), bytes: best, note: best.length > cap ? 'This single page is larger than the limit.' : undefined })
          i += n
          step(i / total)
        }
        return out
      }
      const groups = v.by === 'every'
        ? Array.from({ length: Math.ceil(total / v.n) }, (_, i) => Array.from({ length: Math.min(v.n, total - i * v.n) }, (_, k) => i * v.n + k))
        : String(v.ranges).split(',').filter(s => s.trim()).map(s => parsePages(s, total))
      if (!groups.length) throw new Error('Write at least one range, like 1-3, 4-6')
      for (const g of groups) { out.push({ name: label(g), bytes: await make(g) }); step(out.length / groups.length) }
      return out
    },
  },
  {
    id: 'organise', name: 'Organise', hint: 'Drag, turn, copy, delete and add pages', icon: LayoutGrid, group: 'Arrange pages', words: 'reorder sort rearrange insert blank organize', accept: 'pdf', space: 'pages', verb: 'Save new order',
    run: async ({ items, docs }) => [{ name: stem(docs[0].name) + ' organised.pdf', bytes: await engine.assemble(items), from: docs.reduce((s, d) => s + d.bytes.length, 0) }],
  },
  {
    id: 'extract', name: 'Extract pages', hint: 'Keep only the pages you pick', icon: FileOutput, group: 'Arrange pages', words: 'pick select', accept: 'pdf', max: 1, space: 'pages', verb: 'Extract pages',
    opts: [{ key: 'apart', type: 'toggle', label: 'One file per page', def: false }],
    run: async ({ docs: [d], items, picked, v, step }) => {
      if (!picked.length) throw new Error('Tap the pages you want to keep first.')
      const sel = picked.map(i => items[i])
      if (!v.apart) return [{ name: stem(d.name) + ' extract.pdf', bytes: await engine.assemble(sel), from: d.bytes.length }]
      const out: Out[] = []
      for (const s of sel) { out.push({ name: `${stem(d.name)} p${'page' in s ? s.page + 1 : out.length + 1}.pdf`, bytes: await engine.assemble([s]) }); step(out.length / sel.length) }
      return out
    },
  },
  {
    id: 'remove', name: 'Remove pages', hint: 'Delete the pages you pick', icon: FileX2, group: 'Arrange pages', words: 'delete', accept: 'pdf', max: 1, space: 'pages', verb: 'Remove pages',
    run: async ({ docs: [d], items, picked }) => {
      if (!picked.length) throw new Error('Tap the pages you want to remove first.')
      return [{ name: stem(d.name) + ' trimmed.pdf', bytes: await engine.assemble(items.filter((_, i) => !picked.includes(i))), from: d.bytes.length }]
    },
  },
  {
    id: 'rotate', name: 'Rotate', hint: 'Turn some or all pages', icon: RotateCw, group: 'Arrange pages', words: 'turn', accept: 'pdf', space: 'pages', verb: 'Save rotation',
    run: async ({ items, docs }) => [{ name: stem(docs[0].name) + ' rotated.pdf', bytes: await engine.assemble(items), from: docs.reduce((s, d) => s + d.bytes.length, 0) }],
  },
  { id: 'crop', name: 'Crop', hint: 'Trim margins off pages', icon: Crop, group: 'Arrange pages', words: 'trim margins', accept: 'pdf', max: 1, space: 'crop', verb: 'Crop pages', opts: [pagesOpt] },
  {
    id: 'nup', name: 'Pages per sheet', hint: 'Fit 2 to 16 pages on each sheet', icon: Grid2x2, group: 'Arrange pages', words: 'n-up nup print handout slides notes', accept: 'pdf', verb: 'Lay out sheets',
    opts: [
      { key: 'per', type: 'choice', label: 'Pages on each sheet', def: '4', items: [['2', '2'], ['4', '4'], ['6', '6'], ['8', '8'], ['9', '9'], ['16', '16']] },
      { key: 'paper', type: 'choice', label: 'Paper', def: 'a4', items: paperItems },
      { key: 'dir', type: 'choice', label: 'Direction', def: 'auto', items: [['auto', 'Best fit'], ['portrait', 'Portrait'], ['landscape', 'Landscape']] },
      { key: 'gap', type: 'range', label: 'Gap', def: 12, min: 0, max: 48, unit: 'pt' }, { key: 'border', type: 'toggle', label: 'Outline each page', def: true },
    ],
    run: c => each(c, d => engine.nup(d.id, { per: +c.v.per, paper: PAPER[c.v.paper], landscape: c.v.dir, gap: c.v.gap, border: c.v.border, booklet: false }), ' ' + c.v.per + '-up'),
  },
  {
    id: 'booklet', name: 'Booklet', hint: 'Print, fold and staple', icon: BookOpen, group: 'Arrange pages', words: 'fold imposition', accept: 'pdf', verb: 'Make booklet',
    opts: [{ key: 'paper', type: 'choice', label: 'Paper', def: 'a4', items: paperItems }, { key: 'gap', type: 'range', label: 'Margin', def: 14, min: 0, max: 48, unit: 'pt' }],
    run: c => each(c, async d => ({ bytes: await engine.nup(d.id, { per: 2, paper: PAPER[c.v.paper], landscape: 'landscape', gap: c.v.gap, border: false, booklet: true }), note: 'Print on both sides, flipping on the short edge, then fold down the middle.' }), ' booklet'),
  },
  {
    id: 'resize', name: 'Change page size', hint: 'Fit every page to A4, Letter…', icon: Scaling, group: 'Arrange pages', words: 'a4 letter scale paper', accept: 'pdf', verb: 'Change page size',
    opts: [{ key: 'paper', type: 'choice', label: 'New size', def: 'a4', items: paperItems }, { key: 'margin', type: 'range', label: 'Margin', def: 0, min: 0, max: 72, unit: 'pt' }],
    run: c => each(c, d => engine.resize(d.id, { paper: PAPER[c.v.paper], margin: c.v.margin }), ' ' + c.v.paper.toUpperCase()),
  },
  // ---- Write and sign ----
  { id: 'edit', name: 'Edit PDF', hint: 'Change text, add images, draw, highlight', icon: PenLine, group: 'Write and sign', words: 'annotate write text highlight draw shapes erase', accept: 'pdf', max: 1, space: 'editor', verb: 'Save edits' },
  { id: 'sign', name: 'Sign', hint: 'Draw, type or import your signature', icon: Signature, group: 'Write and sign', words: 'signature initials', accept: 'pdf', max: 1, space: 'editor', verb: 'Save signed PDF' },
  { id: 'form', name: 'Fill in a form', hint: 'Type into form fields', icon: ClipboardPen, group: 'Write and sign', words: 'fields checkbox', accept: 'pdf', max: 1, space: 'form', verb: 'Save form', opts: [{ key: 'flat', type: 'toggle', label: 'Lock the answers in', def: false, help: 'Fields become ordinary text that can\'t be changed' }] },
  {
    id: 'watermark', name: 'Watermark', hint: 'Stamp text or a logo across pages', icon: Stamp, group: 'Write and sign', words: 'logo stamp draft confidential', accept: 'pdf', space: 'preview', verb: 'Add watermark', marks: waterMarks,
    opts: [
      { key: 'kind', type: 'choice', label: 'Stamp', def: 'text', items: [['text', 'Text'], ['image', 'Image']] },
      { key: 'text', type: 'text', label: 'Text', def: 'DRAFT', when: v => v.kind === 'text' }, { key: 'image', type: 'image', label: 'Image', def: null, when: v => v.kind === 'image' },
      { ...fontOpt, when: v => v.kind === 'text' } as Opt, { key: 'bold', type: 'toggle', label: 'Bold', def: true, when: v => v.kind === 'text' }, { key: 'color', type: 'color', label: 'Colour', def: '#c8372d', when: v => v.kind === 'text' },
      { key: 'scale', type: 'range', label: 'Width', def: 60, min: 5, max: 120, unit: '%' }, { key: 'opacity', type: 'range', label: 'Opacity', def: 25, min: 5, max: 100, unit: '%' }, { key: 'angle', type: 'range', label: 'Angle', def: 45, min: -90, max: 90, unit: '°' },
      { key: 'tile', type: 'toggle', label: 'Repeat across the page', def: false }, { key: 'at', type: 'position', label: 'Position', def: 'mc', when: v => !v.tile },
      { key: 'layer', type: 'choice', label: 'Place', def: 'over', items: [['over', 'Over the page'], ['under', 'Under the page']] }, pagesOpt,
    ],
    run: markRun(waterMarks, ' watermarked'),
  },
  {
    id: 'numbers', name: 'Page numbers', hint: 'Number pages your way', icon: Hash, group: 'Write and sign', words: 'numbering bates', accept: 'pdf', space: 'preview', verb: 'Add page numbers', marks: numberMarks,
    opts: [
      { key: 'style', type: 'choice', label: 'Style', def: 'n', items: [['n', '1'], ['page', 'Page 1'], ['of', '1 / 9'], ['pageof', 'Page 1 of 9']] },
      { key: 'at', type: 'position', label: 'Position', def: 'bc' }, { key: 'start', type: 'number', label: 'Start at', def: 1, min: 0, max: 99999 },
      { key: 'size', type: 'range', label: 'Size', def: 11, min: 6, max: 36, unit: 'pt' }, { key: 'margin', type: 'range', label: 'Distance from edge', def: 28, min: 8, max: 120, unit: 'pt' }, fontOpt,
      { key: 'bold', type: 'toggle', label: 'Bold', def: false }, { key: 'color', type: 'color', label: 'Colour', def: '#111111' }, { key: 'mirror', type: 'toggle', label: 'Swap sides on even pages', def: false }, pagesOpt,
    ],
    run: markRun(numberMarks, ' numbered'),
  },
  {
    id: 'header', name: 'Header and footer', hint: 'Add a title, date or file name', icon: PanelTop, group: 'Write and sign', words: 'title date', accept: 'pdf', space: 'preview', verb: 'Add header and footer', marks: headMarks,
    opts: [
      ...([['tl', 'Top left'], ['tc', 'Top centre'], ['tr', 'Top right'], ['bl', 'Bottom left'], ['bc', 'Bottom centre'], ['br', 'Bottom right']] as const).map(([key, label], i): Opt => ({ key, type: 'text', label, def: '', placeholder: i === 0 ? '{file}' : i === 2 ? '{date}' : i === 4 ? '{page} of {pages}' : '', help: i === 5 ? 'Use {page}, {pages}, {date} and {file} to fill in details' : undefined })),
      { key: 'size', type: 'range', label: 'Size', def: 9, min: 6, max: 24, unit: 'pt' }, { key: 'margin', type: 'range', label: 'Distance from edge', def: 28, min: 8, max: 120, unit: 'pt' }, fontOpt, { key: 'color', type: 'color', label: 'Colour', def: '#444444' }, { key: 'skip', type: 'toggle', label: 'Skip the first page', def: false },
    ],
    run: markRun(headMarks, ' titled'),
  },
  { id: 'maker', name: 'Create a form', hint: 'Add boxes people can fill in', icon: SquarePen, group: 'Write and sign', words: 'fillable fields text box checkbox dropdown tick', accept: 'pdf', max: 1, space: 'maker', verb: 'Save form' },
  {
    id: 'certify', name: 'Sign with a certificate', hint: 'Lets others check nothing has changed', icon: BadgeCheck, group: 'Write and sign', words: 'digital signature p12 pfx dsc verify pki', accept: 'pdf', max: 1, space: 'preview', verb: 'Sign PDF', marks: (v, d, p) => certMarks(v, d, p),
    opts: [
      { key: 'cert', type: 'cert', label: 'Certificate', def: null }, { key: 'pw', type: 'password', label: 'Certificate password', def: '', when: v => !!v.cert && !v.cert.password },
      { key: 'show', type: 'toggle', label: 'Show the signature on the page', def: true }, { key: 'page', type: 'choice', label: 'On', def: 'last', items: [['first', 'First page'], ['last', 'Last page']], when: v => v.show }, { key: 'at', type: 'position', label: 'Position', def: 'br', when: v => v.show },
      { key: 'reason', type: 'text', label: 'Reason', def: '', placeholder: 'Optional, like “I approve this”' },
    ],
    run: async ({ docs: [d], v }) => {
      if (!v.cert) throw new Error('Choose a certificate first, or make your own.')
      const r = await sign(d, v.cert, v.cert.password ?? v.pw, { ...certBox(v, d), ...(v.show ? {} : { box: null }), marks: o => certMarks(v, d, certBox(v, d).page, o), reason: v.reason })
      return [{ name: stem(d.name) + ' certified.pdf', bytes: r.bytes, note: `Signed by ${r.owner}. Sign last: any later change breaks the signature.${r.selfMade ? ' Because you made this certificate yourself, PDF readers will say the file is unchanged but that they don\'t know the signer.' : ''}` }]
    },
  },
  // ---- Shrink and fix ----
  {
    id: 'compress', name: 'Compress', hint: 'Make the file smaller', icon: Shrink, group: 'Shrink and fix', words: 'reduce size smaller mb kb', accept: 'pdf', verb: 'Compress',
    opts: [
      { key: 'level', type: 'choice', look: 'cards', label: 'How much', def: 'lossless', items: [['lossless', 'No quality loss', 'Repacks the file. Every pixel stays the same.'], ['balanced', 'Balanced', 'Photos up to 200 dpi. Hard to tell apart.'], ['small', 'Smallest', 'Photos at 120 dpi. Fine for screens and email.'], ['target', 'Fit a size limit', 'Gives up only as much quality as it has to.']] },
      { key: 'mb', type: 'number', label: 'Size limit', def: 2, min: 0.05, max: 500, step: 0.05, unit: 'MB', when: v => v.level === 'target' },
      { key: 'strip', type: 'toggle', label: 'Remove title, author and other details', def: false },
    ],
    run: c => each(c, d => engine.compress(d.id, { level: c.v.level, targetBytes: c.v.mb * 1048576, strip: c.v.strip }), ' small'),
  },
  {
    id: 'ocr', name: 'Make searchable', hint: 'Read text in scans (OCR)', icon: ScanText, group: 'Shrink and fix', words: 'ocr recognise scanned text hindi marathi bengali tamil telugu gujarati kannada punjabi urdu', accept: 'pdf', verb: 'Read the text',
    opts: [LANG, { key: 'skip', type: 'toggle', label: 'Skip pages that already have text', def: true }],
    run: c => each(c, d => convert.ocr(d, langs(c.v.lang), c.v.skip, c.step), ' searchable'),
  },
  { id: 'repair', name: 'Repair', hint: 'Rebuild a damaged file', icon: Wrench, group: 'Shrink and fix', words: 'fix corrupt broken recover', accept: 'pdf', verb: 'Repair', run: c => each(c, d => engine.repair(d.id), ' repaired') },
  { id: 'gray', name: 'Greyscale', hint: 'Remove colour, keep text sharp', icon: Contrast, group: 'Shrink and fix', words: 'black white grayscale colour', accept: 'pdf', verb: 'Make greyscale', run: c => each(c, d => engine.grayscale(d.id), ' grey') },
  { id: 'flatten', name: 'Flatten', hint: 'Fix comments and form answers in place', icon: Layers2, group: 'Shrink and fix', words: 'annotations', accept: 'pdf', verb: 'Flatten', run: c => each(c, d => engine.flatten(d.id), ' flat') },
  {
    id: 'pdfa', name: 'PDF/A for archiving', hint: 'The long-term format some offices ask for', icon: Archive, group: 'Shrink and fix', words: 'pdfa archive iso government college submission thesis', accept: 'pdf', verb: 'Convert to PDF/A',
    run: c => each(c, async d => ({ bytes: await engine.pdfa(d.id, await part('srgb.icc'), await part('ocr/pdf.ttf')), password: '', note: 'Saved as PDF/A-2b. Text stays sharp and searchable. Form answers and comments are now fixed on the page, and any password is gone, because the format doesn\'t allow one.' }), ' PDFA'),
  },
  // ---- Into PDF ----
  {
    id: 'images', name: 'Images to PDF', hint: 'JPG, PNG, WebP or HEIC', icon: Images, group: 'Turn into PDF', words: 'jpg to pdf png photo heic', accept: 'image', verb: 'Make PDF',
    opts: [
      { key: 'paper', type: 'choice', label: 'Page size', def: 'fit', items: [['fit', 'Same as image'], ...paperItems.slice(0, 2)] }, { key: 'dir', type: 'choice', label: 'Direction', def: 'auto', items: [['auto', 'Best fit'], ['portrait', 'Portrait'], ['landscape', 'Landscape']], when: v => v.paper !== 'fit' },
      { key: 'margin', type: 'range', label: 'Margin', def: 0, min: 0, max: 72, unit: 'pt' }, { key: 'apart', type: 'toggle', label: 'One PDF per image', def: false },
    ],
    run: async ({ docs, v, step }) => {
      const imgs = []
      for (const d of docs) { imgs.push(await convert.readImage(d.name, d.bytes)); step((imgs.length / docs.length) * 0.6) }
      const o = { paper: v.paper === 'fit' ? null : PAPER[v.paper], margin: v.margin, orientation: v.dir }
      if (v.apart) return Promise.all(imgs.map(async (im, i) => ({ name: stem(docs[i].name) + '.pdf', bytes: await engine.imagesToPdf([im], o) })))
      return [{ name: stem(docs[0].name) + '.pdf', bytes: await engine.imagesToPdf(imgs, o), note: 'JPGs are stored exactly as they were, with no second compression.' }]
    },
  },
  {
    id: 'scan', name: 'Scan documents', hint: 'Camera or photos into clean scans', icon: ScanLine, group: 'Turn into PDF', words: 'camera scanner photo pdf jpg paper id card receipt aadhaar', accept: 'image', space: 'scan', verb: 'Make scan',
    opts: [{ key: 'as', type: 'choice', label: 'Save as', def: 'pdf', items: [['pdf', 'PDF'], ['jpg', 'JPG images']] }, { key: 'paper', type: 'choice', label: 'Page size', def: 'fit', items: [['fit', 'Same as paper'], ['a4', 'A4'], ['card', 'ID card']], help: 'ID card puts the front and back on one A4 sheet at real size.', when: v => v.as !== 'jpg' }, { key: 'text', type: 'toggle', label: 'Make text searchable', def: false, when: v => v.as !== 'jpg' }, { ...LANG, when: v => v.as !== 'jpg' && v.text }],
  },
  { id: 'word', name: 'Word to PDF', hint: 'DOCX, DOC, RTF or ODT', icon: FileText, group: 'Turn into PDF', words: 'docx doc', accept: 'print', verb: 'Convert to PDF', run: officeRun },
  { id: 'ppt', name: 'PowerPoint to PDF', hint: 'PPTX or PPT slides', icon: Presentation, group: 'Turn into PDF', words: 'pptx slides', accept: 'print', verb: 'Convert to PDF', run: officeRun },
  { id: 'excel', name: 'Excel to PDF', hint: 'XLSX, XLS or CSV', icon: Sheet, group: 'Turn into PDF', words: 'xlsx csv spreadsheet', accept: 'print', verb: 'Convert to PDF', run: officeRun },
  { id: 'web', name: 'Web page to PDF', hint: 'Save any address as a PDF', icon: Globe, group: 'Turn into PDF', words: 'url html site link', accept: 'none', space: 'web', verb: 'Save as PDF', opts: [{ key: 'url', type: 'text', label: 'Address', def: '', placeholder: 'https://', help: 'This is the only tool that goes online' }, { key: 'paper', type: 'choice', label: 'Paper', def: 'a4', items: paperItems.slice(0, 4) }],
    run: async ({ v }) => {
      let url = String(v.url).trim()
      if (!url) throw new Error('Enter the address of the page first.')
      if (!/^https?:\/\//i.test(url)) url = 'https://' + url
      let host: string
      try { host = new URL(url).hostname } catch { throw new Error('That address isn\'t complete. It should look like https://example.com') }
      const [w, h] = PAPER[v.paper]
      return [{ name: host + '.pdf', bytes: await platform.htmlToPdf({ url }, { w, h, margin: [28, 28, 28, 28] }) }]
    } },
  { id: 'text2pdf', name: 'Text or book to PDF', hint: 'HTML, Markdown, TXT or EPUB', icon: FileCode2, group: 'Turn into PDF', words: 'html markdown md txt epub xps', accept: 'print', verb: 'Convert to PDF', run: officeRun },
  // ---- Out of PDF ----
  {
    id: 'toimg', name: 'PDF to images', hint: 'JPG or PNG at the sharpness you choose', icon: FileImage, group: 'Get out of PDF', words: 'pdf to jpg png picture dpi', accept: 'pdf', verb: 'Make images',
    opts: [
      { key: 'format', type: 'choice', label: 'Format', def: 'jpg', items: [['jpg', 'JPG'], ['png', 'PNG, lossless']] }, { key: 'dpi', type: 'choice', label: 'Sharpness', def: '300', items: [['150', '150 dpi'], ['300', '300 dpi'], ['600', '600 dpi']] },
      { key: 'quality', type: 'range', label: 'JPG quality', def: 95, min: 40, max: 100, unit: '%', when: v => v.format === 'jpg' }, { key: 'limit', type: 'toggle', label: 'Limit the size of each image', def: false },
      { key: 'mb', type: 'number', label: 'Largest image', def: 4, min: 0.05, max: 100, step: 0.05, unit: 'MB', help: 'Uses the best quality that fits', when: v => v.limit }, { key: 'gray', type: 'toggle', label: 'Greyscale', def: false }, pagesOpt,
    ],
    run: async ({ docs, v, step }) => {
      const out: Out[] = []
      const jobs = docs.flatMap(d => parsePages(v.pages, d.pages.length).map(p => [d, p] as const))
      for (const [d, p] of jobs) {
        const r = await engine.pageImage(d.id, p, { dpi: +v.dpi, format: v.format, quality: v.quality, gray: v.gray, maxBytes: v.limit ? v.mb * 1048576 : undefined })
        out.push({ name: `${stem(d.name)} p${String(p + 1).padStart(String(d.pages.length).length, '0')}.${v.format}`, bytes: r.bytes, note: `${r.w} × ${r.h} px, ${r.dpi} dpi${v.format === 'jpg' ? `, quality ${r.quality}` : ''}` })
        step(out.length / jobs.length)
      }
      return out
    },
  },
  {
    id: 'portfolio', name: 'Portfolio images', hint: '600 dpi JPGs, each under 4 MB', icon: Aperture, group: 'Get out of PDF', words: 'extract portfolio jpg 600 dpi sheets upload', accept: 'pdf', verb: 'Make images',
    opts: [{ key: 'mb', type: 'number', label: 'Largest image', def: 4, min: 0.2, max: 100, step: 0.1, unit: 'MB', help: 'Every page at 600 dpi, at the best quality that fits' }],
    run: async ({ docs, v, step }) => {
      const out: Out[] = [], total = docs.reduce((n, d) => n + d.pages.length, 0)
      for (const d of docs) for (let p = 0; p < d.pages.length; p++) {
        const r = await engine.pageImage(d.id, p, { dpi: 600, format: 'jpg', quality: 100, maxBytes: v.mb * 1048576 })
        out.push({ name: `${docs.length > 1 ? stem(d.name) + ' ' : ''}page_${p + 1}.jpg`, bytes: r.bytes, note: `${r.w} × ${r.h} px, ${r.dpi} dpi, quality ${r.quality}` })
        step(out.length / total)
      }
      return out
    },
  },
  { id: 'pullimg', name: 'Pull out pictures', hint: 'Save the original images inside', icon: ImageDown, group: 'Get out of PDF', words: 'extract images photos', accept: 'pdf', verb: 'Pull out pictures',
    run: async ({ docs }) => {
      const out: Out[] = []
      for (const d of docs) for (const i of await engine.extractImages(d.id)) out.push({ name: `${stem(d.name)} ${i.name}`, bytes: i.bytes })
      if (!out.length) throw new Error('There are no pictures inside this PDF. To save whole pages as images, use “PDF to images”.')
      return out
    } },
  {
    id: 'toword', name: 'PDF to Word', hint: 'An editable DOCX', icon: FileType2, group: 'Get out of PDF', words: 'docx convert', accept: 'pdf', verb: 'Convert to Word',
    opts: platform.kind === 'windows' ? [{ key: 'by', type: 'choice', look: 'cards', label: 'Convert with', def: 'office', help: 'Word may ask before it converts. Tick “Don’t show this message again”, then choose OK.', items: [['office', 'Microsoft Word', 'Best layout and tables. Uses Word on this laptop.'], ['quire', 'Quire', 'Faster, and works without Office.']] }] : [],
    run: c => each(c, async d => {
      await platform.ready
      if (c.v.by === 'office' && platform.office.word) {
        try { return await platform.officeConvert(d.encrypted ? await engine.unlock(d.id) : d.bytes, 'in.pdf', 'docx') } catch { return { bytes: await convert.toWord(d, c.step), note: 'Microsoft Word didn\'t respond, so Quire converted this itself.' } }
      }
      return convert.toWord(d, c.step)
    }, '', 'docx'),
  },
  { id: 'toexcel', name: 'PDF to Excel', hint: 'Tables into rows and columns', icon: Table2, group: 'Get out of PDF', words: 'xlsx table', accept: 'pdf', verb: 'Convert to Excel', opts: [{ key: 'one', type: 'toggle', label: 'Put all pages on one sheet', def: false }], run: c => each(c, d => convert.toExcel(d, c.v.one, c.step), '', 'xlsx') },
  { id: 'toppt', name: 'PDF to PowerPoint', hint: 'One slide per page', icon: MonitorPlay, group: 'Get out of PDF', words: 'pptx slides', accept: 'pdf', verb: 'Convert to PowerPoint', opts: [{ key: 'edit', type: 'choice', look: 'cards', label: 'Slides', def: 'text', items: [['text', 'Editable text', 'Text boxes over the page artwork.'], ['image', 'Exact picture', 'Looks identical, but text can\'t be edited.']] }], run: c => each(c, d => convert.toSlides(d, c.v.edit === 'text', c.step), '', 'pptx') },
  { id: 'totext', name: 'PDF to text', hint: 'Plain text or Markdown', icon: TextQuote, group: 'Get out of PDF', words: 'txt markdown md', accept: 'pdf', verb: 'Get the text', opts: [{ key: 'kind', type: 'choice', label: 'Format', def: 'txt', items: [['txt', 'Plain text'], ['md', 'Markdown']] }], run: c => each(c, d => convert.toText(d, c.v.kind, c.step), '', c.v.kind) },
  // ---- Protect ----
  {
    id: 'lock', name: 'Add password', hint: 'Encrypt with AES-256', icon: Lock, group: 'Protect', words: 'protect encrypt lock', accept: 'pdf', verb: 'Add password',
    opts: [{ key: 'user', type: 'password', label: 'Password to open', def: '', help: 'There is no way to recover a forgotten password' }, { key: 'again', type: 'password', label: 'Repeat password', def: '' }, { key: 'print', type: 'toggle', label: 'Allow printing', def: true }, { key: 'copy', type: 'toggle', label: 'Allow copying text', def: true }, { key: 'change', type: 'toggle', label: 'Allow changes', def: true }],
    run: c => {
      if (!c.v.user) throw new Error('Type a password first.')
      if (c.v.user !== c.v.again) throw new Error('The two passwords don\'t match.')
      return each(c, d => engine.protect(d.id, { user: c.v.user, print: c.v.print, copy: c.v.copy, edit: c.v.change }), ' locked').then(l => l.map(o => ({ ...o, password: c.v.user })))
    },
  },
  { id: 'unlock', name: 'Remove password', hint: 'For files you can already open', icon: LockOpen, group: 'Protect', words: 'unlock decrypt', accept: 'pdf', verb: 'Remove password', run: c => each(c, d => engine.unlock(d.id), ' unlocked').then(l => l.map(o => ({ ...o, password: '' }))) },
  { id: 'redact', name: 'Redact', hint: 'Permanently delete private details', icon: EyeOff, group: 'Protect', words: 'black out hide censor aadhaar pan phone email', accept: 'pdf', max: 1, space: 'editor', verb: 'Redact for good' },
  { id: 'clean', name: 'Remove hidden data', hint: 'Author, scripts, attachments, history', icon: ShieldCheck, group: 'Protect', words: 'metadata sanitise privacy', accept: 'pdf', verb: 'Remove hidden data', run: c => each(c, d => engine.sanitize(d.id), ' clean') },
  { id: 'meta', name: 'Edit details', hint: 'Title, author and keywords', icon: Tags, group: 'Protect', words: 'metadata properties', accept: 'pdf', max: 1, verb: 'Save details', opts: ['Title', 'Author', 'Subject', 'Keywords'].map((k): Opt => ({ key: k, type: 'text', label: k, def: '' })), run: c => each(c, d => engine.setMeta(d.id, { Title: c.v.Title, Author: c.v.Author, Subject: c.v.Subject, Keywords: c.v.Keywords }), '') },
  // ---- Read and study ----
  { id: 'read', name: 'Read', hint: 'Highlight, take notes, or listen', icon: BookOpenText, group: 'Read and study', words: 'view open viewer notes highlight underline sticky annotate aloud speak voice audio listen find search', accept: 'pdf', max: 1, space: 'read', verb: '' },
  { id: 'toc', name: 'Bookmarks', hint: 'Build or edit the table of contents', icon: ListTree, group: 'Read and study', words: 'outline toc table of contents chapters headings', accept: 'pdf', max: 1, space: 'toc', verb: 'Save bookmarks' },
  { id: 'compare', name: 'Compare', hint: 'See what changed between two PDFs', icon: GitCompareArrows, group: 'Read and study', words: 'diff difference', accept: 'pdf', min: 2, max: 2, space: 'compare', verb: '' },
]
const part = async (p: string) => new Uint8Array(await (await fetch(new URL(p, document.baseURI))).arrayBuffer())
export const defaults = (t: Tool): Vals => Object.fromEntries((t.opts ?? []).map(o => [o.key, o.def]))
export { size }
