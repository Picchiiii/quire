'use client'
import { useEffect, useRef, useState } from 'react'
import { trim } from './ink'

/** Draw or type a signature. */
export function Pad({ close, done }) {
  const box = useRef(null), dlg = useRef(null), [way, setWay] = useState('draw'), [text, setText] = useState(''), [err, setErr] = useState(''), last = useRef(null)
  useEffect(() => { dlg.current.showModal() }, [])
  useEffect(() => { const c = box.current, r = c.getBoundingClientRect(); c.width = r.width * 3; c.height = r.height * 3 }, [way])
  useEffect(() => {
    if (way !== 'type') return
    const c = box.current, x = c.getContext('2d'); let s = c.height * 0.5
    x.clearRect(0, 0, c.width, c.height); x.fillStyle = '#14213d'; x.textBaseline = 'middle'; x.textAlign = 'center'
    const font = () => { x.font = `italic ${s}px "Segoe Script", "Snell Roundhand", "Dancing Script", "Brush Script MT", cursive` }
    font(); while (s > 20 && x.measureText(text).width > c.width * 0.9) { s *= 0.93; font() }
    x.fillText(text, c.width / 2, c.height / 2)
  }, [text, way])
  const at = e => { const r = box.current.getBoundingClientRect(); return [(e.clientX - r.left) * 3, (e.clientY - r.top) * 3] }
  const down = e => { if (way !== 'draw') return; e.currentTarget.setPointerCapture(e.pointerId); last.current = at(e); move(e) }
  const move = e => {
    if (!last.current) return
    const x = box.current.getContext('2d')
    x.strokeStyle = '#14213d'; x.lineWidth = 8; x.lineCap = x.lineJoin = 'round'
    for (const v of e.nativeEvent.getCoalescedEvents?.() ?? [e]) { const p = at(v), o = last.current; x.beginPath(); x.moveTo(...o); x.lineTo(p[0] + 0.01, p[1]); x.stroke(); last.current = p }
  }
  return <dialog ref={dlg} className="pad" onClose={close} onCancel={close} aria-label="Your signature">
    <div className="seg" role="group" aria-label="How to sign">{[['draw', 'Draw'], ['type', 'Type']].map(([k, t]) => <button key={k} aria-pressed={way === k} onClick={() => { setWay(k); setErr('') }}>{t}</button>)}</div>
    {way === 'type' && <input value={text} onChange={e => setText(e.target.value)} placeholder="Your name" aria-label="Your name" maxLength={60} autoFocus />}
    <canvas key={way} ref={box} onPointerDown={down} onPointerMove={move} onPointerUp={() => (last.current = null)} onPointerCancel={() => (last.current = null)} />
    {err && <p className="error" role="alert">{err}</p>}
    <div className="row"><button className="ghost" onClick={close}>Cancel</button>{way === 'draw' && <button className="ghost" onClick={() => box.current.getContext('2d').clearRect(0, 0, 9999, 9999)}>Clear</button>}
      <button className="go" onClick={async () => { const s = await trim(box.current); s ? done(s) : setErr(way === 'draw' ? 'Sign in the box first.' : 'Type your name first.') }}>Place on page</button></div>
  </dialog>
}
