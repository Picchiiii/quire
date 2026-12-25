import { useEffect, useRef, useState } from 'react'
import { RotateCcw, RotateCw, Trash2, Copy, FilePlus2, Check, ZoomIn, ZoomOut, Undo2 } from 'lucide-react'
import type { PageRef } from '../engine/core'
import type { Doc } from '../store'
import { PageView } from './Page'

export type Item = PageRef & { key: number }
let key = 0
export const itemsOf = (docs: Doc[]): Item[] => docs.flatMap(d => d.pages.map((_, page) => ({ id: d.id, page, key: ++key })))

type Props = { docs: Doc[]; items: Item[]; setItems: (f: (i: Item[]) => Item[]) => void; picked: Set<number>; setPicked: (s: Set<number>) => void; mode: 'organise' | 'extract' | 'remove' | 'rotate' }

export function Pages({ docs, items, setItems, picked, setPicked, mode }: Props) {
  const [w, setW] = useState(() => (innerWidth < 820 ? 104 : 148))
  const [drag, setDrag] = useState<{ keys: number[]; at: number; x: number; y: number } | null>(null)
  const undo = useRef<Item[][]>([])
  const [, tick] = useState(0)
  const last = useRef<number | null>(null)
  const press = useRef<{ key: number; x: number; y: number; timer?: number; touch: boolean; armed: boolean; shift: boolean } | null>(null)
  const grid = useRef<HTMLDivElement>(null)
  const doc = (id: string) => docs.find(d => d.id === id)!

  const change = (f: (i: Item[]) => Item[]) => { undo.current.push(items); tick(n => n + 1); setItems(f) }
  const back = () => { const p = undo.current.pop(); if (p) { setItems(() => p); tick(n => n + 1) } }
  const target = () => (picked.size ? picked : new Set(items.map(i => i.key)))
  const turn = (deg: number, only = target()) => change(l => l.map(i => (only.has(i.key) && 'id' in i ? { ...i, rotate: (((i.rotate ?? 0) + deg) % 360 + 360) % 360 } : i)))
  const drop = () => { change(l => l.filter(i => !picked.has(i.key))); setPicked(new Set()) }
  const dup = () => change(l => l.flatMap(i => (picked.has(i.key) ? [i, { ...i, key: ++key }] : [i])))
  const blank = () => change(l => {
    const at = picked.size ? Math.max(...l.map((i, n) => (picked.has(i.key) ? n : -1))) + 1 : l.length
    const near = l[Math.max(0, at - 1)]
    const s = near && 'id' in near ? doc(near.id).pages[near.page] : { w: 595, h: 842 }
    return [...l.slice(0, at), { blank: true, w: s.w, h: s.h, key: ++key }, ...l.slice(at)]
  })
  const toggle = (k: number, shift: boolean) => {
    const s = new Set(picked)
    if (shift && last.current !== null) {
      const a = items.findIndex(i => i.key === last.current), b = items.findIndex(i => i.key === k)
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) s.add(items[i].key)
    } else if (s.has(k)) s.delete(k)
    else s.add(k)
    last.current = k
    setPicked(s)
  }

  // One drag implementation for mouse, pen and touch. Touch needs a short hold so the grid can still scroll.
  const over = (x: number, y: number) => {
    const cells = [...grid.current!.querySelectorAll<HTMLElement>('[data-key]')]
    for (let i = 0; i < cells.length; i++) {
      const r = cells[i].getBoundingClientRect()
      if (y < r.bottom && (y > r.top - 12) && x < r.left + r.width / 2) return i
      if (y < r.top) return i
    }
    return cells.length
  }
  const start = (e: { x: number; y: number }) => {
    const p = press.current!
    p.armed = true
    setDrag({ keys: picked.has(p.key) ? items.filter(i => picked.has(i.key)).map(i => i.key) : [p.key], at: over(e.x, e.y), x: e.x, y: e.y })
  }
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const p = press.current
      if (!p) return
      if (!p.armed) {
        if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < 6) return
        if (p.touch || mode !== 'organise') { clearTimeout(p.timer); press.current = null; return }
        start({ x: e.clientX, y: e.clientY })
      } else {
        const s = grid.current!.parentElement!, b = s.getBoundingClientRect()
        if (e.clientY < b.top + 50) s.scrollBy(0, -14)
        if (e.clientY > b.bottom - 50) s.scrollBy(0, 14)
        setDrag(d => d && { ...d, x: e.clientX, y: e.clientY, at: over(e.clientX, e.clientY) })
      }
    }
    const up = () => {
      const p = press.current
      press.current = null
      if (!p) return
      clearTimeout(p.timer)
      if (!p.armed) { toggle(p.key, p.shift); return }
      setDrag(d => {
        if (d) {
          const set = new Set(d.keys)
          const before = items.slice(0, d.at).filter(i => !set.has(i.key)), after = items.slice(d.at).filter(i => !set.has(i.key))
          const next = [...before, ...items.filter(i => set.has(i.key)), ...after]
          if (next.some((x, i) => x !== items[i])) queueMicrotask(() => change(() => next))
        }
        return null
      })
    }
    const cancel = () => { clearTimeout(press.current?.timer); press.current = null; setDrag(null) }
    const hold = (e: TouchEvent) => { if (press.current?.armed) e.preventDefault() }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', cancel)
    document.addEventListener('touchmove', hold, { passive: false })
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', cancel); document.removeEventListener('touchmove', hold) }
  })
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).matches('input,textarea')) return
      if ((e.ctrlKey || e.metaKey) && e.key === 'a') { e.preventDefault(); setPicked(new Set(items.map(i => i.key))) }
      if ((e.ctrlKey || e.metaKey) && e.key === 'z') back()
      if (e.key === 'Delete' && mode === 'organise' && picked.size) drop()
      if (e.key === 'Escape') setPicked(new Set())
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  })

  const n = picked.size
  return (
    <>
      <div className="matbar">
        <span className="count">{n ? `${n} of ${items.length} picked` : `${items.length} pages`}</span>
        <button onClick={() => setPicked(n === items.length ? new Set() : new Set(items.map(i => i.key)))}>{n === items.length ? 'Pick none' : 'Pick all'}</button>
        {(mode === 'organise' || mode === 'rotate') && <><button onClick={() => turn(-90)} title="Turn left"><RotateCcw /><i>Left</i></button><button onClick={() => turn(90)} title="Turn right"><RotateCw /><i>Right</i></button></>}
        {mode === 'organise' && <><button onClick={dup} disabled={!n} title="Copy"><Copy /><i>Copy</i></button><button onClick={drop} disabled={!n} title="Delete"><Trash2 /><i>Delete</i></button><button onClick={blank} title="Add blank page"><FilePlus2 /><i>Blank</i></button></>}
        <button onClick={back} disabled={!undo.current.length} title="Undo"><Undo2 /></button>
        <span className="push" />
        <button onClick={() => setW(x => Math.max(72, x - 28))} title="Smaller"><ZoomOut /></button><button onClick={() => setW(x => Math.min(420, x + 28))} title="Larger"><ZoomIn /></button>
      </div>
      <div className="scroll">
        <div className={'grid mode-' + mode} ref={grid}>
          {items.map((it, i) => {
            const on = picked.has(it.key)
            const pg = 'id' in it ? doc(it.id).pages[it.page] : it
            return (
              <div key={it.key} data-key={it.key} role="checkbox" aria-checked={on} aria-label={`Page ${i + 1}`} tabIndex={0}
                className={`cell${on ? ' on' : ''}${drag?.keys.includes(it.key) ? ' lifted' : ''}${drag?.at === i ? ' before' : ''}${drag && drag.at === items.length && i === items.length - 1 ? ' after' : ''}`}
                onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggle(it.key, e.shiftKey) } }}
                onContextMenu={e => e.preventDefault()}
                onPointerDown={e => {
                  if (e.button) return
                  const touch = e.pointerType !== 'mouse', at = { x: e.clientX, y: e.clientY }
                  press.current = { key: it.key, ...at, touch, armed: false, shift: e.shiftKey }
                  if (touch && mode === 'organise') press.current.timer = window.setTimeout(() => { if (press.current) { navigator.vibrate?.(12); start(at) } }, 260)
                }}>
                <div className="frame" style={{ width: w, height: w * 1.32 }}>
                  {'id' in it ? <PageView doc={doc(it.id)} page={it.page} rotate={it.rotate} width={Math.min(w, (w * 1.32 * pg.w) / pg.h)} /> : <div className="page blank" style={{ width: Math.min(w, (w * 1.32 * pg.w) / pg.h), aspectRatio: pg.w / pg.h }} />}
                  <span className="tick"><Check /></span>
                </div>
                <span className="no">{i + 1}</span>
              </div>
            )
          })}
        </div>
      </div>
      {drag && <div className="dragtag" style={{ left: drag.x, top: drag.y }}>{drag.keys.length === 1 ? 'Move page' : `Move ${drag.keys.length} pages`}</div>}
    </>
  )
}
