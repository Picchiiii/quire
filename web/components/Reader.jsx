'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, ChevronUp, Copy, Download, Maximize, MessageSquare, MessageSquarePlus, Search, Send, Signature, Trash2, X, ZoomIn, ZoomOut } from 'lucide-react'
import { Mark, ago, api, save, upload } from './bits'
import { signAll, stampAll, tile } from './ink'
import { Pad } from './Pad'

const nameKept = () => { try { return localStorage.getItem('quire.name') ?? '' } catch { return '' } }
const keepName = n => { try { localStorage.setItem('quire.name', n) } catch { /* private window */ } }

export default function Link({ slug }) {
  const [s, set] = useState(null), [err, setErr] = useState('')
  const base = '/api/p/' + slug
  const load = useCallback(async () => {
    try {
      const r = await fetch(base), j = await r.json()
      // Nothing to ask for: open straight away
      if (j.state === 'gate' && !j.password && !j.name) set(await api(base + '/enter', 'POST', {})); else if (j.error) throw new Error(j.error); else set(j)
    } catch (e) { setErr(e instanceof TypeError ? 'No connection. Check your internet and reload.' : e.message) }
  }, [base])
  useEffect(() => { void load() }, [load])
  useEffect(() => { if (s?.title) document.title = s.title }, [s])
  if (s?.state === 'open') return <Reader base={base} s={s} />
  return <div className="gatewrap"><div className="mat gate">
    <a className="logo" href="/"><Mark />Quire</a>
    {err || s?.why ? <div className="gatebox"><h1>{err ? 'This didn’t open' : 'Nothing to read here'}</h1><p>{err || s.why}</p>{err && <button className="go" onClick={() => location.reload()}>Try again</button>}</div>
      : s ? <Gate base={base} s={s} done={set} /> : <div className="gatebox" role="status"><p>Opening…</p></div>}
  </div></div>
}

function Gate({ base, s, done }) {
  const [pw, setPw] = useState(''), [name, setName] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => setName(nameKept()), [])
  const go = async e => {
    e.preventDefault(); setBusy(true); setErr('')
    try { const r = await api(base + '/enter', 'POST', { password: pw, name }); if (s.name) keepName(name); done(r) } catch (x) { setErr(x.message); setBusy(false) }
  }
  return <form className="gatebox" onSubmit={go}><h1>{s.password ? 'This PDF has a password' : 'Who’s reading?'}</h1>
    {s.password && <label>Password<input type="password" value={pw} onChange={e => setPw(e.target.value)} autoFocus autoComplete="off" required /></label>}
    {s.name && <label>Your name or email<input value={name} onChange={e => setName(e.target.value)} maxLength={60} autoComplete="name" required autoFocus={!s.password} /><small>The owner sees this, and it is printed faintly across every page.</small></label>}
    {err && <p className="error" role="alert">{err}</p>}
    <button className="go" disabled={busy}>Open PDF</button></form>
}

function Reader({ base, s }) {
  const { can, me, stamp } = s
  const box = useRef(null), app = useRef({}), layers = useRef(new Map())
  const [state, setState] = useState({ n: 0 }), [pages, setPages] = useState(0), [page, setPage] = useState(1), [typed, setTyped] = useState(null), [near, setNear] = useState([])
  const [comments, setComments] = useState(s.comments), [panel, setPanel] = useState(false), [cur, setCur] = useState(null), [draft, setDraft] = useState(null), [bubble, setBubble] = useState(null), [aim, setAim] = useState(null)
  const [finding, setFinding] = useState(false), [q, setQ] = useState(''), [hits, setHits] = useState(null)
  const [pad, setPad] = useState(false), [marks, setMarks] = useState([]), [fields, setFields] = useState(null), [filled, setFilled] = useState(false)
  const [sending, setSending] = useState(null), [msg, setMsg] = useState(''), [ask, setAsk] = useState(false), [sent, setSent] = useState(false)
  const count = comments.filter(c => !c.re).length

  // ---- open the file ----
  useEffect(() => {
    let live = true, task, viewer
    const stop = new AbortController()
    ;(async () => {
      try {
        const r = await fetch(base + '/file', { signal: stop.signal })
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? 'The PDF didn’t load. Reload the page.')
        const total = +r.headers.get('content-length') || s.size, data = new Uint8Array(await new Response(r.body.pipeThrough(new TransformStream({ start() { this.n = 0 }, transform(c, k) { this.n += c.length; if (live) setState({ n: Math.min(1, this.n / total) }); k.enqueue(c) } }))).arrayBuffer())
        const lib = await import('pdfjs-dist/legacy/build/pdf.mjs')
        globalThis.pdfjsLib = lib
        const ui = await import('pdfjs-dist/legacy/web/pdf_viewer.mjs')
        lib.GlobalWorkerOptions.workerSrc = '/pdfjs/worker.mjs'
        if (!live) return
        task = lib.getDocument({ data, isEvalSupported: false, enableXfa: false, cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdfjs/standard_fonts/' })
        task.onPassword = (again, why) => { const p = prompt(why === 2 ? 'Wrong password. Try again:' : 'This PDF has its own password:'); if (p === null) { setState({ err: 'This PDF needs its password to open.' }); void task.destroy() } else again(p) }
        const pdf = await task.promise, bus = new ui.EventBus(), links = new ui.PDFLinkService({ eventBus: bus, externalLinkTarget: 2, externalLinkRel: 'noopener noreferrer nofollow' }), finder = new ui.PDFFindController({ eventBus: bus, linkService: links })
        if (!live) return
        const f = await pdf.getFieldObjects().catch(() => null)
        viewer = new ui.PDFViewer({ container: box.current, eventBus: bus, linkService: links, findController: finder, textLayerMode: 1, annotationMode: can.form ? 2 : 1, annotationEditorMode: -1, maxCanvasPixels: 2 ** 24, removePageBorders: true, abortSignal: stop.signal })
        links.setViewer(viewer)
        app.current = { pdf, viewer, bus, lib }
        const put = n => { const v = viewer.getPageView(n - 1); if (!v) return; let el = layers.current.get(n - 1); if (!el) { el = document.createElement('div'); el.className = 'over'; layers.current.set(n - 1, el) } if (el.parentNode !== v.div || v.div.lastChild !== el) v.div.append(el) }
        bus.on('pagesinit', () => { viewer.currentScaleValue = innerWidth < 760 ? 'page-width' : 'auto'; setPages(pdf.numPages); setState({ ready: true }) })
        bus.on('pagerendered', e => { put(e.pageNumber); if (stamp && !e.cssTransform) { const c = e.source.canvas ?? e.source.div.querySelector('canvas'); if (c) { const x = c.getContext('2d'); x.setTransform(1, 0, 0, 1, 0, 0); tile(x, c.width, c.height, stamp) } } setNear(l => (l.includes(e.pageNumber - 1) ? [...l] : [...l, e.pageNumber - 1])) })
        for (const ev of ['textlayerrendered', 'annotationlayerrendered']) bus.on(ev, e => put(e.pageNumber))
        bus.on('pagechanging', e => setPage(e.pageNumber))
        for (const ev of ['updatefindmatchescount', 'updatefindcontrolstate']) bus.on(ev, e => setHits({ ...e.matchesCount, none: e.state === 1 }))
        const real = f && Object.values(f).flat().filter(x => /text|checkbox|radiobutton|combobox|listbox/.test(x.type))
        setFields(can.form && real?.length ? f : null)
        for (const ev of ['input', 'change']) box.current.addEventListener(ev, e => { if (e.target.closest('.annotationLayer')) { setFilled(true); setSent(false); setMsg('') } })
        links.setDocument(pdf); viewer.setDocument(pdf)
      } catch (e) { if (live && e.name !== 'AbortError') setState({ err: e.message }) }
    })()
    return () => { live = false; stop.abort(); viewer?.setDocument(null); void task?.destroy() }
  }, [])

  // ---- zoom: buttons, Ctrl and wheel, two fingers ----
  const zoom = f => app.current.viewer?.updateScale({ scaleFactor: f, drawingDelay: 250 })
  const fit = () => { const v = app.current.viewer; if (v) v.currentScaleValue = v.currentScaleValue === 'page-width' ? 'page-fit' : 'page-width' }
  useEffect(() => {
    const el = box.current
    let d = 0
    const gap = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)
    const wheel = e => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); app.current.viewer?.updateScale({ scaleFactor: Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.004)), drawingDelay: 300, origin: [e.clientX, e.clientY] }) }
    const start = e => { d = e.touches.length === 2 ? gap(e.touches) : 0 }
    const move = e => { if (e.touches.length !== 2 || !d) return; e.preventDefault(); const n = gap(e.touches), f = n / d; if (Math.abs(f - 1) < 0.015) return; d = n; app.current.viewer?.updateScale({ scaleFactor: f, drawingDelay: 350, origin: [(e.touches[0].clientX + e.touches[1].clientX) / 2, (e.touches[0].clientY + e.touches[1].clientY) / 2] }) }
    el.addEventListener('wheel', wheel, { passive: false }); el.addEventListener('touchstart', start, { passive: true }); el.addEventListener('touchmove', move, { passive: false })
    let w = el.clientWidth, t
    const ro = new ResizeObserver(() => { if (el.clientWidth === w) return; w = el.clientWidth; clearTimeout(t); t = setTimeout(() => { const v = app.current.viewer; if (v && isNaN(v.currentScaleValue)) v.currentScaleValue = v.currentScaleValue }, 120) })
    ro.observe(el)
    return () => { ro.disconnect(); el.removeEventListener('wheel', wheel); el.removeEventListener('touchstart', start); el.removeEventListener('touchmove', move) }
  }, [])

  useEffect(() => {
    const key = e => {
      const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase()
      if (mod && k === 'f') { e.preventDefault(); setFinding(true) }
      if (mod && (k === 's' || k === 'p')) { e.preventDefault(); if (can.download) void download() }
      if (mod && k === 'c' && !can.copy && !/INPUT|TEXTAREA/.test(e.target.tagName)) e.preventDefault()
      if (mod && '+=-'.includes(k)) { e.preventDefault(); zoom(k === '-' ? 1 / 1.15 : 1.15) }
      if (k === 'escape') { setAim(null); setFinding(false); setBubble(null) }
    }
    const menu = e => { if (!can.download && e.target.closest?.('.viewerbox')) e.preventDefault() }
    addEventListener('keydown', key); addEventListener('contextmenu', menu)
    return () => { removeEventListener('keydown', key); removeEventListener('contextmenu', menu) }
  })
  const find = (type, back) => app.current.bus?.dispatch('find', { source: window, type, query: q, caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: !!back, matchDiacritics: false })

  // ---- places on the page ----
  const spot = (n, x, y) => { const v = app.current.viewer.getPageView(n), r = v.div.getBoundingClientRect(); return v.viewport.convertToPdfPoint((x - r.left) * (v.viewport.width / r.width), (y - r.top) * (v.viewport.height / r.height)) }
  const css = (n, rect) => { const v = app.current.viewer?.getPageView(n)?.viewport; if (!v) return {}; const [a, b, c, d] = v.convertToViewportRectangle(rect); return { left: (Math.min(a, c) / v.width) * 100 + '%', top: (Math.min(b, d) / v.height) * 100 + '%', width: (Math.abs(a - c) / v.width) * 100 + '%', height: (Math.abs(b - d) / v.height) * 100 + '%' } }
  const order = ([a, b], [c, d]) => [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)]
  const reveal = c => {
    setCur(c.id); const v = app.current.viewer, r = c.rects[0]
    if (v) v.scrollPageIntoView({ pageNumber: c.page + 1, destArray: r ? [null, { name: 'XYZ' }, null, r[3] + 120, null] : null })
  }

  // ---- select words to comment on them ----
  useEffect(() => {
    if (!can.comment && !can.copy) return
    let t
    const read = () => {
      const sel = getSelection(), el = box.current
      if (!sel || sel.isCollapsed || !sel.rangeCount || !el?.contains(sel.anchorNode) || !sel.toString().trim()) return setBubble(null)
      const rects = [], r = sel.getRangeAt(0)
      let n = null
      for (const q of r.getClientRects()) {
        if (q.width < 1.5 || q.height < 3) continue
        const hit = [...layers.current].find(([, l]) => { const b = l.getBoundingClientRect(); return b.width && q.top >= b.top - 2 && q.bottom <= b.bottom + 2 })
        if (!hit || (n !== null && hit[0] !== n)) continue
        n = hit[0]
        const now = order(spot(n, q.left, q.top), spot(n, q.right, q.bottom))
        if (now[2] - now[0] < 1 || rects.some(o => Math.abs(o[0] - now[0]) < 1 && Math.abs(o[1] - now[1]) < 1 && Math.abs(o[2] - now[2]) < 1)) continue
        rects.push(now)
      }
      if (n === null || !rects.length) return setBubble(null)
      const b = r.getBoundingClientRect(), o = el.parentElement.getBoundingClientRect()
      setBubble({ page: n, rects: rects.slice(0, 80), quote: sel.toString().replace(/\s+/g, ' ').trim(), x: Math.max(110, Math.min(o.width - 110, b.left + b.width / 2 - o.left)), y: Math.max(60, Math.min(b.bottom - o.top + 10, o.height - 120)) })
    }
    const change = () => { clearTimeout(t); t = setTimeout(read, 180) }
    document.addEventListener('selectionchange', change)
    return () => { clearTimeout(t); document.removeEventListener('selectionchange', change) }
  }, [])

  const tap = e => {
    if (!aim) return
    const hit = [...layers.current].find(([, l]) => { const b = l.getBoundingClientRect(); return e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom })
    if (!hit) return
    e.preventDefault(); e.stopPropagation()
    const [n, l] = hit
    if (aim === 'comment') { const p = spot(n, e.clientX, e.clientY); setDraft({ page: n, rects: [[p[0] - 1, p[1] - 1, p[0] + 1, p[1] + 1]], quote: '' }); setPanel(true) }
    else {
      const b = l.getBoundingClientRect(), w = Math.min(b.width * 0.32, b.height * 0.9), h = w * aim.ratio, x = Math.max(b.left, Math.min(b.right - w, e.clientX - w / 2)), y = Math.max(b.top, Math.min(b.bottom - h, e.clientY - h / 2))
      setMarks(m => [...m, { id: Date.now(), page: n, png: aim.png, url: aim.url, ratio: aim.ratio, rect: order(spot(n, x, y), spot(n, x + w, y + h)) }])
    }
    setAim(null)
  }
  /** Drag to move, or drag the corner to resize. */
  const grab = (e, m, scale) => {
    e.preventDefault(); e.stopPropagation()
    const el = e.currentTarget.closest('.mark'), r = el.getBoundingClientRect(), b = layers.current.get(m.page).getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY
    e.currentTarget.setPointerCapture(e.pointerId)
    const to = e.currentTarget, move = v => {
      const w = scale ? Math.max(24, Math.min(b.right - r.left, r.width + v.clientX - x0)) : r.width, h = w * (r.height / r.width)
      const x = scale ? r.left : Math.max(b.left, Math.min(b.right - w, r.left + v.clientX - x0)), y = scale ? r.top : Math.max(b.top, Math.min(b.bottom - h, r.top + v.clientY - y0))
      if (y + h > b.bottom + 1) return
      const rect = order(spot(m.page, x, y), spot(m.page, x + w, y + h)); setMarks(l => l.map(k => (k.id === m.id ? { ...k, rect } : k)))
    }
    const end = () => { to.removeEventListener('pointermove', move) }
    to.addEventListener('pointermove', move); to.addEventListener('pointerup', end, { once: true }); to.addEventListener('pointercancel', end, { once: true })
  }

  // ---- comments ----
  const post = async (text, name, extra) => { if (name) keepName(name); const r = await api(base + '/comments', 'POST', { body: text, name, page: 0, rects: [], ...extra }); setComments(r.comments); return r.id }
  const drop = async c => { try { setComments((await api(`${base}/comments/${c.id}`, 'DELETE')).comments) } catch (e) { setMsg(e.message) } }
  useEffect(() => { if (!can.comment) return; let t = Date.now(); const f = () => { if (Date.now() - t < 20000) return; t = Date.now(); api(base + '/comments').then(r => setComments(r.comments), () => {}) }; addEventListener('focus', f); return () => removeEventListener('focus', f) }, [])

  // ---- save or send back ----
  const finished = async () => {
    const { pdf } = app.current
    let b = filled ? await pdf.saveDocument() : await pdf.getData()
    if (marks.length) b = await signAll(b, marks)
    return b
  }
  const download = async () => {
    try { setMsg('Preparing…'); let b = await finished(); if (stamp) b = await stampAll(b, stamp); save(b, s.title + '.pdf'); setMsg('') } catch (e) { setMsg(e.message) }
  }
  const answers = () => {
    const st = app.current.pdf.annotationStorage, out = []
    for (const [name, l] of Object.entries(fields ?? {})) {
      const kind = l.find(x => /text|checkbox|radiobutton|combobox|listbox/.test(x.type))?.type
      if (!kind) continue
      const now = x => { const r = st.getRawValue(x.id); return r && 'value' in r ? r.value : x.value }
      let v
      if (kind === 'radiobutton') { const on = l.find(x => { const r = st.getRawValue(x.id); return r ? r.value === true : x.value && x.value !== 'Off' && x.value === x.exportValues }); v = on ? String(on.exportValues ?? 'Yes') : '' }
      else if (kind === 'checkbox') v = l.some(x => { const n = now(x); return n === true || (typeof n === 'string' && n !== 'Off' && n !== '') }) ? 'Yes' : 'No'
      else { const n = now(l.find(x => x.type === kind)); v = Array.isArray(n) ? n.join(', ') : String(n ?? '') }
      out.push([name, v])
    }
    return out
  }
  const send = async name => {
    if (name) keepName(name)
    setAsk(false); setSending(0.05); setMsg('')
    try {
      const b = await finished(), t = await api(base + '/back', 'POST', { size: b.length, name })
      await upload(t, new Blob([b], { type: 'application/pdf' }), n => setSending(0.05 + n * 0.9))
      await api(`${base}/back/${t.id}`, 'PATCH', { answers: answers(), signed: marks.length > 0 })
      setMsg('Sent. The owner has your copy.'); setSent(true)
    } catch (e) { setMsg(e.message) }
    setSending(null)
  }
  const returns = can.sign || (can.form && fields), something = marks.length > 0 || filled
  useEffect(() => { setSent(false); setMsg('') }, [marks])

  const step = d => { const v = app.current.viewer; if (v) v.currentPageNumber = Math.max(1, Math.min(pages, page + d)) }
  return <div className={`reader${panel ? ' with-panel' : ''}${can.copy ? '' : ' nocopy'}${can.download ? '' : ' noprint'}`}>
    <header className="topbar">
      <a className="logo" href="/" aria-label="About Quire"><Mark /></a><h1 title={s.title}>{s.title}</h1>
      {can.sign && <button className="bar" onClick={() => setPad(true)}><Signature /><span>Sign</span></button>}
      {can.comment && <button className="bar" aria-pressed={panel} onClick={() => setPanel(!panel)} aria-label={`Comments, ${count}`}><MessageSquare /><span>Comments</span>{count > 0 && <b>{count}</b>}</button>}
      {can.download && <button className="bar" onClick={download} aria-label="Save a copy"><Download /><span>Save</span></button>}
    </header>
    <main className={'mat' + (aim ? ' aiming' : '')} onClickCapture={tap}>
      <div className="viewerbox" ref={box} tabIndex={0} aria-label="Document pages"><div className="pdfViewer" /></div>
      {!state.ready && <div className="center" role="status">{state.err ? <><b>This PDF didn’t open</b><span>{state.err}</span></> : <><b>Opening</b><progress max={1} value={state.n || undefined} /></>}</div>}
      {state.ready && <nav className="matbar" aria-label="Page controls">
        <button onClick={() => step(-1)} disabled={page <= 1} aria-label="Previous page"><ChevronUp /></button>
        <input inputMode="numeric" aria-label="Page" value={typed ?? page} onFocus={e => { setTyped(String(page)); e.target.select() }} onChange={e => setTyped(e.target.value.replace(/\D/g, ''))} onKeyDown={e => { if (e.key === 'Enter') e.target.blur() }} onBlur={() => { const n = +typed; setTyped(null); if (n >= 1 && n <= pages) app.current.viewer.currentPageNumber = n }} /><span>of {pages}</span>
        <button onClick={() => step(1)} disabled={page >= pages} aria-label="Next page"><ChevronDown /></button><i />
        <button onClick={() => zoom(1 / 1.2)} aria-label="Zoom out"><ZoomOut /></button><button onClick={() => zoom(1.2)} aria-label="Zoom in"><ZoomIn /></button><button className="wide" onClick={fit} aria-label="Fit width or whole page"><Maximize /></button>
        <button onClick={() => setFinding(!finding)} aria-pressed={finding} aria-label="Search"><Search /></button></nav>}
      {finding && <form className="findbar" onSubmit={e => { e.preventDefault(); find(hits ? 'again' : '') }}><input type="search" autoFocus value={q} placeholder="Find in this PDF" aria-label="Find in this PDF" onChange={e => { setQ(e.target.value); setHits(null) }} />
        <span role="status">{hits && q ? (hits.total ? `${hits.current} of ${hits.total}` : hits.none ? 'No matches' : '') : ''}</span><button aria-label="Next match"><ChevronDown /></button><button type="button" onClick={() => find('again', true)} aria-label="Previous match"><ChevronUp /></button><button type="button" onClick={() => { setFinding(false); setHits(null); app.current.bus?.dispatch('findbarclose', { source: window }) }} aria-label="Close search"><X /></button></form>}
      {bubble && <div className="bubble" style={{ left: bubble.x, top: bubble.y }}>
        {can.comment && <button onClick={() => { setDraft(bubble); setPanel(true); setBubble(null); getSelection().removeAllRanges() }}><MessageSquarePlus /> Comment</button>}
        {can.copy && <button onClick={() => { void navigator.clipboard?.writeText(bubble.quote); setBubble(null); getSelection().removeAllRanges() }}><Copy /> Copy</button>}</div>}
      {aim && <div className="hint" role="status">{aim === 'comment' ? 'Tap the spot you want to comment on' : 'Tap where your signature goes'}<button onClick={e => { e.stopPropagation(); setAim(null) }}>Cancel</button></div>}
      {(returns || msg || sending !== null) && state.ready && !aim && <div className="sendbar" role="status">
        {sending !== null ? <><span>Sending</span><progress max={1} value={sending} /></> : <><span>{msg || (something ? 'Ready when you are.' : fields && can.sign ? 'Fill in the form, sign it, then send it back.' : fields ? 'Fill in the form, then send it back.' : 'Sign this PDF, then send it back.')}</span>
          {returns && !sent && <button className="go" disabled={!something} onClick={() => (me.name ? send() : setAsk(true))}><Send /> Send back</button>}{msg && <button className="shut" onClick={() => setMsg('')} aria-label="Dismiss"><X /></button>}</>}</div>}
      {near.map(n => layers.current.get(n) && createPortal(<>
        {comments.filter(c => c.page === n && !c.re && c.rects.length).map(c => { const pin = !c.quote; return <button key={c.id} className={(pin ? 'pin' : 'hl') + (cur === c.id ? ' on' : '')} style={pin ? { ...css(n, c.rects[0]), width: undefined, height: undefined } : undefined} aria-label={`Comment by ${c.name}`} onClick={() => { setCur(c.id); setPanel(true); setTimeout(() => document.getElementById('c-' + c.id)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 60) }}>{pin ? <MessageSquare /> : c.rects.map((r, i) => <i key={i} style={css(n, r)} />)}</button> })}
        {draft?.page === n && draft.rects.map((r, i) => <i key={'d' + i} className={draft.quote ? 'dl' : 'dp'} style={draft.quote ? css(n, r) : { ...css(n, r), width: undefined, height: undefined }} />)}
        {marks.filter(m => m.page === n).map(m => <div key={m.id} className="mark" style={css(n, m.rect)}><img src={m.url} alt="Your signature" draggable={false} onPointerDown={e => grab(e, m)} /><button aria-label="Remove signature" onClick={() => setMarks(l => l.filter(k => k.id !== m.id))}><X /></button><i onPointerDown={e => grab(e, m, true)} /></div>)}
      </>, layers.current.get(n), String(n)))}
    </main>
    {panel && <aside className="side" aria-label="Comments"><header><h2>Comments</h2><button className="icon" onClick={() => { setPanel(false); setDraft(null) }} aria-label="Close comments"><X /></button></header>
      <div className="sidebody">
        {draft ? <Write me={me} quote={draft.quote} close={() => setDraft(null)} go={async (t, n) => { setCur(await post(t, n, { page: draft.page, rects: draft.rects, quote: draft.quote })); setDraft(null) }} label="Comment" />
          : <button className="ghost" onClick={() => { setAim('comment'); if (innerWidth < 760) setPanel(false) }}><MessageSquarePlus /> Pin a comment to a spot</button>}
        {!count && !draft && <p className="tip">No comments yet. Select words on the page, or pin one anywhere. Everyone with this link can read them.</p>}
        <ul>{comments.filter(c => !c.re).sort((a, b) => a.page - b.page || (b.rects[0]?.[3] ?? 0) - (a.rects[0]?.[3] ?? 0)).map(c => <li key={c.id} id={'c-' + c.id} className={cur === c.id ? 'on' : ''}>
          <button className="where" onClick={() => reveal(c)}><small>Page {c.page + 1}</small>{c.quote && <q>{c.quote}</q>}</button>
          {[c, ...comments.filter(x => x.re === c.id)].map(x => <div key={x.id} className="said"><b>{x.name}{x.owner && <em>Owner</em>}</b><time dateTime={x.at}>{ago(x.at)}</time><p>{x.body}</p>{(x.mine || me.owner) && <button onClick={() => drop(x)} aria-label="Delete comment"><Trash2 /></button>}</div>)}
          <Reply me={me} go={(t, n) => post(t, n, { re: c.id })} /></li>)}</ul></div></aside>}
    {pad && <Pad close={() => setPad(false)} done={sig => { setPad(false); setAim(sig) }} />}
    {ask && <AskName close={() => setAsk(false)} go={send} />}
  </div>
}

function Write({ me, quote, go, close, label }) {
  const [t, setT] = useState(''), [n, setN] = useState(nameKept), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  return <form className="write" onSubmit={async e => { e.preventDefault(); setBusy(true); setErr(''); try { await go(t, n) } catch (x) { setErr(x.message); setBusy(false) } }}>
    {quote && <q>{quote}</q>}<textarea value={t} onChange={e => setT(e.target.value)} rows={3} placeholder="Write a comment" aria-label="Your comment" maxLength={2000} autoFocus required />
    {!me.name && <input value={n} onChange={e => setN(e.target.value)} placeholder="Your name" aria-label="Your name" maxLength={60} required />}
    {err && <p className="error" role="alert">{err}</p>}<div className="row"><button type="button" className="ghost" onClick={close}>Cancel</button><button className="go" disabled={busy}>{label}</button></div></form>
}
function Reply({ me, go }) {
  const [open, setOpen] = useState(false)
  return open ? <Write me={me} close={() => setOpen(false)} label="Reply" go={async (t, n) => { await go(t, n); setOpen(false) }} /> : <button className="replyto" onClick={() => setOpen(true)}>Reply</button>
}
function AskName({ close, go }) {
  const d = useRef(null), [n, setN] = useState(nameKept)
  useEffect(() => { d.current.showModal() }, [])
  return <dialog ref={d} className="pad" onClose={close}><form onSubmit={e => { e.preventDefault(); if (n.trim()) void go(n.trim()) }}><label>Your name<input value={n} onChange={e => setN(e.target.value)} maxLength={60} autoFocus required /></label><p className="tip">The owner sees this next to your copy.</p><div className="row"><button type="button" className="ghost" onClick={close}>Cancel</button><button className="go">Send back</button></div></form></dialog>
}
