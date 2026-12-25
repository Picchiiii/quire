// The smaller work surfaces: crop, form, live preview, scan, compare and read.
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { RotateCw, Trash2, Camera, Images } from 'lucide-react'
import { diffWords } from 'diff'
import { engine } from '../engine/client'
import type { Field as FormField } from '../engine/core'
import { readImage } from '../convert'
import type { Doc } from '../store'
import type { Tool, Vals } from '../tools'
import { MarkSvg, PageView, Pager, urlOf, useSize } from './Page'

const fit = (room: { w: number; h: number }, pg: { w: number; h: number }) => Math.max(120, Math.min(room.w - 32, ((room.h - 32) * pg.w) / pg.h, 1000))

/** Follows a pointer until it lifts. */
export function track(move: (e: PointerEvent) => void, end?: () => void) {
  const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); end?.() }
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up)
}

// ---------- live preview for watermark, numbers, headers ----------

export function Preview({ doc, tool, v }: { doc: Doc; tool: Tool; v: Vals }) {
  const [page, setPage] = useState(0)
  useEffect(() => { if (tool.id === 'certify') setPage(v.page === 'first' ? 0 : doc.pages.length - 1) }, [tool.id, v.page])
  const [area, room] = useSize<HTMLDivElement>()
  const pg = doc.pages[page]
  const marks = useMemo(() => { try { return tool.marks!(v, doc, page) } catch { return [] } }, [tool, v, doc, page])
  return <>
    <div className="matbar"><span className="push" /><Pager page={page} total={doc.pages.length} set={setPage} /><span className="push" /></div>
    <div className="scroll stage" ref={area}><PageView key={page} doc={doc} page={page} width={fit(room, pg)}><svg viewBox={`0 0 ${pg.w} ${pg.h}`}>{marks.map((m, i) => <MarkSvg key={i} m={m} />)}</svg></PageView></div>
  </>
}

// ---------- crop ----------

export type Margins = { left: number; top: number; right: number; bottom: number }
export function CropSpace({ doc, m, set, panel }: { doc: Doc; m: Margins; set: (m: Margins) => void; panel: HTMLElement | null }) {
  const [page, setPage] = useState(0)
  const [area, room] = useSize<HTMLDivElement>()
  const pg = doc.pages[page]
  const box = useRef<HTMLDivElement>(null)
  const drag = (e: React.PointerEvent, side: string) => {
    e.preventDefault(); e.stopPropagation()
    const r = box.current!.getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY
    track(ev => {
      const dx = (ev.clientX - x0) / r.width, dy = (ev.clientY - y0) / r.height
      const c = (x: number, other: number) => Math.max(0, Math.min(0.95 - other, x))
      if (side === 'move') { const X = Math.max(-m.left, Math.min(m.right, dx)), Y = Math.max(-m.top, Math.min(m.bottom, dy)); return set({ left: m.left + X, right: m.right - X, top: m.top + Y, bottom: m.bottom - Y }) }
      set({ left: side.includes('w') ? c(m.left + dx, m.right) : m.left, right: side.includes('e') ? c(m.right - dx, m.left) : m.right, top: side.includes('n') ? c(m.top + dy, m.bottom) : m.top, bottom: side.includes('s') ? c(m.bottom - dy, m.top) : m.bottom })
    })
  }
  const auto = async () => {
    const r = await engine.render(doc.id, page, 1)
    let a = r.w, b = r.h, c = 0, d = 0
    for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) { const i = (y * r.w + x) * 4; if (r.data[i] < 240 || r.data[i + 1] < 240 || r.data[i + 2] < 240) { a = Math.min(a, x); c = Math.max(c, x); b = Math.min(b, y); d = Math.max(d, y) } }
    if (c > a) set({ left: Math.max(0, a - 8) / r.w, top: Math.max(0, b - 8) / r.h, right: Math.max(0, r.w - c - 9) / r.w, bottom: Math.max(0, r.h - d - 9) / r.h })
  }
  const pct = (x: number) => x * 100 + '%'
  const mm = (pt: number) => Math.round((pt / 72) * 25.4)
  return <>
    {panel && createPortal(<><p className="tip">Drag the edges to set what stays: {mm(pg.w * (1 - m.left - m.right))} × {mm(pg.h * (1 - m.top - m.bottom))} mm.</p><div className="row"><button className="ghost" onClick={auto}>Trim white margins</button><button className="ghost" onClick={() => set({ left: 0, top: 0, right: 0, bottom: 0 })}>Reset</button></div></>, panel)}
    <div className="matbar"><span className="push" /><Pager page={page} total={doc.pages.length} set={setPage} /><span className="push" /></div>
    <div className="scroll stage" ref={area}><PageView key={page} doc={doc} page={page} width={fit(room, pg)}>
      <div className="cropper" ref={box}><div className="keepbox" style={{ left: pct(m.left), top: pct(m.top), right: pct(m.right), bottom: pct(m.bottom) }} onPointerDown={e => drag(e, 'move')}>{['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'].map(s => <i key={s} className={'h ' + s} onPointerDown={e => drag(e, s)} />)}</div></div>
    </PageView></div>
  </>
}

// ---------- forms ----------

export type Answers = Record<string, { value?: string; on?: boolean }>
export function FormSpace({ doc, answers, set, panel }: { doc: Doc; answers: Answers; set: (a: Answers) => void; panel: HTMLElement | null }) {
  const [list, setList] = useState<FormField[] | null>(null)
  const [area, room] = useSize<HTMLDivElement>()
  useEffect(() => { void engine.fields(doc.id).then(setList) }, [doc.id])
  const w = Math.max(280, Math.min(room.w - 32, 920))
  const k = (f: FormField) => f.page + ':' + f.index
  const put = (f: FormField, a: { value?: string; on?: boolean }) => {
    const n = { ...answers, [k(f)]: a }
    if (f.kind === 'radio' && a.on) list!.forEach(o => { if (o !== f && o.kind === 'radio' && o.name === f.name) delete n[k(o)] })
    // Fields that share a name share an answer
    if (a.value !== undefined) list!.forEach(o => { if (o.name === f.name && o.kind === f.kind) n[k(o)] = a })
    set(n)
  }
  const isOn = (f: FormField) => {
    if (answers[k(f)]?.on !== undefined) return answers[k(f)].on!
    if (f.kind === 'radio' && list!.some(o => o !== f && o.name === f.name && answers[k(o)]?.on)) return false
    return f.on
  }
  return <>
    {panel && createPortal(<p className="tip">{list === null ? 'Looking for fields…' : list.length ? `${list.length} fields. Tap one on the page to fill it in.` : 'This PDF has no fillable fields. Use “Edit PDF” to type anywhere on the page.'}</p>, panel)}
    <div className="scroll stage column" ref={area}>{doc.pages.map((pg, i) => {
      const s = w / pg.w
      return <PageView key={i} doc={doc} page={i} width={w}>{list?.filter(f => f.page === i).map(f => {
        const st = { left: f.rect[0] * s, top: f.rect[1] * s, width: (f.rect[2] - f.rect[0]) * s, height: (f.rect[3] - f.rect[1]) * s }
        const v = answers[k(f)]?.value ?? f.value
        const p = { className: 'field', style: { ...st, fontSize: Math.min(13 * s, st.height * 0.68) }, 'aria-label': f.label || f.name, disabled: f.readOnly }
        if (f.kind === 'check' || f.kind === 'radio') return <button key={k(f)} {...p} role={f.kind === 'check' ? 'checkbox' : 'radio'} aria-checked={isOn(f)} onClick={() => put(f, { on: f.kind === 'radio' ? true : !isOn(f) })}>{isOn(f) ? (f.kind === 'check' ? '✓' : '●') : ''}</button>
        if (f.kind === 'choice') return <select key={k(f)} {...p} value={v} onChange={e => put(f, { value: e.target.value })}>{!f.options.includes(v) && <option>{v}</option>}{f.options.map(o => <option key={o}>{o}</option>)}</select>
        if (f.kind === 'multiline') return <textarea key={k(f)} {...p} style={{ ...st, fontSize: 11 * s }} value={v} onChange={e => put(f, { value: e.target.value })} />
        return <input key={k(f)} {...p} value={v} maxLength={f.maxLen || undefined} onChange={e => put(f, { value: e.target.value })} />
      })}</PageView>
    })}</div>
  </>
}

// ---------- scan ----------

type Shot = { id: number; name: string; bytes: Uint8Array; w: number; h: number; corners: [number, number][]; turn: number }
export type ScanHandle = { run: (v: { look: string; paper: 'fit' | 'a4' }, step: (n: number) => void) => Promise<Uint8Array> }
let shots = 0

/** Finds a bright sheet on a darker table: brightest region, then its four extreme corners. */
async function corners(bmp: ImageBitmap): Promise<[number, number][]> {
  const k = 240 / Math.max(bmp.width, bmp.height), w = Math.round(bmp.width * k), h = Math.round(bmp.height * k)
  const c = new OffscreenCanvas(w, h), x = c.getContext('2d')!
  x.filter = 'blur(1.5px)'
  x.drawImage(bmp, 0, 0, w, h)
  const d = x.getImageData(0, 0, w, h).data, g = new Uint8Array(w * h), hist = new Array(256).fill(0)
  for (let i = 0; i < g.length; i++) { g[i] = 0.3 * d[i * 4] + 0.59 * d[i * 4 + 1] + 0.11 * d[i * 4 + 2]; hist[g[i]]++ }
  let sum = 0, sb = 0, wb = 0, best = 0, cut = 128
  hist.forEach((n, i) => { sum += i * n })
  for (let i = 0; i < 256; i++) { wb += hist[i]; sb += i * hist[i]; const wf = g.length - wb; if (!wb || !wf) continue; const v = wb * wf * (sb / wb - (sum - sb) / wf) ** 2; if (v > best) { best = v; cut = i } }
  const seen = new Uint8Array(g.length)
  let big: number[] = []
  for (let s = 0; s < g.length; s++) {
    if (seen[s] || g[s] <= cut) continue
    const q = [s]; seen[s] = 1
    for (let i = 0; i < q.length; i++) { const p = q[i], px = p % w; for (const n of [p - w, p + w, px ? p - 1 : -1, px < w - 1 ? p + 1 : -1]) if (n >= 0 && n < g.length && !seen[n] && g[n] > cut) { seen[n] = 1; q.push(n) } }
    if (q.length > big.length) big = q
  }
  const full: [number, number][] = [[0, 0], [bmp.width, 0], [bmp.width, bmp.height], [0, bmp.height]]
  if (big.length < g.length * 0.15) return full
  const ext = (f: (x: number, y: number) => number) => { let b = -Infinity, o = 0; for (const p of big) { const v = f(p % w, Math.floor(p / w)); if (v > b) { b = v; o = p } } return [((o % w) + 0.5) / k, (Math.floor(o / w) + 0.5) / k] as [number, number] }
  const r = [ext((a, b) => -a - b), ext((a, b) => a - b), ext((a, b) => a + b), ext((a, b) => b - a)] as [number, number][]
  const area = Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % 4]; return s + p[0] * q[1] - q[0] * p[1] }, 0)) / 2
  // A real sheet fills its own outline. Anything ragged is a bad guess.
  return area * k * k > big.length * 0.8 && area * k * k < big.length * 1.35 ? r : full
}

async function finishScan(jpg: Uint8Array, look: string, turn: number): Promise<Uint8Array> {
  const b = await createImageBitmap(new Blob([jpg as BlobPart]))
  const side = turn % 180 !== 0
  const c = new OffscreenCanvas(side ? b.height : b.width, side ? b.width : b.height), x = c.getContext('2d')!
  x.translate(c.width / 2, c.height / 2); x.rotate((turn * Math.PI) / 180); x.drawImage(b, -b.width / 2, -b.height / 2); x.resetTransform()
  if (look !== 'photo') {
    // Divide by the paper's own brightness so shadows and yellow light disappear
    const sw = Math.max(8, Math.round(c.width / 40)), sh = Math.max(8, Math.round(c.height / 40))
    const small = new OffscreenCanvas(sw, sh), sx = small.getContext('2d')!
    sx.drawImage(c, 0, 0, sw, sh)
    const sd = sx.getImageData(0, 0, sw, sh), src = sd.data.slice()
    for (let y = 0; y < sh; y++) for (let i = 0; i < sw; i++) for (let ch = 0; ch < 3; ch++) { let m = 0; for (let v = -2; v <= 2; v++) for (let u = -2; u <= 2; u++) { const a = Math.min(sw - 1, Math.max(0, i + u)), e = Math.min(sh - 1, Math.max(0, y + v)); m = Math.max(m, src[(e * sw + a) * 4 + ch]) } sd.data[(y * sw + i) * 4 + ch] = m }
    sx.putImageData(sd, 0, 0)
    const bg = new OffscreenCanvas(c.width, c.height), bx = bg.getContext('2d')!
    bx.imageSmoothingQuality = 'high'; bx.drawImage(small, 0, 0, c.width, c.height)
    const im = x.getImageData(0, 0, c.width, c.height), d = im.data, p = bx.getImageData(0, 0, c.width, c.height).data
    for (let i = 0; i < d.length; i += 4) {
      for (let ch = 0; ch < 3; ch++) { const t = d[i + ch] / Math.max(40, p[i + ch]); d[i + ch] = 255 * Math.max(0, Math.min(1, (t - 0.12) / 0.76)) }
      if (look === 'bw') { const l = 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]; d[i] = d[i + 1] = d[i + 2] = Math.max(0, Math.min(255, (l - 128) * 2.6 + 150)) }
    }
    x.putImageData(im, 0, 0)
  }
  return new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.92 })).arrayBuffer())
}

export function ScanSpace({ docs, handle, panel, pick }: { docs: Doc[]; handle: (h: ScanHandle) => void; panel: HTMLElement | null; pick: () => void }) {
  const [list, setList] = useState<Shot[]>([])
  const [cur, setCur] = useState(0)
  const [busy, setBusy] = useState(false)
  const [area, room] = useSize<HTMLDivElement>()
  const cam = useRef<HTMLInputElement>(null), taken = useRef(new Set<string>())
  const add = async (name: string, raw: Uint8Array) => {
    // Bake in the camera's rotation so corners and pixels agree
    const r = await readImage(name, raw)
    const b = await createImageBitmap(new Blob([r.bytes as BlobPart]))
    const c = new OffscreenCanvas(b.width, b.height)
    c.getContext('2d')!.drawImage(b, 0, 0)
    const bytes = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.97 })).arrayBuffer())
    const s: Shot = { id: ++shots, name, bytes, w: b.width, h: b.height, corners: await corners(b), turn: 0 }
    setList(l => { setCur(l.length); return [...l, s] })
  }
  useEffect(() => { void (async () => { for (const d of docs) if (d.kind === 'image' && !taken.current.has(d.id)) { taken.current.add(d.id); setBusy(true); try { await add(d.name, d.bytes) } finally { setBusy(false) } } })() }, [docs])
  useEffect(() => { handle({ run: async (v, step) => {
    if (!list.length) throw new Error('Take or choose a photo first.')
    const out = []
    for (const s of list) { out.push({ bytes: await finishScan(await engine.warp(s.bytes, s.corners), v.look, s.turn), orient: 1 }); step(out.length / list.length) }
    return engine.imagesToPdf(out, { paper: v.paper === 'a4' ? [595.28, 841.89] : null, margin: 0, orientation: 'auto' })
  } }) }, [list, handle])
  const s = list[cur]
  const w = s ? fit(room, s) : 0, k = s ? w / s.w : 1
  const move = (e: React.PointerEvent, i: number) => {
    e.preventDefault()
    const p = s.corners[i], x0 = e.clientX, y0 = e.clientY
    track(ev => setList(l => l.map(q => (q.id === s.id ? { ...q, corners: q.corners.map((c, n) => (n === i ? [Math.max(0, Math.min(s.w, p[0] + (ev.clientX - x0) / k)), Math.max(0, Math.min(s.h, p[1] + (ev.clientY - y0) / k))] : c)) as [number, number][] } : q))))
  }
  return <>
    <input ref={cam} hidden type="file" accept="image/*" capture="environment" onChange={async e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { setBusy(true); try { await add('scan.jpg', new Uint8Array(await f.arrayBuffer())) } finally { setBusy(false) } } }} />
    {panel && createPortal(<><div className="row"><button className="ghost" onClick={() => cam.current?.click()}><Camera /> Take photo</button><button className="ghost" onClick={pick}><Images /> Choose photos</button></div>
      <p className="tip">{busy ? 'Finding the edges of the paper…' : s ? 'Drag the yellow corners onto the corners of the paper.' : 'Lay the paper on a darker surface for the best edges.'}</p></>, panel)}
    {s && <div className="matbar"><span className="count">Photo {cur + 1} of {list.length}</span><button title="Turn" onClick={() => setList(l => l.map(q => (q.id === s.id ? { ...q, turn: (q.turn + 90) % 360 } : q)))}><RotateCw /><i>{s.turn ? s.turn + '°' : 'Turn'}</i></button><button title="Remove" onClick={() => { setList(l => l.filter(q => q.id !== s.id)); setCur(c => Math.max(0, c - 1)) }}><Trash2 /></button><span className="push" /><Pager page={cur} total={list.length} set={setCur} /></div>}
    <div className="scroll stage" ref={area}>{s ? <div className="page shot" style={{ width: w, height: s.h * k }}><img src={urlOf(s.bytes)} alt="" style={{ transform: '' }} /><svg viewBox={`0 0 ${w} ${s.h * k}`}><path d={`M0 0H${w}V${s.h * k}H0ZM${s.corners.map(c => c.map(x => x * k)).join('L')}Z`} fillRule="evenodd" fill="#04231cb0" /><polygon points={s.corners.map(c => c.map(x => x * k)).join(' ')} fill="none" stroke="#ffcb2e" strokeWidth="2" />{s.corners.map((c, i) => <circle key={i} cx={c[0] * k} cy={c[1] * k} r="13" fill="#ffcb2e88" stroke="#ffcb2e" strokeWidth="3" style={{ cursor: 'grab', touchAction: 'none' }} onPointerDown={e => move(e, i)} />)}</svg></div>
      : <button className="empty" onClick={() => cam.current?.click()}><Camera /><b>Photograph a page</b><span>Quire finds the edges, straightens it and cleans up shadows.</span></button>}</div>
  </>
}

// ---------- compare ----------

export function Compare({ docs: [a, b], panel }: { docs: Doc[]; panel: HTMLElement | null }) {
  const [page, setPage] = useState(0)
  const [area, room] = useSize<HTMLDivElement>()
  const [res, setRes] = useState<{ add: number; del: number; parts: { value: string; added?: boolean; removed?: boolean }[]; px: number } | null>(null)
  const [changed, setChanged] = useState<number[] | null>(null)
  const over = useRef<HTMLCanvasElement>(null)
  const total = Math.max(a.pages.length, b.pages.length)
  useEffect(() => {
    let live = true
    void (async () => {
      const out: number[] = []
      for (let i = 0; i < total && live; i++) {
        if (i >= a.pages.length || i >= b.pages.length) { out.push(i); continue }
        const [x, y] = await Promise.all([engine.render(a.id, i, 0.6), engine.render(b.id, i, 0.6)])
        if (x.w !== y.w || x.h !== y.h) { out.push(i); continue }
        let n = 0
        for (let p = 0; p < x.data.length; p += 4) if (Math.abs(x.data[p] - y.data[p]) + Math.abs(x.data[p + 1] - y.data[p + 1]) + Math.abs(x.data[p + 2] - y.data[p + 2]) > 60) n++
        if (n > 3) out.push(i)
      }
      if (live) { setChanged(out); if (out.length) setPage(out[0]) }
    })()
    return () => { live = false }
  }, [a.id, b.id, total])
  useEffect(() => {
    let live = true
    setRes(null)
    void (async () => {
      const has = [page < a.pages.length, page < b.pages.length]
      const [ta, tb] = await Promise.all([has[0] ? engine.plainText(a.id, page) : '', has[1] ? engine.plainText(b.id, page) : ''])
      const parts = diffWords(ta.replace(/\s+/g, ' '), tb.replace(/\s+/g, ' '))
      const words = (k: 'added' | 'removed') => parts.filter(p => p[k]).reduce((n, p) => n + p.value.trim().split(/\s+/).filter(Boolean).length, 0)
      let px = 0
      if (has[0] && has[1]) {
        const [x, y] = await Promise.all([engine.render(a.id, page, 1.5), engine.render(b.id, page, 1.5)])
        const c = over.current
        if (!live || !c) return
        c.width = y.w; c.height = y.h
        const o = new ImageData(y.w, y.h)
        for (let r = 0; r < y.h; r++) for (let q = 0; q < y.w; q++) {
          const j = (r * y.w + q) * 4, i = (r * x.w + q) * 4
          const d = r >= x.h || q >= x.w ? 999 : Math.abs(x.data[i] - y.data[j]) + Math.abs(x.data[i + 1] - y.data[j + 1]) + Math.abs(x.data[i + 2] - y.data[j + 2])
          if (d > 60) { px++; for (const [u, v] of [[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1]]) { const t = ((r + v) * y.w + q + u) * 4; if (t >= 0 && t < o.data.length) { o.data[t] = 230; o.data[t + 1] = 40; o.data[t + 2] = 60; o.data[t + 3] = 150 } } }
        }
        c.getContext('2d')!.putImageData(o, 0, 0)
      }
      if (live) setRes({ add: words('added'), del: words('removed'), parts, px })
    })()
    return () => { live = false }
  }, [a, b, page])
  const side = room.w > 640
  const width = (d: Doc) => { const pg = d.pages[page]; return Math.max(140, Math.min(side ? room.w / 2 - 28 : room.w - 32, side ? ((room.h - 60) * pg.w) / pg.h : 900)) }
  return <>
    {panel && createPortal(<>
      <p className="tip" role="status">{changed === null ? 'Checking every page…' : changed.length ? `${changed.length} of ${total} pages changed.` : 'These two files look identical.'}</p>
      {!!changed?.length && <div className="chips">{changed.map(p => <button key={p} aria-pressed={p === page} onClick={() => setPage(p)}>Page {p + 1}</button>)}</div>}
      {res && <div className="diff"><h3>Page {page + 1} text</h3>{res.add + res.del ? <p>{res.parts.map((p, i) => p.added ? <ins key={i}>{p.value}</ins> : p.removed ? <del key={i}>{p.value}</del> : <span key={i}>{p.value.length > 120 ? p.value.slice(0, 50) + ' … ' + p.value.slice(-50) : p.value}</span>)}</p> : <p>{res.px ? 'The words match. Something visual changed.' : 'No differences.'}</p>}</div>}
    </>, panel)}
    <div className="matbar"><span className="push" /><Pager page={page} total={total} set={setPage} /><span className="push" /></div>
    <div className="scroll stage pair" ref={area}>{[a, b].map((d, i) => <figure key={d.id}><figcaption title={d.name}>{d.name}</figcaption>{page < d.pages.length ? <PageView key={page} doc={d} page={page} width={width(d)}>{i === 1 && <canvas ref={over} className="over" />}</PageView> : <p className="none">No page {page + 1}</p>}</figure>)}</div>
  </>
}
