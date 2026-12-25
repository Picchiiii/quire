import { useEffect, useRef, useState } from 'react'
import { engine } from '../engine/client'
import type { Mark } from '../engine/core'
import type { Doc } from '../store'

/** A PDF page drawn at the exact pixel density of the screen, only while it is near the viewport. */
export function PageView({ doc, page, width, rotate = 0, children }: { doc: Doc; page: number; width: number; rotate?: number; children?: React.ReactNode }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  const pg = doc.pages[page]
  const h = (width * pg.h) / pg.w
  useEffect(() => {
    const o = new IntersectionObserver(e => setNear(e[e.length - 1].isIntersecting), { rootMargin: '500px' })
    o.observe(box.current!)
    return () => o.disconnect()
  }, [])
  useEffect(() => {
    if (!near) return
    let live = true
    const t = setTimeout(async () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 3)
      const scale = Math.min((width * dpr) / pg.w, Math.sqrt(24e6 / (pg.w * pg.h)))
      try {
        const r = await engine.render(doc.id, page, scale)
        const c = ref.current
        if (!live || !c) return
        c.width = r.w; c.height = r.h
        c.getContext('2d')!.putImageData(new ImageData(r.data as Uint8ClampedArray<ArrayBuffer>, r.w, r.h), 0, 0)
      } catch { /* closed while rendering */ }
    }, 30)
    return () => { live = false; clearTimeout(t) }
  }, [near, doc.id, page, width, pg.w, pg.h])
  return (
    <div ref={box} className="page" style={{ width, height: h, transform: rotate ? `rotate(${rotate}deg) scale(${rotate % 180 ? Math.min(1, pg.w / pg.h, pg.h / pg.w) : 1})` : undefined }}>
      <canvas ref={ref} />
      {children}
    </div>
  )
}

const css = (c: readonly number[]) => `rgb(${c.map(x => Math.round(x * 255)).join()})`
export const FACE = { Helvetica: 'Arial,Arimo,Helvetica,sans-serif', Times: '"Times New Roman",Tinos,serif', Courier: '"Courier New",Cousine,monospace' }
const urls = new WeakMap<Uint8Array, string>()
export const urlOf = (b: Uint8Array) => { let u = urls.get(b); if (!u) urls.set(b, (u = URL.createObjectURL(new Blob([b as BlobPart])))); return u }

/** Draws marks on screen with the same geometry the engine writes into the PDF. */
export function MarkSvg({ m }: { m: Mark }) {
  const style = { opacity: m.opacity ?? 1, mixBlendMode: (m.blend ? 'multiply' : undefined) as 'multiply' | undefined }
  if (m.type === 'text') return <text style={style} x={m.x} y={m.y} fontSize={m.size} fontFamily={FACE[m.font]} fontWeight={m.bold ? 700 : 400} fontStyle={m.italic ? 'italic' : undefined} fill={css(m.color)} transform={m.angle ? `rotate(${m.angle} ${m.x} ${m.y})` : undefined} xmlSpace="preserve">{m.text}</text>
  if (m.type === 'image') return <image style={style} href={urlOf(m.image)} x={m.x} y={m.y} width={m.w} height={m.h} preserveAspectRatio="none" transform={m.angle ? `rotate(${m.angle} ${m.x + m.w / 2} ${m.y + m.h / 2})` : undefined} />
  if (m.type === 'path') {
    const p = m.points
    let d = `M${p[0]}`
    if (p.length === 1) d += `l.01 0`
    else if (m.smooth && p.length > 2) { for (let i = 1; i < p.length - 1; i++) d += `Q${p[i]} ${(p[i][0] + p[i + 1][0]) / 2},${(p[i][1] + p[i + 1][1]) / 2}`; d += `L${p[p.length - 1]}` } else d += p.slice(1).map(q => `L${q}`).join('')
    return <path style={style} d={d} fill="none" stroke={css(m.color)} strokeWidth={m.width} strokeLinecap="round" strokeLinejoin="round" />
  }
  const a = { style, fill: m.fill ? css(m.fill) : 'none', stroke: m.stroke ? css(m.stroke) : 'none', strokeWidth: m.width }
  return m.type === 'rect' ? <rect {...a} x={m.x} y={m.y} width={m.w} height={m.h} /> : <ellipse {...a} cx={m.x + m.w / 2} cy={m.y + m.h / 2} rx={m.w / 2} ry={m.h / 2} />
}

/** Measures the space available so pages can be fitted to it. */
export function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [s, set] = useState({ w: 600, h: 600 })
  useEffect(() => {
    const o = new ResizeObserver(e => set({ w: e[0].contentRect.width, h: e[0].contentRect.height }))
    if (ref.current) o.observe(ref.current)
    return () => o.disconnect()
  }, [])
  return [ref, s] as const
}

export function Pager({ page, total, set, children }: { page: number; total: number; set: (n: number) => void; children?: React.ReactNode }) {
  return (
    <div className="pager">
      <button onClick={() => set(page - 1)} disabled={page < 1} aria-label="Previous page">‹</button>
      <label><input aria-label="Page" inputMode="numeric" value={page + 1} onChange={e => { const n = +e.target.value; if (n >= 1 && n <= total) set(n - 1) }} /> of {total}</label>
      <button onClick={() => set(page + 1)} disabled={page >= total - 1} aria-label="Next page">›</button>
      {children}
    </div>
  )
}
