import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { MousePointer2, TextCursorInput, Type, ImagePlus, Signature, Highlighter, Pencil, Minus, MoveUpRight, Square, Circle, Eraser, Calendar, Check, X, SquareDashed, Search, Undo2, Redo2, ZoomIn, ZoomOut, Trash2, CopyPlus, type LucideIcon } from 'lucide-react'
import { engine } from '../engine/client'
import type { FontId, Line, Mark, Zone } from '../engine/core'
import type { Doc } from '../store'
import { measure, rgb } from '../tools'
import { Field, pngOf } from './Options'
import { FACE, MarkSvg, PageView, Pager, useSize } from './Page'
import { SignPad } from './SignPad'

type Kind = 'text' | 'image' | 'marker' | 'pen' | 'line' | 'arrow' | 'box' | 'circle' | 'erase' | 'redact'
type Obj = {
  id: number; page: number; kind: Kind; x: number; y: number; w: number; h: number
  color: string; width: number; opacity: number; fill?: boolean
  text?: string; size?: number; font?: FontId; bold?: boolean; italic?: boolean
  points?: [number, number][]; image?: Uint8Array
  /** Set when this text replaces a line that was already in the PDF. */
  replaces?: [number, number, number, number]
}
type ToolId = 'select' | 'retext' | Kind | 'sign' | 'date' | 'tick' | 'cross'
export type EditorHandle = { run: () => Promise<Uint8Array>; count: number }

const PALETTE: Record<string, [ToolId, string, LucideIcon][]> = {
  edit: [['select', 'Select', MousePointer2], ['retext', 'Change text', TextCursorInput], ['text', 'Add text', Type], ['image', 'Image', ImagePlus], ['sign', 'Signature', Signature], ['marker', 'Highlight', Highlighter], ['pen', 'Draw', Pencil], ['line', 'Line', Minus], ['arrow', 'Arrow', MoveUpRight], ['box', 'Box', Square], ['circle', 'Circle', Circle], ['erase', 'Erase', Eraser]],
  sign: [['select', 'Select', MousePointer2], ['sign', 'Signature', Signature], ['text', 'Text', Type], ['date', 'Date', Calendar], ['tick', 'Tick', Check], ['cross', 'Cross', X], ['pen', 'Draw', Pencil]],
  redact: [['redact', 'Mark area', SquareDashed], ['select', 'Select', MousePointer2]],
}
const FIND: [string, string][] = [
  ['Email addresses', '[\\w.+-]+@[\\w-]+(\\.[\\w-]+)+'], ['Phone numbers', '(\\+?\\d{1,3}[\\s-]?)?\\(?\\d{3,5}\\)?[\\s-]?\\d{3,5}[\\s-]?\\d{0,4}(?!\\d)'],
  ['Aadhaar numbers', '\\b\\d{4}[\\s-]?\\d{4}[\\s-]?\\d{4}\\b'], ['PAN numbers', '\\b[A-Z]{5}\\d{4}[A-Z]\\b'], ['Card numbers', '\\b(?:\\d{4}[\\s-]?){3}\\d{4}\\b'], ['Web links', '(https?://|www\\.)\\S+'],
]
const LH = 1.2
let ids = 0
const textBox = (o: Obj) => {
  const l = (o.text ?? '').split('\n')
  return { w: Math.max(o.size! * 0.6, ...l.map(t => measure(t, o.size!, o.font!, o.bold, o.italic))), h: l.length * o.size! * LH }
}

export function marksOf(o: Obj): Mark[] {
  const base = { page: o.page, opacity: o.opacity }
  const color = rgb(o.color)
  switch (o.kind) {
    case 'text': return o.text!.split('\n').flatMap((text, i): Mark[] => (text.trim() ? [{ ...base, type: 'text', text, x: o.x, y: o.y + o.size! * (0.95 + i * LH), size: o.size!, font: o.font!, bold: o.bold, italic: o.italic, color }] : []))
    case 'image': return [{ ...base, type: 'image', x: o.x, y: o.y, w: o.w, h: o.h, image: o.image! }]
    case 'marker': return [{ ...base, type: 'rect', x: o.x, y: o.y, w: o.w, h: o.h, fill: color, width: 0, blend: 'Multiply' }]
    case 'box': case 'circle': return [{ ...base, type: o.kind === 'box' ? 'rect' : 'ellipse', x: o.x, y: o.y, w: o.w, h: o.h, stroke: color, fill: o.fill ? color : undefined, width: o.width }]
    case 'pen': return [{ ...base, type: 'path', points: o.points!.map(([a, b]) => [o.x + a * o.w, o.y + b * o.h]), color, width: o.width, smooth: true }]
    case 'line': case 'arrow': {
      const [a, b] = o.points!.map(([p, q]) => [o.x + p * o.w, o.y + q * o.h] as [number, number])
      const out: Mark[] = [{ ...base, type: 'path', points: [a, b], color, width: o.width }]
      if (o.kind === 'arrow') {
        const t = Math.atan2(b[1] - a[1], b[0] - a[0]), s = 6 + o.width * 3
        out.push({ ...base, type: 'path', color, width: o.width, points: [[b[0] - s * Math.cos(t - 0.5), b[1] - s * Math.sin(t - 0.5)], b, [b[0] - s * Math.cos(t + 0.5), b[1] - s * Math.sin(t + 0.5)]] })
      }
      return out
    }
    default: return []
  }
}

export function Editor({ doc, mode, handle, panel }: { doc: Doc; mode: 'edit' | 'sign' | 'redact'; handle: (h: EditorHandle) => void; panel: HTMLElement | null }) {
  const [page, setPage] = useState(0)
  const [zoom, setZoom] = useState(1)
  const [objs, setObjs] = useState<Obj[]>([])
  const [tool, setTool] = useState<ToolId>(mode === 'redact' ? 'redact' : mode === 'sign' ? 'sign' : 'select')
  const [sel, setSel] = useState<number | null>(null)
  const [typing, setTyping] = useState<number | null>(null)
  const [pad, setPad] = useState(false)
  const [lines, setLines] = useState<Line[]>([])
  const [style, setStyle] = useState({ color: mode === 'sign' ? '#14213d' : '#111111', width: 2, size: 14, font: 'Helvetica' as FontId, bold: false, italic: false, opacity: 1, fill: false })
  const [find, setFind] = useState('')
  const [found, setFound] = useState('')
  const [boxColor, setBoxColor] = useState('#000000')
  const past = useRef<Obj[][]>([]), future = useRef<Obj[][]>([])
  const sig = useRef<{ bytes: Uint8Array; w: number; h: number } | null>(null)
  const pick = useRef<HTMLInputElement>(null)
  const [area, room] = useSize<HTMLDivElement>()
  const svg = useRef<SVGSVGElement>(null)
  const pg = doc.pages[page]
  const width = Math.max(120, Math.min(room.w - 32, ((room.h - 32) * pg.w) / pg.h, 1100)) * zoom
  const k = width / pg.w
  const cur = objs.find(o => o.id === sel)

  const snap = useCallback(() => { past.current.push(objs); if (past.current.length > 100) past.current.shift(); future.current = [] }, [objs])
  const undo = () => { const p = past.current.pop(); if (p) { future.current.push(objs); setObjs(p); setSel(null); setTyping(null) } }
  const redo = () => { const p = future.current.pop(); if (p) { past.current.push(objs); setObjs(p) } }
  const patch = (id: number, f: Partial<Obj>) => setObjs(l => l.map(o => (o.id === id ? { ...o, ...f } : o)))
  const add = (o: Omit<Obj, 'id' | 'page' | 'color' | 'width' | 'opacity'> & Partial<Obj>) => {
    const id = ++ids
    setObjs(l => [...l, { page, color: style.color, width: style.width, opacity: style.opacity, ...o, id }])
    return id
  }
  const remove = (id: number) => { snap(); setObjs(l => l.filter(o => o.id !== id)); setSel(null); setTyping(null) }

  useEffect(() => { handle({ count: objs.filter(o => o.kind !== 'text' || o.text!.trim() || o.replaces).length, run: async () => {
    const live = objs.filter(o => o.kind !== 'text' || o.text!.trim() || o.replaces)
    const zone = (o: Obj): Zone => ({ page: o.page, rect: [o.x, o.y, o.x + o.w, o.y + o.h] })
    if (mode === 'redact') return engine.redact(doc.id, live.map(zone), rgb(boxColor))
    return engine.edit(doc.id, live.flatMap(marksOf), [...live.filter(o => o.kind === 'erase').map(zone), ...live.filter(o => o.replaces).map(o => ({ page: o.page, rect: o.replaces!, textOnly: true }))])
  } }) }, [objs, doc, mode, boxColor])

  useEffect(() => {
    if (tool !== 'retext') return
    let live = true
    engine.lines(doc.id, page).then(l => live && setLines(l.filter(x => x.horizontal)))
    return () => { live = false }
  }, [tool, page, doc.id])
  useEffect(() => { if (mode === 'sign' && !sig.current) setPad(true) }, [mode])

  const point = (e: { clientX: number; clientY: number }): [number, number] => {
    if (!svg.current) return [0, 0]
    const r = svg.current.getBoundingClientRect()
    return [((e.clientX - r.left) / r.width) * pg.w, ((e.clientY - r.top) / r.height) * pg.h]
  }
  const place = (img: { bytes: Uint8Array; w: number; h: number }, frac: number, at?: [number, number]) => {
    snap()
    const w = Math.min(pg.w * frac, img.w), h = (w * img.h) / img.w
    const f = Math.min(1, (pg.h * 0.8) / h)
    const [cx, cy] = at ?? [pg.w / 2, pg.h / 2]
    setSel(add({ kind: 'image', image: img.bytes, x: cx - (w * f) / 2, y: cy - (h * f) / 2, w: w * f, h: h * f, opacity: 1 }))
    setTool('select')
  }
  const addText = (at: [number, number], text = '', extra: Partial<Obj> = {}) => {
    snap()
    const id = add({ kind: 'text', x: at[0], y: at[1], w: 0, h: 0, text, size: style.size, font: style.font, bold: style.bold, italic: style.italic, opacity: 1, ...extra })
    setSel(id); setTool('select')
    if (!text || extra.replaces) setTyping(id)
  }

  const drawing = ['marker', 'pen', 'line', 'arrow', 'box', 'circle', 'erase', 'redact'].includes(tool)
  const down = (e: React.PointerEvent) => {
    if (e.button) return
    setTyping(null)
    const p = point(e)
    if (tool === 'select' || tool === 'retext') { setSel(null); return }
    e.preventDefault()
    if (tool === 'text') return addText([p[0], p[1] - style.size * 0.6])
    if (tool === 'date') return addText([p[0], p[1] - style.size * 0.6], new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }))
    if (tool === 'tick' || tool === 'cross') {
      snap()
      const s = style.size, [x, y] = [p[0] - s / 2, p[1] - s / 2]
      if (tool === 'tick') add({ kind: 'pen', x, y, w: s, h: s, points: [[0, 0.55], [0.18, 0.74], [0.36, 0.92], [0.36, 0.92], [0.7, 0.46], [1, 0.05]] })
      else { add({ kind: 'line', x, y, w: s, h: s, points: [[0, 0], [1, 1]] }); add({ kind: 'line', x, y, w: s, h: s, points: [[1, 0], [0, 1]] }) }
      return
    }
    if (tool === 'image') return pick.current?.click()
    if (tool === 'sign') return sig.current ? place(sig.current, 0.3, p) : setPad(true)
    const kind = tool as Kind
    snap()
    const raw: [number, number][] = [p]
    const id = add({ kind, x: p[0], y: p[1], w: 0.01, h: 0.01, points: kind === 'pen' ? [[0, 0]] : [[0, 0], [0, 0]], opacity: kind === 'marker' ? 0.9 : style.opacity, color: kind === 'marker' ? (style.color === '#111111' ? '#ffe45c' : style.color) : style.color, fill: style.fill })
    const move = (ev: PointerEvent) => {
      const q = point(ev)
      if (kind === 'pen') raw.push(...(ev.getCoalescedEvents?.() ?? []).map(point), q)
      else raw[1] = ev.shiftKey && (kind === 'line' || kind === 'arrow') ? (Math.abs(q[0] - p[0]) > Math.abs(q[1] - p[1]) ? [q[0], p[1]] : [p[0], q[1]]) : q
      const xs = raw.map(r => r[0]), ys = raw.map(r => r[1])
      const x = Math.min(...xs), y = Math.min(...ys), w = Math.max(0.01, Math.max(...xs) - x), h = Math.max(0.01, Math.max(...ys) - y)
      patch(id, { x, y, w, h, points: raw.map(r => [(r[0] - x) / w, (r[1] - y) / h]) })
    }
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up)
      const small = raw.length < 2 || (kind !== 'pen' && Math.hypot(raw[1][0] - p[0], raw[1][1] - p[1]) < 3)
      if (small && kind !== 'pen') { setObjs(l => l.filter(o => o.id !== id)); past.current.pop() }
      else if (kind !== 'pen' && kind !== 'marker' && kind !== 'redact') { setSel(id); setTool('select') }
    }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up)
  }
  const grab = (e: React.PointerEvent, o: Obj, corner?: 'nw' | 'ne' | 'sw' | 'se') => {
    if (tool !== 'select' || e.button) return
    e.stopPropagation(); e.preventDefault()
    setSel(o.id)
    if (typing !== o.id) setTyping(null)
    const p = point(e), b = o.kind === 'text' ? textBox(o) : { w: o.w, h: o.h }
    let moved = false
    const move = (ev: PointerEvent) => {
      const q = point(ev), dx = q[0] - p[0], dy = q[1] - p[1]
      if (!moved) { if (Math.hypot(dx, dy) * k < 3) return; snap(); moved = true }
      if (!corner) return patch(o.id, { x: o.x + dx, y: o.y + dy })
      const L = corner[1] === 'w', T = corner[0] === 'n'
      let w = Math.max(4, b.w + (L ? -dx : dx)), h = Math.max(4, b.h + (T ? -dy : dy))
      if (o.kind === 'image' || o.kind === 'text' || ev.shiftKey) { const f = Math.max(w / b.w, h / b.h); w = b.w * f; h = b.h * f }
      const x = L ? o.x + b.w - w : o.x, y = T ? o.y + b.h - h : o.y
      patch(o.id, o.kind === 'text' ? { x, y, size: +(o.size! * (h / b.h)).toFixed(1) } : { x, y, w, h })
    }
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up) }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up)
  }

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).matches('input,textarea')) return
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo() }
      else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo() }
      else if (cur && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); remove(cur.id) }
      else if (cur && e.key.startsWith('Arrow')) { e.preventDefault(); const d = e.shiftKey ? 10 : 1; snap(); patch(cur.id, { x: cur.x + (e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0), y: cur.y + (e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0) }) }
      else if (e.key === 'Escape') { setSel(null); setTool('select') }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  const search = async (needle: string, regex: boolean) => {
    if (!needle.trim()) return
    setFound('Looking…')
    const z = await engine.find(doc.id, needle, regex)
    if (z.length) { snap(); setObjs(l => [...l, ...z.map((q): Obj => ({ id: ++ids, page: q.page, kind: 'redact', x: q.rect[0], y: q.rect[1], w: q.rect[2] - q.rect[0], h: q.rect[3] - q.rect[1], color: '#000000', width: 0, opacity: 1 }))]); setPage(z[0].page) }
    setFound(z.length ? `Marked ${z.length} ${z.length === 1 ? 'place' : 'places'}.` : 'Nothing found. Scanned pages need “Make searchable” first.')
  }

  // Style changes go to the selected object, or become the default for the next one
  const val = <K extends keyof typeof style>(key: K) => (cur && (cur as any)[key] !== undefined ? (cur as any)[key] : style[key])
  const put = (key: keyof typeof style, x: unknown) => { setStyle(s => ({ ...s, [key]: x })); if (cur) { snap(); patch(cur.id, { [key]: x }) } }
  const about = cur?.kind ?? tool
  const isText = ['text', 'date', 'tick', 'cross'].includes(about)

  const perPage = useMemo(() => { const m = new Map<number, number>(); objs.forEach(o => m.set(o.page, (m.get(o.page) ?? 0) + 1)); return m }, [objs])
  const controls = (<>
      <div className="palette" role="toolbar" aria-label="Tools">{PALETTE[mode].map(([t, l, I]) => (
        <button key={t} aria-pressed={tool === t} onClick={() => { setSel(null); setTyping(null); if (t === 'image') { setTool(t); pick.current?.click() } else if (t === 'sign') { setTool(t); setPad(true) } else setTool(t) }}><I /><span>{l}</span></button>
      ))}</div>
      {tool === 'retext' && <p className="tip">Tap any line of text to change it. Quire removes the old words from the file and writes yours in the closest matching typeface.</p>}
      {tool === 'erase' && <p className="tip">Drag over anything to remove it. It is deleted from the file, not covered up.</p>}
      {mode === 'redact' && <>
        <p className="tip">Drag over anything private, or let Quire find it. Everything under a mark is deleted from the file, including parts of pictures.</p>
        <form className="find" onSubmit={e => { e.preventDefault(); void search(find, false) }}><input value={find} onChange={e => setFind(e.target.value)} placeholder="Find a word or name" aria-label="Find a word or name" /><button className="ghost"><Search /> Mark all</button></form>
        <div className="chips">{FIND.map(([l, r]) => <button key={l} onClick={() => search(r, true)}>{l}</button>)}</div>
        <p role="status" className="tip">{found}</p>
        <Field o={{ key: 'bc', type: 'color', label: 'Box colour', def: '#000000' }} x={boxColor} set={setBoxColor} />
      </>}
      {mode !== 'redact' && about !== 'select' && about !== 'retext' && about !== 'image' && about !== 'sign' && about !== 'erase' && <>
        <Field o={{ key: 'c', type: 'color', label: 'Colour', def: '' }} x={about === 'marker' && !cur && style.color === '#111111' ? '#ffe45c' : val('color')} set={x => put('color', x)} />
        {isText && <><Field o={{ key: 's', type: 'range', label: 'Size', def: 14, min: 4, max: 96, unit: 'pt' }} x={Math.round(val('size'))} set={x => put('size', x)} />
          <Field o={{ key: 'f', type: 'choice', label: 'Typeface', def: '', items: [['Helvetica', 'Sans'], ['Times', 'Serif'], ['Courier', 'Mono']] }} x={val('font')} set={x => put('font', x)} />
          <Field o={{ key: 'b', type: 'toggle', label: 'Bold', def: false }} x={val('bold')} set={x => put('bold', x)} /><Field o={{ key: 'i', type: 'toggle', label: 'Italic', def: false }} x={val('italic')} set={x => put('italic', x)} /></>}
        {!isText && about !== 'marker' && <Field o={{ key: 'w', type: 'range', label: 'Thickness', def: 2, min: 0.5, max: 24, step: 0.5, unit: 'pt' }} x={val('width')} set={x => put('width', x)} />}
        {(about === 'box' || about === 'circle') && <Field o={{ key: 'fi', type: 'toggle', label: 'Fill', def: false }} x={val('fill')} set={x => put('fill', x)} />}
      </>}
      {cur && cur.kind !== 'erase' && cur.kind !== 'redact' && <Field o={{ key: 'o', type: 'range', label: 'Opacity', def: 100, min: 5, max: 100, unit: '%' }} x={Math.round(cur.opacity * 100)} set={x => patch(cur.id, { opacity: x / 100 })} />}
      {cur && <div className="row"><button className="ghost" onClick={() => { snap(); setSel(add({ ...cur, x: cur.x + 12, y: cur.y + 12, replaces: undefined })) }}><CopyPlus /> Duplicate</button><button className="ghost" onClick={() => remove(cur.id)}><Trash2 /> Delete</button></div>}
      {cur && mode === 'sign' && cur.kind === 'image' && doc.pages.length > 1 && <button className="ghost" onClick={() => { snap(); setObjs(l => [...l, ...doc.pages.flatMap((_, p) => (p === cur.page ? [] : [{ ...cur, page: p, id: ++ids }]))]) }}>Put on every page</button>}
    </>)

  const here = objs.filter(o => o.page === page)
  const cursor = tool === 'select' || tool === 'retext' ? 'default' : tool === 'text' ? 'text' : 'crosshair'
  const hs = 5.5 / k
  return (
    <>
      {panel && createPortal(controls, panel)}
      <div className="matbar">
        <button onClick={undo} disabled={!past.current.length} title="Undo"><Undo2 /></button><button onClick={redo} disabled={!future.current.length} title="Redo"><Redo2 /></button>
        <span className="push" />
        <Pager page={page} total={doc.pages.length} set={n => { setPage(n); setSel(null); setTyping(null) }} />
        {objs.length > 0 && perPage.size > 0 && <span className="count wide">{perPage.get(page) ?? 0} on this page</span>}
        <span className="push" />
        <button onClick={() => setZoom(z => Math.max(0.5, z / 1.25))} title="Zoom out"><ZoomOut /></button><button onClick={() => setZoom(z => Math.min(6, z * 1.25))} title="Zoom in"><ZoomIn /></button>
      </div>
      <div className="scroll stage" ref={area}>
        <PageView key={page} doc={doc} page={page} width={width}>
          <svg ref={svg} viewBox={`0 0 ${pg.w} ${pg.h}`} style={{ cursor, touchAction: drawing ? 'none' : 'pan-x pan-y' }} onPointerDown={down}>
            {tool === 'retext' && lines.map((l, i) => <rect key={i} className="line" x={l.x0} y={l.y0} width={l.x1 - l.x0} height={l.y1 - l.y0} onPointerDown={e => {
              e.stopPropagation(); e.preventDefault()
              const lead = l.text.length - l.text.trimStart().length
              addText([l.xs[lead], l.base - l.size * 0.95], l.text.trim(), { size: +l.size.toFixed(2), font: l.font, bold: l.bold, italic: l.italic, color: '#' + l.color.map(c => Math.round(c * 255).toString(16).padStart(2, '0')).join(''), replaces: [l.x0, l.y0 + (l.y1 - l.y0) * 0.12, l.x1, l.y1 - (l.y1 - l.y0) * 0.12] })
            }} />)}
            {here.map(o => o.replaces && <rect key={'r' + o.id} x={o.replaces[0] - 0.5} y={o.replaces[1] - 1} width={o.replaces[2] - o.replaces[0] + 1} height={o.replaces[3] - o.replaces[1] + 2} fill="#fff" pointerEvents="none" />)}
            {here.map(o => {
              const b = o.kind === 'text' ? textBox(o) : o
              const thin = o.kind === 'line' || o.kind === 'arrow'
              return (
                <g key={o.id} style={{ cursor: tool === 'select' ? 'move' : undefined, touchAction: tool === 'select' ? 'none' : undefined }} onPointerDown={e => grab(e, o)} onDoubleClick={() => o.kind === 'text' && setTyping(o.id)}>
                  {o.kind === 'erase' && <rect className="erase" x={o.x} y={o.y} width={o.w} height={o.h} />}
                  {o.kind === 'redact' && <rect x={o.x} y={o.y} width={o.w} height={o.h} fill={boxColor} fillOpacity={0.62} stroke="#ffcb2e" strokeWidth={1.2 / k} />}
                  {typing !== o.id && marksOf(o).map((m, i) => <MarkSvg key={i} m={m} />)}
                  <rect x={o.x - (thin ? 4 : 0)} y={o.y - (thin ? 4 : 0)} width={b.w + (thin ? 8 : 0)} height={b.h + (thin ? 8 : 0)} fill="transparent" pointerEvents={tool === 'select' ? 'all' : 'none'} />
                </g>
              )
            })}
            {cur && cur.page === page && typing !== cur.id && (() => {
              const b = cur.kind === 'text' ? textBox(cur) : cur
              return <g className="handles"><rect x={cur.x} y={cur.y} width={b.w} height={b.h} strokeWidth={1.5 / k} />
                {([['nw', 0, 0], ['ne', 1, 0], ['sw', 0, 1], ['se', 1, 1]] as const).map(([c, fx, fy]) => <g key={c} style={{ cursor: c + '-resize', touchAction: 'none' }} onPointerDown={e => grab(e, cur, c)}><circle cx={cur.x + b.w * fx} cy={cur.y + b.h * fy} r={hs * 2.4} className="hit-area" /><circle cx={cur.x + b.w * fx} cy={cur.y + b.h * fy} r={hs} strokeWidth={1.5 / k} /></g>)}</g>
            })()}
          </svg>
          {typing !== null && cur && cur.id === typing && (() => {
            const b = textBox(cur)
            return <textarea autoFocus className="typing" value={cur.text} spellCheck={false} onFocus={e => { if (cur.replaces) e.target.select() }}
              onChange={e => patch(cur.id, { text: e.target.value })} onBlur={() => { setTyping(null); if (!cur.text!.trim() && !cur.replaces) { setObjs(l => l.filter(o => o.id !== cur.id)); setSel(null) } }} onKeyDown={e => { if (e.key === 'Escape') e.currentTarget.blur() }}
              style={{ left: cur.x * k, top: cur.y * k, width: (b.w + cur.size! * 2) * k, height: b.h * k + 4, fontSize: cur.size! * k, lineHeight: LH, fontFamily: FACE[cur.font!], fontWeight: cur.bold ? 700 : 400, fontStyle: cur.italic ? 'italic' : 'normal', color: cur.color }} />
          })()}
        </PageView>
      </div>
      <input ref={pick} hidden type="file" accept="image/*" onChange={async e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) place(await pngOf(f), 0.5) }} />
      {pad && <SignPad close={() => setPad(false)} use={s => { sig.current = s; setPad(false); place(s, 0.3) }} />}
    </>
  )
}
