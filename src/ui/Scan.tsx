// Scan documents: from the live camera, or from photos you already have.
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, ArrowRight, Camera as Cam, Images, Maximize, RefreshCw, RotateCw, ScanSearch, Trash2 } from 'lucide-react'
import { ocr, readImage } from '../convert'
import { engine } from '../engine/client'
import { type Look, type Page, scanner } from '../scan/client'
import type { Found, Pt } from '../scan/find'
import * as platform from '../platform'
import { type Doc, type Out, load } from '../store'
import type { Vals } from '../tools'
import { Camera } from './Camera'
import { track } from './Spaces'
import type { JobRef } from './job'
import { useSize } from './Page'

type Shot = Page & { name: string; url: string; w: number; h: number; auto: Found['corners']; found: boolean }
const LOOKS: [Look, string][] = [['magic', 'Clean colour'], ['light', 'Soft'], ['grey', 'Greyscale'], ['bw', 'Black and white'], ['photo', 'Original']]
// Scans outlive the screen, so pressing Back doesn't throw away twenty pages
let kept: Shot[] = [], ids = 0
const used = new Set<string>()

const made = new Map<string, Promise<string>>()
const pageOf = ({ id, photo, corners, turn, look, ink }: Shot): Page => ({ id, photo, corners, turn, look, ink })
/** A small version of the finished scan. Recent ones are remembered. */
function useMade(s: Shot | undefined, max: number, look = s?.look, wait = 0) {
  const [url, set] = useState(''), key = s ? [s.id, s.corners, s.turn, look, s.ink, max].join('|') : ''
  useEffect(() => {
    if (!s) return set('')
    let live = true
    const t = setTimeout(() => {
      let p = made.get(key)
      if (!p) {
        made.set(key, (p = scanner.make({ ...pageOf(s), look: look! }, max, 0.88).then(b => URL.createObjectURL(b)))); p.catch(() => made.delete(key))
        if (made.size > 160) { const [k, old] = made.entries().next().value!; made.delete(k); void old.then(u => URL.revokeObjectURL(u), () => {}) }
      }
      p.then(u => { if (live) set(u) }, () => {})
    }, made.has(key) ? 0 : wait)
    return () => { live = false; clearTimeout(t) }
  }, [key])
  return url
}
const Thumb = ({ s, look }: { s: Shot; look?: Look }) => { const u = useMade(s, 200, look ?? s.look, 120); return u ? <img src={u} alt="" draggable={false} /> : <i className="wait" /> }

export function ScanSpace({ docs, v, set, panel, job, pick, start }: { docs: Doc[]; v: Vals; set: (k: string, x: unknown) => void; panel: HTMLElement | null; job: JobRef; pick: () => void; start: boolean }) {
  const [list, setList] = useState<Shot[]>(kept), [cur, setCur] = useState(0), [edges, setEdges] = useState(false), [busy, setBusy] = useState(0), [fault, setFault] = useState('')
  const [cam, setCam] = useState<'' | 'add' | 'swap'>(start ? 'add' : ''), [hasCam, setHasCam] = useState(platform.kind === 'android'), [lens, setLens] = useState<{ x: number; y: number } | null>(null)
  const [area, room] = useSize<HTMLDivElement>(), rail = useRef<HTMLOListElement>(null)
  kept = list
  const s = list[Math.min(cur, list.length - 1)], put = (f: Partial<Shot>, all = false) => setList(l => l.map(q => (all || q.id === s!.id ? { ...q, ...f } : q)))
  useEffect(() => { void navigator.mediaDevices?.enumerateDevices().then(l => { if (l.some(d => d.kind === 'videoinput')) setHasCam(true) }, () => {}) }, [])

  const add = async (name: string, raw: Uint8Array, swap?: number) => {
    setBusy(n => n + 1); setFault('')
    try {
      const r = await readImage(name, raw), id = ++ids, last = kept[kept.length - 1]
      const got = await scanner.load(id, new Blob([r.bytes as BlobPart], { type: r.bytes[0] === 0xff ? 'image/jpeg' : 'image/png' }), r.orient === 1)
      const n: Shot = { id, name, ...got, url: URL.createObjectURL(got.photo), auto: got.corners, turn: 0, look: last?.look ?? 'magic', ink: last?.ink ?? 0 }
      const i = swap === undefined ? -1 : kept.findIndex(q => q.id === swap)
      if (i >= 0) { n.look = kept[i].look; n.ink = kept[i].ink; URL.revokeObjectURL(kept[i].url) }
      // Written straight to the shared list, so quick shots one after another each land in order
      setList(kept = i >= 0 ? kept.map((q, k) => (k === i ? n : q)) : [...kept, n])
      setCur(i >= 0 ? i : kept.length - 1); setEdges(false)
    } catch (e) { setFault(`${name} couldn't be read. ${(e as Error).message}`) } finally { setBusy(n => n - 1) }
  }
  const line = useRef(Promise.resolve())
  const queue = (fn: () => Promise<void>) => { line.current = line.current.then(fn) }
  useEffect(() => { for (const d of docs) if (d.kind === 'image' && !used.has(d.id)) { used.add(d.id); queue(() => add(d.name, d.bytes)) } }, [docs])
  useEffect(() => { rail.current?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [cur, list.length])

  job.current = { run: async (step): Promise<Out[]> => {
    await line.current
    if (!kept.length) throw new Error(hasCam ? 'Scan or choose a page first.' : 'Choose a photo first.')
    const day = 'Scan ' + new Date().toLocaleDateString('en-CA'), jpg = v.as === 'jpg', text = !jpg && v.text, share = text ? 0.35 : 0.95, out: { bytes: Uint8Array; orient: number }[] = []
    if (text && !v.lang?.length) throw new Error('Pick at least one language.')
    for (const q of kept) {
      const whole = q.corners.every(([x, y]) => (x < 1 || x > q.w - 1) && (y < 1 || y > q.h - 1)), as = q.look === 'photo' && whole && !q.turn && q.photo.type === 'image/jpeg' ? q.photo : await scanner.make(pageOf(q), 5000, 0.93)
      out.push({ bytes: new Uint8Array(await as.arrayBuffer()), orient: 1 }); step((out.length / kept.length) * share)
    }
    if (jpg) return out.map((o, i) => ({ name: `${day}${out.length > 1 ? ' ' + (i + 1) : ''}.jpg`, bytes: o.bytes }))
    let bytes = v.paper === 'card' ? await engine.cards(out) : await engine.imagesToPdf(out, { paper: v.paper === 'a4' ? [595.28, 841.89] : null, margin: 0, orientation: 'auto' }), note: string | undefined
    if (text) {
      const d = await load(day + '.pdf', bytes)
      try { const r = await ocr(d, v.lang, false, n => step(share + n * (1 - share))); bytes = r.bytes; note = r.note } catch (e) { note = `The scan is ready, but its text isn't searchable. ${(e as Error).message}` } finally { void engine.close(d.id) }
    }
    return [{ name: day + '.pdf', bytes, note }]
  } }

  const wipe = () => { list.forEach(q => URL.revokeObjectURL(q.url)); setList(kept = []); setCur(0) }
  const drop = () => { URL.revokeObjectURL(s!.url); setList(l => l.filter(q => q !== s)); setCur(c => Math.max(0, Math.min(c, list.length - 2))) }
  const shift = (d: number) => { const i = list.indexOf(s!); setList(l => { const n = [...l], [x] = n.splice(i, 1); n.splice(i + d, 0, x); return n }); setCur(i + d) }
  const lastUrl = useMade(list[list.length - 1], 200), big = useMade(edges ? undefined : s, 1600)
  const k = s ? Math.max(0.01, Math.min((room.w - 32) / s.w, (room.h - 32) / s.h, 1000 / s.w)) : 1, W = s ? s.w * k : 0, H = s ? s.h * k : 0
  const drag = (e: React.PointerEvent, which: number[]) => {
    e.preventDefault(); e.stopPropagation()
    const from = s!.corners, x0 = e.clientX, y0 = e.clientY, show = (c: Pt[]) => setLens({ x: which.reduce((n, i) => n + c[i][0], 0) / which.length, y: which.reduce((n, i) => n + c[i][1], 0) / which.length })
    show(from)
    track(ev => { const c = from.map((p, i) => (which.includes(i) ? [Math.max(0, Math.min(s!.w, p[0] + (ev.clientX - x0) / k)), Math.max(0, Math.min(s!.h, p[1] + (ev.clientY - y0) / k))] : p)) as Found['corners']; show(c); put({ corners: c }) }, () => setLens(null))
  }
  const nudge = (e: React.KeyboardEvent, which: number[]) => { const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!d) return; e.preventDefault(); const q = (e.shiftKey ? 20 : 3) / k; put({ corners: s!.corners.map((p, i) => (which.includes(i) ? [Math.max(0, Math.min(s!.w, p[0] + d[0] * q)), Math.max(0, Math.min(s!.h, p[1] + d[1] * q))] : p)) as Found['corners'] }) }
  const P = s?.corners.map(c => [c[0] * k, c[1] * k] as Pt) ?? [], NAME = ['Top left', 'Top right', 'Bottom right', 'Bottom left'], SIDE = ['Top', 'Right', 'Bottom', 'Left']
  const camera = () => setCam('add')
  return <>
    {cam && <Camera count={list.length + busy} last={lastUrl} card={v.paper === 'card'} setCard={b => set('paper', b ? 'card' : 'fit')} once={cam === 'swap'} close={() => setCam('')} pick={pick}
      shot={b => { const swap = cam === 'swap' ? s?.id : undefined; queue(async () => add('camera.jpg', new Uint8Array(await b.arrayBuffer()), swap)); if (cam === 'swap') setCam('') }} />}
    {panel && createPortal(<>
      <div className="row">{hasCam && <button className={platform.kind === 'android' && !list.length ? 'go' : 'ghost'} onClick={camera}><Cam /> {list.length ? 'Scan more' : 'Open camera'}</button>}<button className="ghost" onClick={pick}><Images /> {list.length ? 'Add photos' : 'Choose photos'}</button></div>
      {fault && <p className="error" role="alert">{fault}</p>}
      {busy > 0 ? <p className="tip" role="status">Finding the page…</p> : s && !s.found && s.corners === s.auto && <p className="tip">No page edges stood out, so the whole photo is used. Open Edges to set them yourself.</p>}
      {s && <><fieldset className="opt looks"><legend>Look</legend><div>{LOOKS.map(([l, n]) => <button type="button" key={l} aria-pressed={s.look === l} onClick={() => { put({ look: l }); setEdges(false) }}><span><Thumb s={s} look={l} /></span>{n}</button>)}</div></fieldset>
        {s.look !== 'photo' && <div className="opt range"><label htmlFor="scan-ink">Writing<output>{s.ink === 0 ? 'Normal' : s.ink > 0 ? 'Darker' : 'Lighter'}</output></label><input id="scan-ink" type="range" min={-50} max={50} step={5} value={s.ink} onChange={e => { put({ ink: +e.target.value }); setEdges(false) }} /></div>}
        {list.length > 1 && <div className="row"><button className="ghost" disabled={list.every(q => q.look === s.look && q.ink === s.ink)} onClick={() => put({ look: s.look, ink: s.ink }, true)}>Use this look on all pages</button><button className="ghost" onClick={wipe}><Trash2 /> Clear all</button></div>}</>}
    </>, panel)}
    {s && <div className="matbar">
      <span className="modes" role="group" aria-label="View"><button aria-pressed={!edges} onClick={() => setEdges(false)}>Scan</button><button aria-pressed={edges} onClick={() => setEdges(true)}>Edges</button></span>
      {edges ? <><button title="Find the edges again" onClick={() => put({ corners: s.auto })}><ScanSearch /><i>Find edges</i></button><button title="Use the whole photo" onClick={() => put({ corners: [[0, 0], [s.w, 0], [s.w, s.h], [0, s.h]] })}><Maximize /><i>Whole photo</i></button></>
        : <><button title="Turn" onClick={() => put({ turn: (s.turn + 90) % 360 })}><RotateCw /><i>Turn</i></button>{hasCam && <button title="Take this page again" onClick={() => setCam('swap')}><RefreshCw /><i>Retake</i></button>}<button title="Delete this page" onClick={drop}><Trash2 /></button></>}
    </div>}
    <div className="scroll stage" ref={area}>{!s ? <button className="empty" disabled={busy > 0} onClick={hasCam && platform.kind === 'android' ? camera : pick}><Cam /><b>{busy ? 'Finding the page…' : platform.kind === 'android' ? 'Scan a page' : 'Turn photos into scans'}</b><span>{platform.kind === 'android' ? 'Hold the phone over the paper. Quire finds the page, takes the picture and cleans it up.' : 'Drop photos of paper here. Quire finds each page, straightens it and cleans up shadows.'}</span></button>
      : edges ? <div className="page shot" style={{ width: W, height: H }}><img src={s.url} alt="Your photo" draggable={false} />
        <svg viewBox={`0 0 ${W} ${H}`}><path d={`M0 0H${W}V${H}H0ZM${P.join('L')}Z`} fillRule="evenodd" fill="#04231cb0" /><polygon points={P.join(' ')} fill="none" stroke="#ffcb2e" strokeWidth="2" />
          {P.map((p, i) => { const q = P[(i + 1) % 4], w = [i, (i + 1) % 4], x = (p[0] + q[0]) / 2, y = (p[1] + q[1]) / 2, a = (Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI; return <g key={'s' + i} className="grab" tabIndex={0} role="button" aria-label={`${SIDE[i]} edge. Move with the arrow keys`} onPointerDown={e => drag(e, w)} onKeyDown={e => nudge(e, w)}><circle cx={x} cy={y} r="22" fill="transparent" /><rect x={x - 14} y={y - 5} width="28" height="10" rx="5" fill="#ffcb2e" stroke="#2b2100" transform={`rotate(${a} ${x} ${y})`} /></g> })}
          {P.map((p, i) => <g key={i} className="grab" tabIndex={0} role="button" aria-label={`${NAME[i]} corner. Move with the arrow keys`} onPointerDown={e => drag(e, [i])} onKeyDown={e => nudge(e, [i])}><circle cx={p[0]} cy={p[1]} r="26" fill="transparent" /><circle cx={p[0]} cy={p[1]} r="12" fill="#ffcb2e66" stroke="#ffcb2e" strokeWidth="3" /></g>)}</svg>
        {lens && <div className="lens" style={{ [lens.x * k < W / 2 ? 'right' : 'left']: 8, backgroundImage: `url(${s.url})`, backgroundSize: `${W * 2.5}px ${H * 2.5}px`, backgroundPosition: `${65 - lens.x * k * 2.5}px ${65 - lens.y * k * 2.5}px` }} />}
      </div>
      : big ? <img className="scanned" style={{ maxWidth: room.w - 24, maxHeight: room.h - 24 }} src={big} alt={`Page ${list.indexOf(s) + 1}, finished`} /> : <i className="wait" />}</div>
    {list.length > 0 && <div className="reel"><button className="icon" aria-label="Move this page earlier" disabled={!cur} onClick={() => shift(-1)}><ArrowLeft /></button>
      <ol ref={rail}>{list.map((q, i) => <li key={q.id}><button aria-label={`Page ${i + 1}`} aria-current={q === s} onClick={() => setCur(i)}><Thumb s={q} /><b>{i + 1}</b></button></li>)}</ol>
      <button className="icon" aria-label="Move this page later" disabled={cur >= list.length - 1} onClick={() => shift(1)}><ArrowRight /></button></div>}
  </>
}
