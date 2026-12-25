'use client'
import { useEffect, useRef, useState } from 'react'
import { Highlighter, PenLine, RotateCcw } from 'lucide-react'

const START = [{ tool: 'marker', d: 'M43 227 C120 224 220 229 330 226' }]
/** The page on the hero mat. Visitors can mark it and sign it, like in the app. */
export default function Sheet() {
  const [tool, setTool] = useState('marker'), [marks, setMarks] = useState(START), [live, setLive] = useState(null), svg = useRef(null), pts = useRef(null)
  const at = e => { const r = svg.current.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * 420, ((e.clientY - r.top) / r.height) * 560] }
  const line = p => 'M' + p.map(q => q.map(n => n.toFixed(1)).join(' ')).join('L')
  const down = e => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); const p = at(e); pts.current = [p, [p[0] + 0.1, p[1]]]; setLive(line(pts.current)) }
  const move = e => { if (!pts.current) return; for (const v of e.nativeEvent.getCoalescedEvents?.() ?? [e]) pts.current.push(at(v)); setLive(line(pts.current)) }
  const up = () => { if (!pts.current) return; const d = line(pts.current), long = pts.current.length > 3; pts.current = null; setLive(null); if (long) setMarks(m => [...m.slice(-40), { tool, d }]) }
  // On phones a sideways stroke draws and an up or down swipe still scrolls the page
  useEffect(() => { const el = svg.current, stop = e => { if (pts.current && tool === 'pen') e.preventDefault() }; el.addEventListener('touchmove', stop, { passive: false }); return () => el.removeEventListener('touchmove', stop) }, [tool])
  return <div className="sheetwrap"><div className="under two" /><div className="under one" />
    <svg ref={svg} className={'sheet ' + tool} viewBox="0 0 420 560" role="img" aria-label="A sample page you can highlight and sign" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { pts.current = null; setLive(null) }}>
      <path d="M0 0h352l68 68v492H0Z" fill="#fff" /><path d="M352 0l68 68h-68Z" fill="#cfe0d8" />
      <g className="words"><text x="46" y="86" className="big">Site report</text><text x="46" y="112" className="soft">Try the marker and the pen on this page</text>
        {['The wall is out of plumb by 4 mm at the top.', 'That is inside the limit for this height.', 'Weep holes are clear on the lower row.', 'Two on the upper row need cleaning before', 'the backfill goes in on Thursday.'].map((t, i) => <text key={t} x="46" y={164 + i * 27 + (i > 1 ? 14 : 0)}>{t}</text>)}</g>
      <g className="wall"><path d="M96 440V342h22l14 78h92v20H52v-20h44" /><path d="M150 348h170M160 362h26M160 380h42M160 398h58" /></g>
      <path d="M210 476h164" className="rule" /><text x="210" y="495" className="soft">Sign here</text>
      <g className="ink">{marks.map((m, i) => <path key={i + m.d.slice(0, 24)} d={m.d} className={m.tool + (m === START[0] ? ' first' : '')} pathLength={m === START[0] ? 1 : undefined} />)}{live && <path d={live} className={tool} />}</g>
    </svg>
    <div className="tray" role="group" aria-label="Try it"><button aria-pressed={tool === 'marker'} onClick={() => setTool('marker')}><Highlighter /> Marker</button><button aria-pressed={tool === 'pen'} onClick={() => setTool('pen')}><PenLine /> Pen</button><button onClick={() => setMarks([])} aria-label="Clear the page"><RotateCcw /></button></div></div>
}
