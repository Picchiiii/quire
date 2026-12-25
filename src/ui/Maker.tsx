import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlignLeft, ChevronDownSquare, CopyPlus, MousePointer2, SquareCheck, TextCursorInput, Trash2, Undo2 } from 'lucide-react'
import { engine } from '../engine/client'
import type { Field as Old } from '../engine/core'
import type { NewField } from '../engine/extra'
import { type Doc, stem } from '../store'
import { Field } from './Options'
import { PageView, Pager, useSize } from './Page'
import { track } from './Spaces'
import type { JobRef } from './job'

type Kind = NewField['kind']
type Box = NewField & { id: number }
const KINDS: [Kind, string, typeof AlignLeft][] = [['text', 'Text box', TextCursorInput], ['multiline', 'Long text', AlignLeft], ['check', 'Tick box', SquareCheck], ['choice', 'Dropdown', ChevronDownSquare]]
const SIZE: Record<Kind, [number, number]> = { text: [180, 22], multiline: [260, 80], check: [16, 16], choice: [160, 22] }
let ids = 0
export function MakerSpace({ doc, panel, job }: { doc: Doc; panel: HTMLElement | null; job: JobRef }) {
  const [list, setList] = useState<Box[]>([]), [tool, setTool] = useState<Kind | null>('text'), [sel, setSel] = useState<number | null>(null), [page, setPage] = useState(0), [old, setOld] = useState<Old[]>([])
  const [area, room] = useSize<HTMLDivElement>(), past = useRef<Box[][]>([]), svg = useRef<SVGSVGElement>(null)
  useEffect(() => { void engine.fields(doc.id).then(setOld) }, [doc.id])
  const pg = doc.pages[page], width = Math.max(120, Math.min(room.w - 32, Math.max(((room.h - 32) * pg.w) / pg.h, Math.min(room.w - 32, 720)), 1000)), k = width / pg.w
  const cur = list.find(b => b.id === sel)
  job.current = { run: async () => {
    if (!list.length) throw new Error('Draw at least one box on the page first.')
    const empty = list.find(b => b.kind === 'choice' && !b.options.some(o => o.trim()))
    if (empty) { setSel(empty.id); setPage(empty.page); throw new Error(`Add some choices to the dropdown “${empty.name}”.`) }
    return [{ name: stem(doc.name) + ' form.pdf', bytes: await engine.createForm(doc.id, list.map(({ id: _i, ...b }) => ({ ...b, options: b.options.map(o => o.trim()).filter(Boolean) }))), from: doc.bytes.length, note: 'Anyone can fill this in with a normal PDF reader, or with “Fill in a form” here.' }]
  } }
  const snap = () => { past.current.push(list) }
  const patch = (id: number, f: Partial<Box>) => setList(l => l.map(b => (b.id === id ? { ...b, ...f } : b)))
  const point = (e: { clientX: number; clientY: number }) => { const r = svg.current!.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * pg.w, ((e.clientY - r.top) / r.height) * pg.h] }
  const remove = (id: number) => { snap(); setList(l => l.filter(b => b.id !== id)); setSel(null) }
  const down = (e: React.PointerEvent) => {
    if (e.button) return
    if (!tool) return setSel(null)
    e.preventDefault(); snap()
    const p = point(e), id = ++ids, n = list.filter(b => b.kind === tool).length + 1, label = KINDS.find(x => x[0] === tool)![1]
    const [dw, dh] = SIZE[tool]
    const put = (q: number[]) => {
      const dragged = Math.hypot(q[0] - p[0], q[1] - p[1]) > 6
      let x = dragged ? Math.min(p[0], q[0]) : p[0], y = dragged ? Math.min(p[1], q[1]) : p[1] - dh / 2, w = dragged ? Math.max(8, Math.abs(q[0] - p[0])) : dw, h = dragged ? Math.max(8, Math.abs(q[1] - p[1])) : dh
      if (tool === 'check') w = h = Math.max(8, Math.min(w, h))
      w = Math.min(w, pg.w); h = Math.min(h, pg.h); x = Math.max(0, Math.min(pg.w - w, x)); y = Math.max(0, Math.min(pg.h - h, y))
      return { x, y, w, h }
    }
    setList(l => [...l, { id, page, kind: tool, ...put(p), name: `${label} ${n}`, required: false, options: tool === 'choice' ? ['Yes', 'No'] : [] }])
    setSel(id)
    track(ev => patch(id, put(point(ev))))
  }
  const grab = (e: React.PointerEvent, b: Box, corner = false) => {
    if (e.button) return
    e.stopPropagation(); e.preventDefault(); setSel(b.id); setTool(null); snap()
    const p = point(e)
    track(ev => { const q = point(ev), dx = q[0] - p[0], dy = q[1] - p[1]; if (!corner) return patch(b.id, { x: Math.max(0, Math.min(pg.w - b.w, b.x + dx)), y: Math.max(0, Math.min(pg.h - b.h, b.y + dy)) }); const w = Math.max(8, Math.min(pg.w - b.x, b.w + dx)), h = Math.max(8, Math.min(pg.h - b.y, b.h + dy)); patch(b.id, b.kind === 'check' ? { w: Math.max(w, h), h: Math.max(w, h) } : { w, h }) })
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).matches('input,textarea') || !cur) return
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(cur.id) }
      if (e.key.startsWith('Arrow')) { e.preventDefault(); const d = e.shiftKey ? 10 : 1; patch(cur.id, { x: cur.x + (e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0), y: cur.y + (e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0) }) }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  return <>
    {panel && createPortal(<>
      <div className="palette" role="toolbar" aria-label="Boxes to add"><button aria-pressed={!tool} onClick={() => setTool(null)}><MousePointer2 /><span>Select</span></button>{KINDS.map(([id, l, I]) => <button key={id} aria-pressed={tool === id} onClick={() => { setTool(id); setSel(null) }}><I /><span>{l}</span></button>)}</div>
      {cur ? <>
        <Field o={{ key: 'fname', type: 'text', label: 'Name', def: '', help: 'Shown as a hint while filling in' }} x={cur.name} set={x => patch(cur.id, { name: x })} />
        {cur.kind === 'choice' && <div className="opt"><label htmlFor="fopts">Choices, one on each line</label><textarea id="fopts" rows={4} value={cur.options.join('\n')} onChange={e => patch(cur.id, { options: e.target.value.split('\n') })} /></div>}
        <Field o={{ key: 'freq', type: 'toggle', label: 'Must be filled in', def: false }} x={cur.required} set={x => patch(cur.id, { required: x })} />
        <div className="row"><button className="ghost" onClick={() => { snap(); const id = ++ids; setList(l => [...l, { ...cur, id, y: Math.min(pg.h - cur.h, cur.y + cur.h + 8), name: cur.name.replace(/ ?\d*$/, '') + ' ' + (list.filter(b => b.kind === cur.kind).length + 1) }]); setSel(id) }}><CopyPlus /> Copy below</button><button className="ghost" onClick={() => remove(cur.id)}><Trash2 /> Delete</button></div>
      </> : <p className="tip">{tool ? 'Tap the page to place a box, or drag to draw one the size you want.' : 'Tap a box to change it.'}{old.length ? ` This PDF already has ${old.length} fields, shown dashed. They stay as they are.` : ''}</p>}
    </>, panel)}
    <div className="matbar"><button title="Undo" disabled={!past.current.length} onClick={() => { const p = past.current.pop(); if (p) { setList(p); setSel(null) } }}><Undo2 /></button><Pager page={page} total={doc.pages.length} set={n => { setPage(n); setSel(null) }} /><span className="count">{list.length} added</span></div>
    <div className="scroll stage" ref={area}><PageView key={page} doc={doc} page={page} width={width}>
      <svg ref={svg} viewBox={`0 0 ${pg.w} ${pg.h}`} style={{ cursor: tool ? 'crosshair' : 'default', touchAction: tool ? 'none' : 'auto' }} onPointerDown={down}>
        {old.filter(f => f.page === page).map((f, i) => <rect key={i} className="oldfield" x={f.rect[0]} y={f.rect[1]} width={f.rect[2] - f.rect[0]} height={f.rect[3] - f.rect[1]} />)}
        {list.filter(b => b.page === page).map(b => <g key={b.id} className={'newfield' + (b.id === sel ? ' on' : '')} style={{ cursor: 'move', touchAction: 'none' }} onPointerDown={e => grab(e, b)}>
          <rect x={b.x} y={b.y} width={b.w} height={b.h} rx="1.5" />
          {b.kind === 'check' ? <path d={`M${b.x + b.w * 0.24} ${b.y + b.h * 0.54}l${b.w * 0.2} ${b.h * 0.2}l${b.w * 0.34} ${-b.h * 0.44}`} /> : <text x={b.x + 5} y={b.y + Math.min(b.h / 2 + 3.5, 14)}>{b.name}{b.required ? ' *' : ''}</text>}
          {b.kind === 'choice' && <path d={`M${b.x + b.w - 14} ${b.y + b.h / 2 - 2}l4 4 4-4`} />}
          {b.id === sel && <circle cx={b.x + b.w} cy={b.y + b.h} r={6 / k} style={{ cursor: 'nwse-resize' }} onPointerDown={e => grab(e, b, true)} />}
        </g>)}
      </svg></PageView></div>
  </>
}
