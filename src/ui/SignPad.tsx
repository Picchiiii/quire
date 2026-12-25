import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { toB64 } from '../convert'

type Sig = { bytes: Uint8Array; w: number; h: number }
type Kept = { data: string; w: number; h: number }
const KEY = 'quire.signatures'
const kept = (): Kept[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') } catch { return [] } }
const HANDS = ['"Segoe Script","Dancing Script",cursive', '"Ink Free","Coming Soon",cursive', '"Gabriola","Lucida Handwriting",cursive']

/** Cuts away empty margins, and paper white when the source is a photo. */
async function trim(c: HTMLCanvasElement, photo: boolean): Promise<Sig | null> {
  const x = c.getContext('2d')!, im = x.getImageData(0, 0, c.width, c.height), d = im.data
  let a = c.width, b = c.height, e = -1, f = -1
  for (let y = 0; y < c.height; y++) for (let i = 0; i < c.width; i++) {
    const p = (y * c.width + i) * 4
    if (photo) { const l = 0.3 * d[p] + 0.59 * d[p + 1] + 0.11 * d[p + 2]; d[p + 3] = Math.min(d[p + 3], Math.max(0, Math.min(255, (175 - l) * 4))) }
    if (d[p + 3] > 20) { a = Math.min(a, i); e = Math.max(e, i); b = Math.min(b, y); f = Math.max(f, y) }
  }
  if (e < 0) return null
  const o = document.createElement('canvas')
  o.width = e - a + 9; o.height = f - b + 9
  x.putImageData(im, 0, 0)
  o.getContext('2d')!.drawImage(c, a - 4, b - 4, o.width, o.height, 0, 0, o.width, o.height)
  const blob = await new Promise<Blob>(r => o.toBlob(v => r(v!), 'image/png'))
  return { bytes: new Uint8Array(await blob.arrayBuffer()), w: o.width, h: o.height }
}

export function SignPad({ close, use }: { close: () => void; use: (s: Sig) => void }) {
  const [tab, setTab] = useState<'draw' | 'type' | 'photo'>('draw')
  const [ink, setInk] = useState('#14213d')
  const [name, setName] = useState('')
  const [hand, setHand] = useState(0)
  const [saved, setSaved] = useState(kept)
  const [keep, setKeep] = useState(true)
  const [msg, setMsg] = useState('')
  const cv = useRef<HTMLCanvasElement>(null), dlg = useRef<HTMLDialogElement>(null), strokes = useRef<{ x: number; y: number }[][]>([])
  useEffect(() => { dlg.current?.showModal() }, [])
  const paint = () => {
    const c = cv.current
    if (!c) return
    const x = c.getContext('2d')!
    x.clearRect(0, 0, c.width, c.height)
    x.strokeStyle = x.fillStyle = ink; x.lineCap = x.lineJoin = 'round'
    for (const s of strokes.current) {
      // Faster strokes get thinner, like a real pen
      let w = 9
      for (let i = 1; i < s.length; i++) {
        const v = Math.hypot(s[i].x - s[i - 1].x, s[i].y - s[i - 1].y)
        w += (Math.max(4.5, 12 - v * 0.16) - w) * 0.3
        x.lineWidth = w; x.beginPath()
        const m = (a: number, b: number) => (a + b) / 2
        if (i > 1) { x.moveTo(m(s[i - 2].x, s[i - 1].x), m(s[i - 2].y, s[i - 1].y)); x.quadraticCurveTo(s[i - 1].x, s[i - 1].y, m(s[i - 1].x, s[i].x), m(s[i - 1].y, s[i].y)) } else { x.moveTo(s[0].x, s[0].y); x.lineTo(m(s[0].x, s[1].x), m(s[0].y, s[1].y)) }
        x.stroke()
      }
      if (s.length === 1) { x.beginPath(); x.arc(s[0].x, s[0].y, 5, 0, 7); x.fill() }
    }
  }
  useEffect(paint, [ink, tab])
  const at = (e: { clientX: number; clientY: number }) => { const r = cv.current!.getBoundingClientRect(); return { x: ((e.clientX - r.left) / r.width) * 1400, y: ((e.clientY - r.top) / r.height) * 560 } }
  const finish = async (c: HTMLCanvasElement, photo = false) => {
    const s = await trim(c, photo)
    if (!s) { setMsg(photo ? 'No signature was found. Use dark ink on white paper.' : 'Sign in the box first.'); return }
    if (keep) { try { localStorage.setItem(KEY, JSON.stringify([{ data: toB64(s.bytes), w: s.w, h: s.h }, ...saved].slice(0, 6))) } catch { /* storage full: still usable now */ } }
    use(s)
  }
  const typed = () => {
    if (!name.trim()) { setMsg('Type your name first.'); return }
    const c = document.createElement('canvas'), x = c.getContext('2d')!
    c.width = 2600; c.height = 520
    x.font = `220px ${HANDS[hand]}`; x.fillStyle = ink; x.textBaseline = 'middle'
    x.fillText(name, 60, 260, 2480)
    void finish(c)
  }
  const photo = async (f: File) => {
    const b = await createImageBitmap(f), k = Math.min(1, 1800 / Math.max(b.width, b.height)), c = document.createElement('canvas')
    c.width = b.width * k; c.height = b.height * k
    c.getContext('2d')!.drawImage(b, 0, 0, c.width, c.height)
    void finish(c, true)
  }
  return (
    <dialog ref={dlg} className="sheet" onClose={close} aria-label="Your signature">
      <header><h2>Your signature</h2><button className="icon" onClick={close} aria-label="Close"><X /></button></header>
      {saved.length > 0 && <div className="saved">{saved.map((s, i) => <span key={i}><button aria-label="Use this signature" onClick={() => use({ bytes: Uint8Array.from(atob(s.data), c => c.charCodeAt(0)), w: s.w, h: s.h })}><img alt="" src={'data:image/png;base64,' + s.data} /></button><button className="icon" aria-label="Forget this signature" onClick={() => { const l = saved.filter((_, k) => k !== i); setSaved(l); localStorage.setItem(KEY, JSON.stringify(l)) }}><X /></button></span>)}</div>}
      <div className="opt seg"><div role="tablist">{(['draw', 'type', 'photo'] as const).map(t => <label key={t} className={tab === t ? 'on' : ''}><input type="radio" name="sigtab" checked={tab === t} onChange={() => { setTab(t); setMsg('') }} /><span>{{ draw: 'Draw', type: 'Type', photo: 'From a photo' }[t]}</span></label>)}</div></div>
      {tab === 'draw' && <canvas ref={cv} className="ink" width={1400} height={560} onPointerDown={e => {
        e.currentTarget.setPointerCapture(e.pointerId); strokes.current.push([at(e)]); paint(); setMsg('')
      }} onPointerMove={e => { if (e.buttons && strokes.current.length) { for (const q of e.nativeEvent.getCoalescedEvents?.() ?? [e]) strokes.current[strokes.current.length - 1].push(at(q)); paint() } }} />}
      {tab === 'type' && <div className="opt"><input value={name} autoFocus placeholder="Your name" aria-label="Your name" onChange={e => setName(e.target.value)} /><div className="hands">{HANDS.map((h, i) => <button key={h} aria-pressed={hand === i} style={{ fontFamily: h, color: ink }} onClick={() => setHand(i)}>{name || 'Your name'}</button>)}</div></div>}
      {tab === 'photo' && <label className="drop">Choose a photo of your signature on white paper. The paper is removed.<input type="file" accept="image/*" onChange={e => { const f = e.target.files?.[0]; if (f) void photo(f) }} /></label>}
      <p role="status" className="tip">{msg}</p>
      <div className="row">
        {tab !== 'photo' && <div className="inks">{['#14213d', '#1d4ed8', '#111111'].map(c => <button key={c} aria-label={{ '#14213d': 'Navy ink', '#1d4ed8': 'Blue ink', '#111111': 'Black ink' }[c]} aria-pressed={ink === c} style={{ background: c }} onClick={() => setInk(c)} />)}</div>}
        <label className="keep"><input type="checkbox" checked={keep} onChange={e => setKeep(e.target.checked)} /> Remember on this device</label>
        <span className="push" />
        {tab === 'draw' && <button className="ghost" onClick={() => { strokes.current = []; paint() }}>Clear</button>}
        {tab !== 'photo' && <button className="go" onClick={() => (tab === 'draw' ? finish(cv.current!) : typed())}>Use signature</button>}
      </div>
    </dialog>
  )
}
