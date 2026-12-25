// The reader: search, copy, highlight, take notes, listen.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, ChevronUp, Copy, FileText, FileType2, Headphones, Pause, Search, SkipBack, SkipForward, StickyNote, Trash2, Underline, Volume2, ZoomIn, ZoomOut } from 'lucide-react'
import type { Rect } from 'mupdf'
import { engine } from '../engine/client'
import type { Line, RGB, Zone } from '../engine/core'
import type { Note } from '../engine/extra'
import * as platform from '../platform'
import { fingerprint } from '../shelf'
import { type Sentence, sentencesOf, voiceFor } from '../speech'
import { type Doc, type Out, stem } from '../store'
import { measure } from '../tools'
import { FACE, PageView, Pager, useSize } from './Page'
import { Field } from './Options'

const INKS: [string, RGB][] = [['Yellow', [1, 0.86, 0.3]], ['Green', [0.55, 0.87, 0.55]], ['Blue', [0.5, 0.78, 1]], ['Pink', [1, 0.62, 0.76]]]
const css = (c: RGB) => `rgb(${c.map(x => Math.round(x * 255)).join()})`
let made = 0

function TextLayer({ doc, page, k, got }: { doc: Doc; page: number; k: number; got: (p: number, l: Line[]) => void }) {
  const ref = useRef<HTMLDivElement>(null), [near, setNear] = useState(false), [lines, set] = useState<Line[]>([])
  useEffect(() => { const o = new IntersectionObserver(e => { if (e[0].isIntersecting) setNear(true) }, { rootMargin: '200px' }); o.observe(ref.current!); return () => o.disconnect() }, [])
  useEffect(() => { if (!near) return; let live = true; void engine.lines(doc.id, page).then(l => { if (live) { got(page, l); set(l) } }); return () => { live = false } }, [near, doc.id, page])
  return <div ref={ref} className="textlayer" data-page={page}>{lines.map((l, i) => { if (!l.horizontal) return null; const w = measure(l.text, l.size, l.font, l.bold, l.italic); return <span key={i} data-i={i} style={{ left: l.x0 * k, top: l.y0 * k, fontSize: l.size * k, lineHeight: ((l.y1 - l.y0) * k) + 'px', fontFamily: FACE[l.font], fontWeight: l.bold ? 700 : 400, transform: `scaleX(${w ? (l.x1 - l.x0) / w : 1})` }}>{l.text + '\n'}</span> })}</div>
}

export function Read({ doc, panel, finish, hidden }: { doc: Doc; panel: HTMLElement | null; finish: (text: string, fn: () => Promise<Out[]>) => void; hidden: boolean }) {
  const [area, room] = useSize<HTMLDivElement>()
  const [zoom, setZoom] = useState(1), [q, setQ] = useState(''), [hits, setHits] = useState<Zone[] | null>(null), [at, setAt] = useState(0), [page, setPage] = useState(0)
  const [notes, setNotes] = useState<Note[] | null>(null), [first, setFirst] = useState(''), [cur, setCur] = useState<string | null>(null), [pinning, setPinning] = useState(false)
  const [bubble, setBubble] = useState<{ x: number; y: number; parts: { page: number; rects: Rect[]; text: string }[] } | null>(null)
  const lines = useRef(new Map<number, Line[]>()), mark = useRef('')
  const wide = room.w > 0 ? room.w : 600
  const w = Math.max(200, Math.min(wide - 24, 860)) * zoom
  const pageEls = () => [...(area.current?.querySelectorAll<HTMLElement>('.page') ?? [])]
  const go = (n: number) => pageEls()[n]?.scrollIntoView({ block: 'start' })
  const reveal = (p: number, y: number, only = false) => {
    const el = pageEls()[p], s = area.current
    if (!el || !s) return
    const top = el.offsetTop + y * (w / doc.pages[p].w)
    if (only && top > s.scrollTop + 40 && top < s.scrollTop + s.clientHeight * 0.75) return
    s.scrollTo({ top: top - s.clientHeight / 3, behavior: only ? 'smooth' : 'auto' })
  }
  const show = (h: Zone[], n: number) => { if (!h.length) return; const i = (n + h.length) % h.length; setAt(i); reveal(h[i].page, h[i].rect[1]) }
  const find = async (e: React.FormEvent) => { e.preventDefault(); if (!q.trim()) { setHits(null); return } const h = await engine.find(doc.id, q, false); setHits(h); show(h, 0) }
  const got = useCallback((p: number, l: Line[]) => { lines.current.set(p, l) }, [])

  // ---- notes: those in the file, or the unsaved draft from last time ----
  useEffect(() => {
    let live = true
    void (async () => {
      mark.current = await fingerprint(doc.bytes)
      const inFile = await engine.liftNotes(doc.id), kept = localStorage.getItem('quire.notes.' + mark.current)
      if (!live) return
      let list = inFile
      try { if (kept) list = JSON.parse(kept) } catch { /* unreadable draft: use what the file has */ }
      setFirst(JSON.stringify(inFile)); setNotes(list)
      const was = +(localStorage.getItem('quire.page.' + mark.current) ?? 0)
      if (was > 0 && was < doc.pages.length) setTimeout(() => go(was), 60)
    })()
    return () => { live = false; void engine.dropLift(doc.id) }
  }, [doc.id])
  const changed = notes !== null && JSON.stringify(notes) !== first
  useEffect(() => {
    if (!notes || !mark.current) return
    try { changed ? localStorage.setItem('quire.notes.' + mark.current, JSON.stringify(notes)) : localStorage.removeItem('quire.notes.' + mark.current) } catch { /* storage full: the notes on screen are still fine */ }
  }, [notes])
  useEffect(() => { if (mark.current && notes) localStorage.setItem('quire.page.' + mark.current, String(page)) }, [page])
  const patch = (key: string, f: Partial<Note>) => setNotes(l => l!.map(n => (n.key === key ? { ...n, ...f, ...(f.color ? { src: undefined } : {}) } : n)))
  const focus = (key: string) => { setCur(key); setTimeout(() => { const el = document.querySelector<HTMLTextAreaElement>(`[data-note="${key}"] textarea`); el?.scrollIntoView({ block: 'nearest' }); el?.focus({ preventScroll: true }) }, 60) }

  // ---- selecting text brings up the marker pens ----
  useEffect(() => {
    let t = 0
    const read = () => {
      const s = getSelection(), box = area.current
      if (!s || s.isCollapsed || !s.rangeCount || !box?.contains(s.anchorNode)) { setBubble(null); return }
      const r = s.getRangeAt(0), by = new Map<number, { rects: Rect[]; text: string[] }>()
      box.querySelectorAll<HTMLElement>('.textlayer span').forEach(el => {
        if (!r.intersectsNode(el)) return
        const p = +(el.parentElement as HTMLElement).dataset.page!, l = lines.current.get(p)?.[+el.dataset.i!]
        if (!l) return
        // A selection can end on the line itself instead of inside its text; its offset then counts nodes, not letters
        const spot = (n: Node, o: number) => (n === el ? (o ? l.text.length : 0) : Math.min(o, l.text.length))
        const a = el.contains(r.startContainer) ? spot(r.startContainer, r.startOffset) : 0, b = el.contains(r.endContainer) ? spot(r.endContainer, r.endOffset) : l.text.length
        if (b <= a || !l.text.slice(a, b).trim()) return
        const e = by.get(p) ?? { rects: [], text: [] }
        e.rects.push([l.xs[a], l.y0, l.xs[b] ?? l.x1, l.y1]); e.text.push(l.text.slice(a, b)); by.set(p, e)
      })
      if (!by.size) { setBubble(null); return }
      const at = r.getBoundingClientRect(), o = box.getBoundingClientRect()
      setBubble({ x: Math.max(150, Math.min(box.clientWidth - 150, at.left + at.width / 2 - o.left)) + box.scrollLeft, y: Math.min(at.bottom, o.bottom - 70) - o.top + box.scrollTop + 12, parts: [...by].map(([p, e]) => ({ page: p, rects: e.rects, text: e.text.join(' ').replace(/\s+/g, ' ').trim() })) })
    }
    const change = () => { clearTimeout(t); t = window.setTimeout(read, 160) }
    document.addEventListener('selectionchange', change)
    return () => { clearTimeout(t); document.removeEventListener('selectionchange', change) }
  }, [])
  const add = (kind: 'highlight' | 'underline', color: RGB, write = false) => {
    const l = bubble!.parts.map((p): Note => ({ key: `n${Date.now()}.${++made}`, page: p.page, kind, rects: p.rects, text: p.text, comment: '', color }))
    setNotes(n => [...(n ?? []), ...l]); getSelection()?.removeAllRanges(); setBubble(null)
    if (write) focus(l[0].key); else setCur(l[0].key)
  }
  const tap = (e: React.MouseEvent, p: number) => {
    const b = e.currentTarget.getBoundingClientRect(), k = w / doc.pages[p].w, x = (e.clientX - b.left) / k, y = (e.clientY - b.top) / k
    if (pinning) { const key = `n${Date.now()}.${++made}`; setNotes(n => [...(n ?? []), { key, page: p, kind: 'note', rects: [[x - 10, y - 10, x + 10, y + 10]], text: '', comment: '', color: INKS[0][1] }]); setPinning(false); focus(key); return }
    if (!getSelection()?.isCollapsed) return
    const hit = notes?.findLast(n => n.page === p && n.rects.some(r => x >= r[0] - 2 && x <= r[2] + 2 && y >= r[1] - 2 && y <= r[3] + 2))
    if (hit) focus(hit.key)
  }
  const sorted = useMemo(() => [...(notes ?? [])].sort((a, b) => a.page - b.page || a.rects[0][1] - b.rects[0][1]), [notes])
  const summary = (as: 'md' | 'docx') => finish('Writing the summary', async () => {
    const name = stem(doc.name) + ' notes'
    const { summaryDocx, summaryText } = await import('../notes')
    return [{ name: `${name}.${as}`, bytes: as === 'md' ? summaryText(stem(doc.name), sorted) : await summaryDocx(stem(doc.name), sorted) }]
  })
  const saveNotes = () => finish('Saving notes', async () => [{ name: stem(doc.name) + ' notes.pdf', bytes: await engine.annotate(doc.id, notes!), from: doc.bytes.length, note: 'Your notes are standard PDF comments, so they open in any reader.' }])

  // ---- reading aloud ----
  const [voices, setVoices] = useState<platform.Voice[] | null>(null), [voice, setVoice] = useState(localStorage.getItem('quire.voice') ?? ''), [rate, setRate] = useState(+(localStorage.getItem('quire.rate') ?? 1)), [now, setNow] = useState<{ page: number; i: number; s: Sentence } | null>(null), [on, setOn] = useState(false), [trouble, setTrouble] = useState('')
  const run = useRef(0), live = useRef({ voice, rate, voices }), spot = useRef<{ page: number; i: number } | null>(null)
  live.current = { voice, rate, voices }
  const stop = () => { run.current++; platform.hush(); setOn(false) }
  useEffect(() => () => { run.current++; platform.hush() }, [])
  useEffect(() => { if (hidden) stop() }, [hidden])
  const play = async (p: number, i: number) => {
    const me = ++run.current
    platform.hush(); setOn(true); setTrouble('')
    try {
      const all = live.current.voices ?? (await platform.voices())
      if (me !== run.current) return
      setVoices(all)
      if (!all.length) throw new Error(platform.kind === 'android' ? 'This phone has no offline voices. Add one in Settings, under Text-to-speech.' : 'No voices are installed. Add one in Windows Settings, under Time & language, Speech.')
      let quiet = 0
      for (; p < doc.pages.length; p++, i = 0) {
        const list = sentencesOf(await engine.lines(doc.id, p))
        if (me !== run.current) return
        if (i < 0) i = Math.max(0, list.length - 1)
        if (!list.length && ++quiet > 20) break
        for (; i < list.length; i++) {
          const pref = all.find(v => v.id === live.current.voice) ?? all.find(v => v.lang.startsWith(navigator.language)) ?? all.find(v => v.lang.startsWith('en')) ?? all[0], use = voiceFor(list[i].text, all, pref)
          if ('missing' in use) throw new Error(`This device has no ${use.missing} voice. Add one in the system's speech settings, then try again.`)
          spot.current = { page: p, i }; setNow({ page: p, i, s: list[i] }); quiet = 0
          if (list[i].rects[0]) reveal(p, list[i].rects[0][1], true)
          await platform.say(list[i].text, use.voice, live.current.rate)
          if (me !== run.current) return
        }
      }
      setOn(false); setNow(null)
      if (!spot.current) throw new Error('There are no words to read here. If this is a scan, run “Make searchable” first.')
      spot.current = null
    } catch (e) { if (me === run.current) { setOn(false); setTrouble((e as Error).message) } }
  }
  const listen = () => { if (on) return stop(); const s = spot.current; void play(s && Math.abs(s.page - page) < 2 ? s.page : page, s && Math.abs(s.page - page) < 2 ? s.i : 0) }
  const skip = (d: number) => { const s = spot.current ?? { page, i: 0 }; s.i + d < 0 && s.page ? void play(s.page - 1, -1) : void play(s.page, Math.max(0, s.i + d)) }

  return <>
    {panel && createPortal(<>
      <form className="find" onSubmit={find}><input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Find in document" aria-label="Find in document" /><button className="ghost" aria-label="Find"><Search /></button></form>
      {hits && <div className="row"><span role="status">{hits.length ? `${at + 1} of ${hits.length}` : 'No matches'}</span>{hits.length > 1 && <><button className="ghost" aria-label="Previous match" onClick={() => show(hits, at - 1)}><ChevronUp /></button><button className="ghost" aria-label="Next match" onClick={() => show(hits, at + 1)}><ChevronDown /></button></>}</div>}
      {trouble && <p className="error" role="alert">{trouble}</p>}
      {(on || now) && voices && voices.length > 0 && <div className="note listen"><Field o={{ key: 'rate', type: 'range', label: 'Speed', def: 1, min: 0.5, max: 2.5, step: 0.1, unit: '×' }} x={rate} set={x => { setRate(x); localStorage.setItem('quire.rate', String(x)) }} />
        <div className="opt"><label htmlFor="voice">Voice</label><select id="voice" value={voice || voices[0].id} onChange={e => { setVoice(e.target.value); localStorage.setItem('quire.voice', e.target.value) }}>{voices.map(v => <option key={v.id} value={v.id}>{v.name}{platform.kind === 'windows' ? ` (${v.lang})` : ''}</option>)}</select></div></div>}
      <section className="notes"><h2 className="sub">Notes{sorted.length ? ` (${sorted.length})` : ''}</h2>
        {!sorted.length ? <p className="tip">Select any words on the page to highlight or underline them. Use the note button above the page to pin a note anywhere.</p> : <>
          <ul>{sorted.map(n => <li key={n.key} data-note={n.key} className={n.key === cur ? 'on' : ''} style={{ '--ink-of': css(n.color) } as React.CSSProperties}>
            <button className="quote" onClick={() => { setCur(n.key); reveal(n.page, n.rects[0][1]) }}><small>Page {n.page + 1}</small>{n.text || (n.kind === 'note' ? 'Pinned note' : 'Marked area')}</button>
            <textarea rows={Math.min(6, Math.max(1, n.comment.split('\n').length, Math.ceil(n.comment.length / 38)))} value={n.comment} placeholder="Add a comment" aria-label={`Comment on page ${n.page + 1}`} onFocus={() => setCur(n.key)} onChange={e => patch(n.key, { comment: e.target.value })} />
            <button className="bin" title="Delete note" onClick={() => setNotes(l => l!.filter(x => x.key !== n.key))}><Trash2 /></button></li>)}</ul>
          <div className="stack"><button className="ghost" onClick={() => summary('docx')}><FileType2 /> Notes as a Word file</button><button className="ghost" onClick={() => summary('md')}><FileText /> Notes as text</button></div></>}
        {changed && <button className="go" onClick={saveNotes}>Save PDF with notes</button>}</section>
    </>, panel)}
    <div className="matbar"><Pager page={page} total={doc.pages.length} set={go} /><span className="push" />
      {now && <button title="Back a sentence" onClick={() => skip(-1)}><SkipBack /></button>}<button aria-pressed={on} title={on ? 'Pause' : 'Read aloud'} onClick={listen}>{on ? <Pause /> : <Headphones />}<i>{on ? 'Pause' : 'Listen'}</i></button>{now && <button title="Skip a sentence" onClick={() => skip(1)}><SkipForward /></button>}
      <button aria-pressed={pinning} title="Pin a note" onClick={() => setPinning(!pinning)}><StickyNote /><i>Note</i></button><span className="push" />
      <button title="Zoom out" onClick={() => setZoom(z => Math.max(0.4, z / 1.25))}><ZoomOut /></button><button title="Zoom in" onClick={() => setZoom(z => Math.min(6, z * 1.25))}><ZoomIn /></button></div>
    {pinning && <p className="hint" role="status">Tap the page where the note belongs</p>}
    <div className={'scroll stage column' + (pinning ? ' pinning' : '')} ref={area} onScroll={e => { const t = e.currentTarget.scrollTop + e.currentTarget.clientHeight / 3; const i = pageEls().findIndex(p => p.offsetTop + p.offsetHeight > t); if (i >= 0 && i !== page) setPage(i) }}>
      {notes && doc.pages.map((pg, i) => { const k = w / pg.w, box = (r: Rect) => ({ left: r[0] * k, top: r[1] * k, width: (r[2] - r[0]) * k, height: (r[3] - r[1]) * k }); return <PageView key={i} doc={doc} page={i} width={w}>
        <div className="fill" onClick={e => tap(e, i)}>
          {notes.filter(n => n.page === i).map(n => n.kind === 'note' ? <i key={n.key} className={'pin' + (n.key === cur ? ' on' : '')} style={{ left: n.rects[0][0] * k, top: n.rects[0][1] * k, background: css(n.color) }}><StickyNote /></i>
            : n.rects.map((r, j) => <i key={n.key + j} className={`ink-${n.kind}${n.key === cur ? ' on' : ''}`} style={{ ...box(r), ...(n.kind === 'highlight' ? { background: css(n.color) } : { borderColor: css(n.color) }) }} />))}
          {now?.page === i && now.s.rects.map((r, j) => <i key={'s' + j} className="saying" style={box(r)} />)}
          <TextLayer doc={doc} page={i} k={k} got={got} />
          {hits?.map((h, n) => h.page === i && <mark key={n} className={n === at ? 'hit now' : 'hit'} style={box(h.rect)} />)}
        </div></PageView> })}
      {bubble && <div className="bubble" role="toolbar" aria-label="Mark the selected words" style={{ left: bubble.x, top: bubble.y }} onPointerDown={e => e.preventDefault()}>
        {INKS.map(([n, c]) => <button key={n} title={`Highlight in ${n.toLowerCase()}`} onClick={() => add('highlight', c)}><i style={{ background: css(c) }} /></button>)}
        <button title="Underline" onClick={() => add('underline', [0.85, 0.25, 0.2])}><Underline /></button><button title="Highlight and comment" onClick={() => add('highlight', INKS[0][1], true)}><StickyNote /></button>
        <button title="Copy" onClick={() => { void navigator.clipboard?.writeText(bubble.parts.map(p => p.text).join('\n')).catch(() => document.execCommand('copy')); getSelection()?.removeAllRanges() }}><Copy /></button>
        <button title="Read aloud from here" onClick={() => { const p = bubble.parts[0], y = (p.rects[0][1] + p.rects[0][3]) / 2, x = p.rects[0][0]; getSelection()?.removeAllRanges(); void engine.lines(doc.id, p.page).then(l => play(p.page, Math.max(0, sentencesOf(l).findIndex(s => s.rects.some(r => y > r[1] && y < r[3] && x >= r[0] - 1 && x <= r[2] + 1))))) }}><Volume2 /></button></div>}
    </div>
  </>
}
