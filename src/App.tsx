import { Component, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link2, ScanLine, ArrowLeft, ArrowRight, FilePlus, FolderOpen, Moon, Plus, Printer, Save, Search, Share2, Sun, X, FileArchive, FileText, FileSpreadsheet, Presentation, File as FileIcon, Lock, Pin, PinOff, SquareArrowOutUpRight, Settings } from 'lucide-react'
import { engine, setProgress } from './engine/client'
import type { PageRef } from './engine/core'
import { zip } from './convert'
import * as platform from './platform'
import { type Doc, type Out, load, parsePages, size, stem, uid } from './store'
import { type Flow, flows as loadFlows, toolOf } from './flow'
import { type Recent, clearRecents, dropRecent, recents as loadRecents, remember, reopen } from './shelf'
import { GROUPS, HUE, TOOLS, type Tool, type Vals, defaults, toPdf } from './tools'
import { Compare, CropSpace, FormSpace, Preview, type Answers, type Margins } from './ui/Spaces'
import { BatchSpace } from './ui/Batch'
import { FlowSpace } from './ui/Flow'
import { LinkSpace } from './ui/Link'
import { MakerSpace } from './ui/Maker'
import { Read } from './ui/Read'
import { ScanSpace } from './ui/Scan'
import { ShareSpace } from './ui/Share'
import { TocSpace } from './ui/Toc'
import type { Job } from './ui/job'
import { Editor, type EditorHandle } from './ui/Editor'
import { Options } from './ui/Options'
import { PageView, urlOf } from './ui/Page'
import { Pages, itemsOf, type Item } from './ui/Pages'
import { SettingsSheet, UpdateNote, autoUpdates, checkUpdate, offerOnOpen } from './ui/Update'
import type { Release } from './update'

const kept = (id: string): Vals => { try { return JSON.parse(localStorage.getItem('quire.' + id) ?? '{}') } catch { return {} } }
const PRIVATE = new Set(['password', 'image', 'cert'])
/** These screens work before any file is open. */
const FREE = new Set(['scan', 'flow', 'batch', 'link', 'share'])
/** These bring their own work for the main button. */
const JOBS = new Set(['toc', 'maker', 'flow', 'batch', 'scan'])
const NO_CROP: Margins = { left: 0, top: 0, right: 0, bottom: 0 }
const ACCEPT: Record<string, string> = { pdf: '', image: 'image/*,.heic,.heif', print: '', none: '' }

/** Keeps a fault in one tool from taking the open files down with it. */
class Safe extends Component<{ children: React.ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null }
  static getDerivedStateFromError(err: Error) { return { err } }
  render() {
    return this.state.err ? <div className="empty still"><b>This tool stopped</b><span>Your files are still open. Go back and try again. Details: {this.state.err.message}</span></div> : this.props.children
  }
}

export function App() {
  const [docs, setDocs] = useState<Doc[]>([])
  const [tool, setTool] = useState<Tool | null>(null)
  const [vals, setVals] = useState<Vals>({})
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState<{ text: string; n: number } | null>(null)
  const [error, setError] = useState('')
  const [outs, setOuts] = useState<Out[] | null>(null)
  const [saved, setSaved] = useState<{ label: string; path: string } | null>(null)
  const [over, setOver] = useState(false)
  const [items, setItems] = useState<Item[]>([])
  const [picked, setPicked] = useState<Set<number>>(new Set())
  const [crop, setCrop] = useState(NO_CROP)
  const [answers, setAnswers] = useState<Answers>({})
  const [panel, setPanel] = useState<HTMLElement | null>(null)
  const [pins, setPins] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('quire.pins') ?? '[]') } catch { return [] } })
  const [recent, setRecent] = useState<Recent[]>([])
  const [flowList, setFlowList] = useState<Flow[]>([]), [flowId, setFlowId] = useState<string | null>(null)
  const [linkTo, setLinkTo] = useState<platform.LinkTo | null>(null)
  const [offer, setOffer] = useState<Release | null>(null), [settings, setSettings] = useState(false)
  const job = useRef<Job | null>(null)
  const [dark, setDark] = useState(() => (localStorage.getItem('quire.theme') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark')
  const picker = useRef<HTMLInputElement>(null), editor = useRef<EditorHandle | null>(null), live = useRef(docs)
  live.current = docs

  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; localStorage.setItem('quire.theme', dark ? 'dark' : 'light'); platform.setDark(dark) }, [dark])

  const openFiles = useCallback(async (files: File[]) => {
    if (!files.length) return
    setError(''); setOuts(null); setSaved(null)
    const bad: string[] = []
    for (const [i, f] of files.entries()) {
      setBusy({ text: files.length > 1 ? `Opening ${i + 1} of ${files.length}` : 'Opening', n: i / files.length })
      try { const d = await load(f.name, new Uint8Array(await f.arrayBuffer())); setDocs(l => [...l, d]); void remember(f, d).then(() => loadRecents()).then(setRecent, () => {}) } catch (e) { bad.push((e as Error).message) }
    }
    setBusy(null)
    if (bad.length) setError(bad.join(' '))
  }, [])
  useEffect(() => platform.onIncoming(f => { setTool(null); void openFiles(f) }), [openFiles])
  // A failed check stays quiet: offline is normal, and it must never get in the way
  useEffect(() => { if (platform.canUpdate && autoUpdates()) void checkUpdate().then(r => r && offerOnOpen(r) && setOffer(r), () => {}) }, [])
  useEffect(() => { void loadRecents().then(setRecent); void loadFlows().then(setFlowList); platform.onLinkTo(l => { setLinkTo(l); void openTool(toolOf('link')) }) }, [])
  const again = async (r: Recent) => { try { await openFiles([await reopen(r)]) } catch (e) { setError((e as Error).message); await dropRecent(r.id); setRecent(await loadRecents()) } }
  const forget = async () => { await clearRecents(); setRecent([]) }
  const pin = (id: string) => setPins(l => { const n = l.includes(id) ? l.filter(x => x !== id) : [...l, id]; localStorage.setItem('quire.pins', JSON.stringify(n)); return n })

  const pdfs = useMemo(() => docs.filter(d => d.kind === 'pdf' && !d.locked), [docs])
  const pdfKey = pdfs.map(d => d.id).join()
  // Newly added files join the page grid without disturbing work already done there
  useEffect(() => {
    setItems(l => {
      const have = new Set(l.flatMap(i => ('id' in i ? [i.id] : []))), now = new Set(pdfs.map(d => d.id))
      return [...l.filter(i => !('id' in i) || now.has(i.id)), ...itemsOf(pdfs.filter(d => !have.has(d.id)))]
    })
  }, [pdfKey])

  const openTool = async (t: Tool, flow: string | null = null) => {
    job.current = null; setFlowId(flow); setTool(t); setError(''); setOuts(null); setSaved(null); setCrop(NO_CROP); setAnswers({}); setItems(itemsOf(pdfs)); setPicked(new Set())
    const k = kept(t.id), d = defaults(t)
    for (const o of t.opts ?? []) if (o.key in k && !PRIVATE.has(o.type)) d[o.key] = k[o.key]
    if (t.id === 'toword' && !platform.office.word) d.by = 'quire'
    setVals(d)
    if (t.id === 'meta' && pdfs[0]) setVals(await engine.getMeta(pdfs[0].id))
  }
  useEffect(() => { if (tool?.id === 'meta' && pdfs[0]) void engine.getMeta(pdfs[0].id).then(setVals) }, [pdfKey])
  const home = () => { setTool(null); setOuts(null); setError(''); setSaved(null) }
  const setVal = (k: string, x: unknown) => setVals(v => {
    const n = { ...v, [k]: x }
    if (tool && !['meta', 'web'].includes(tool.id)) localStorage.setItem('quire.' + tool.id, JSON.stringify(Object.fromEntries((tool.opts ?? []).filter(o => !PRIVATE.has(o.type) && o.key !== 'pages').map(o => [o.key, n[o.key]]))))
    return n
  })
  useEffect(() => {
    window.quireBack = () => {
      const d = document.querySelector('dialog[open]') as HTMLDialogElement | null
      if (d) { d.close(); return true }
      if (outs) { setOuts(null); setSaved(null); return true }
      if (tool) { home(); return true }
      return false
    }
  })

  const closeDoc = (id: string) => { setDocs(l => l.filter(d => d.id !== id)); void engine.close(id) }
  const move = (i: number, d: number) => setDocs(l => { const n = [...l], [x] = n.splice(i, 1); n.splice(i + d, 0, x); return n })
  const unlock = async (d: Doc, pw: string) => { const r = await load(d.name, d.bytes, pw, d.id); if (r.locked) return false; setDocs(l => l.map(x => (x.id === d.id ? r : x))); return true }

  const fits = (d: Doc) => !tool || tool.accept === 'none' || (tool.accept === 'any' ? !d.locked : tool.accept === 'pdf' ? d.kind === 'pdf' && !d.locked : tool.accept === 'image' ? d.kind === 'image' : d.kind !== 'pdf')
  const use = tool ? docs.filter(fits).slice(0, tool.max ?? Infinity) : []
  const enough = !tool || tool.accept === 'none' || FREE.has(tool.space!) || use.length >= (tool.min ?? 1)
  const convertible = tool?.accept === 'pdf' ? docs.filter(d => d.kind !== 'pdf') : []

  const work = async (text: string, fn: (step: (n: number) => void) => Promise<void>) => {
    const step = (n: number) => setBusy(b => b && { ...b, n })
    setBusy({ text, n: 0 }); setError(''); setProgress(step)
    try { await fn(step) } catch (e) { setError((e as Error).message || 'That didn\'t work. Try again.') } finally { setBusy(null); setProgress(undefined) }
  }
  const run = () => work(tool!.verb, async step => {
    const d = use[0]
    let r: Out[]
    if (JOBS.has(tool!.space!)) { r = await job.current!.run(step); if (!r.length) return }
    else if (tool!.space === 'editor') {
      if (!editor.current?.count) throw new Error({ edit: 'Nothing has been changed yet.', sign: 'Place your signature on the page first.', redact: 'Mark something to redact first.' }[tool!.id])
      r = [{ name: `${stem(d.name)} ${{ edit: 'edited', sign: 'signed', redact: 'redacted' }[tool!.id]}.pdf`, bytes: await editor.current.run(), from: d.bytes.length, note: tool!.id === 'redact' ? 'The marked content is gone from the file, along with its hidden details.' : undefined }]
    } else if (tool!.space === 'crop') {
      if (!Object.values(crop).some(x => x > 0)) throw new Error('Drag an edge inwards to choose what to keep.')
      r = [{ name: stem(d.name) + ' cropped.pdf', bytes: await engine.crop(d.id, parsePages(vals.pages, d.pages.length), crop), from: d.bytes.length }]
    } else if (tool!.space === 'form') {
      r = [{ name: stem(d.name) + ' filled.pdf', bytes: await engine.fill(d.id, Object.entries(answers).map(([k, a]) => ({ page: +k.split(':')[0], index: +k.split(':')[1], ...a })), vals.flat), from: d.bytes.length }]
    } else r = await tool!.run!({ docs: use, v: vals, step, items: items.map(({ key: _k, ...i }) => i as PageRef), picked: items.flatMap((x, i) => (picked.has(x.key) ? [i] : [])) })
    // Protected files stay protected, so remember how to open the result
    setOuts(r.map(o => ({ ...o, password: o.password ?? d?.password })))
    setSaved(null)
  })
  const convertAll = () => work('Convert to PDF', async step => {
    for (const [i, d] of convertible.entries()) {
      const r = await toPdf(d), n = await load(stem(d.name) + '.pdf', r.bytes)
      setDocs(l => l.map(x => (x.id === d.id ? n : x))); step((i + 1) / convertible.length)
    }
  })
  const saveOuts = (l: Out[]) => work('Saving', async () => { const r = await platform.save(l); if (r) setSaved(r) })
  const continueWith = () => work('Opening', async () => {
    const n: Doc[] = []
    for (const o of outs!) n.push(await load(o.name, o.bytes, o.password, uid()))
    live.current.forEach(d => void engine.close(d.id))
    setDocs(n); home()
  })
  const onlyPdf = outs?.every(o => /\.pdf$/.test(o.name))

  const drop = (e: React.DragEvent) => { e.preventDefault(); setOver(false); void openFiles([...e.dataTransfer.files]) }
  const needle = q.trim().toLowerCase()
  const shown = TOOLS.filter(t => !needle || needle.split(/\s+/).every(w => `${t.name} ${t.hint} ${t.words ?? ''} ${t.group}`.toLowerCase().includes(w)))

  const surface = () => {
    if (tool && enough) {
      const d = use[0]
      switch (tool.space) {
        case 'pages': return <Pages docs={use} items={items.filter(i => !('id' in i) || use.some(u => u.id === i.id))} setItems={setItems} picked={picked} setPicked={setPicked} mode={tool.id as 'organise'} />
        case 'editor': return <Editor key={d.id + tool.id} doc={d} mode={tool.id as 'edit'} handle={h => { editor.current = h }} panel={panel} />
        case 'crop': return <CropSpace doc={d} m={crop} set={setCrop} panel={panel} />
        case 'form': return <FormSpace doc={d} answers={answers} set={setAnswers} panel={panel} />
        case 'preview': return <Preview key={d.id} doc={d} tool={tool} v={vals} />
        case 'compare': return <Compare docs={use} panel={panel} />
        case 'read': return <Read key={d.id} doc={d} panel={panel} hidden={!!outs} finish={(text, fn) => void work(text, async () => { const r = await fn(); setOuts(r.map(o => ({ ...o, password: d.password }))); setSaved(null) })} />
        case 'toc': return <TocSpace key={d.id} doc={d} panel={panel} job={job} />
        case 'maker': return <MakerSpace key={d.id} doc={d} panel={panel} job={job} />
        case 'flow': return <FlowSpace key={flowId} docs={use} panel={panel} job={job} start={flowId} saved={setFlowList} />
        case 'batch': return <BatchSpace panel={panel} job={job} />
        case 'link': return <LinkSpace docs={docs} panel={panel} open={openFiles} to={linkTo} />
        case 'share': return <ShareSpace doc={d} panel={panel} pick={() => picker.current?.click()} />
        case 'scan': return <ScanSpace docs={docs} v={vals} set={setVal} panel={panel} job={job} pick={() => picker.current?.click()} start={flowId === 'camera'} />
        case 'web': return <div className="empty still"><b>{vals.url || 'Web page to PDF'}</b><span>Type an address and Quire prints the page with sharp text and working links.</span></div>
      }
    }
    if (!docs.length) return <Empty tool={tool} open={() => picker.current?.click()} recent={recent} again={again} forget={forget} />
    return <Files docs={docs} fits={fits} tool={tool} close={closeDoc} move={move} unlock={unlock} add={() => picker.current?.click()} />
  }

  const theme = <button className="icon" onClick={() => setDark(!dark)} aria-label={dark ? 'Use light theme' : 'Use dark theme'}>{dark ? <Sun /> : <Moon />}</button>
  const gear = platform.canUpdate && <button className="icon" onClick={() => setSettings(true)} aria-label="Settings" title="Settings"><Settings /></button>
  return (
    <div className="shell">
    <header className="topbar">
      <button className="logo" onClick={home} aria-label="Quire, all tools"><svg viewBox="0 0 40 40" aria-hidden="true"><path d="M15 5 36 8 32 35 11 32Z" fill="#7fb3a4" /><path d="M8 7h15l8 8v20H8Z" className="sheet1" /><path d="m23 7 8 8h-8Z" fill="#ffcb2e" /></svg>Quire</button>
      <div className="tabs">{docs.map(d => <span key={d.id} className={'tab' + (tool && !outs && use.includes(d) ? ' on' : '')} title={d.name}>{d.locked ? <Lock /> : <FileText />}<b>{d.name}</b><button aria-label={`Close ${d.name}`} onClick={() => closeDoc(d.id)}><X /></button></span>)}
        <button className="icon plus" onClick={() => picker.current?.click()} aria-label="Open files" title="Open files"><Plus /></button></div>
      {gear}{theme}
    </header>
    <div className={`app${tool ? ' in-tool' : ''}${outs ? ' done' : ''}`} onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } }} onDragLeave={e => { if (!e.relatedTarget) setOver(false) }} onDrop={drop}>
      <input ref={picker} hidden type="file" multiple accept={tool ? ACCEPT[tool.accept] || undefined : undefined} onChange={e => { const f = [...(e.target.files ?? [])]; e.target.value = ''; void openFiles(f) }} />
      <main className={'mat' + (over ? ' over' : '')}>
        {/* The workspace stays alive behind the results, so Back returns to the same edits */}
        <div className="space" hidden={!!outs}><Safe key={(tool?.id ?? '') + (tool && FREE.has(tool.space!) ? '' : pdfKey)}>{surface()}</Safe></div>
        {outs && <Results outs={outs} save={o => saveOuts([o])} />}{busy && <div className="busy" role="status"><b>{busy.text}</b><progress max={1} value={busy.n || undefined} /></div>}{over && <div className="dropping">Drop to add</div>}</main>
      <aside className="drawer">
        {!tool ? <>
          <header className="brand"><h1>Quire</h1><span className="push" /><button className="scan-now" onClick={() => openTool(toolOf('scan'), 'camera')}><ScanLine /> Scan</button>{gear}{theme}</header>
          <label className="search"><Search /><input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="What do you need to do?" aria-label="Find a tool" onKeyDown={e => { if (e.key === 'Enter' && shown[0]) void openTool(shown[0]) }} /></label>
          {error && <p className="error" role="alert">{error}</p>}
          <nav className="tools">{['Pinned', ...GROUPS].map(g => {
            const l = g === 'Pinned' ? (needle ? [] : pins.map(id => TOOLS.find(t => t.id === id)).filter(t => !!t)) : shown.filter(t => t.group === g)
            const mine = g === 'Save time' ? flowList.filter(f => f.steps.length && (!needle || f.name.toLowerCase().includes(needle))) : []
            return !!(l.length + mine.length) && <section key={g} data-hue={HUE[g]}><h2>{g}</h2><ul>
              {l.map(t => <li key={t.id} data-hue={HUE[t.group]}><button className="tool" onClick={() => openTool(t)}><i className="tile"><t.icon /></i><span><b>{t.name}</b><small>{t.hint}</small></span></button><button className="pinit" aria-pressed={pins.includes(t.id)} aria-label={pins.includes(t.id) ? `Unpin ${t.name}` : `Pin ${t.name} to the top`} title={pins.includes(t.id) ? 'Unpin' : 'Pin to the top'} onClick={() => pin(t.id)}>{pins.includes(t.id) ? <PinOff /> : <Pin />}</button></li>)}
              {mine.map(f => <li key={f.id} className="wide"><button className="tool" onClick={() => openTool(toolOf('flow'), f.id)}><i className="tile trio">{f.steps.slice(0, 3).map(s => { const I = toolOf(s.tool).icon; return <I key={s.key} /> })}</i><span><b>{f.name}</b><small>{f.steps.map(s => toolOf(s.tool).name).join(', ')}</small></span></button></li>)}
            </ul></section> })}
            {!shown.length && !flowList.some(f => f.name.toLowerCase().includes(needle)) && <p className="tip">No tool matches “{q}”. Try a plainer word, like “smaller” or “photo”.</p>}</nav>
        </> : <>
          <header className="head" data-hue={HUE[tool.group]}><button className="icon" onClick={() => (outs ? (setOuts(null), setSaved(null)) : home())} aria-label={outs ? 'Back to options' : 'All tools'}><ArrowLeft /></button><div><h1>{outs ? 'Done' : tool.name}</h1><p>{outs ? summary(outs) : tool.hint}</p></div>{!outs && <button className="icon keep-pin" aria-pressed={pins.includes(tool.id)} aria-label={pins.includes(tool.id) ? 'Unpin this tool' : 'Pin this tool to the top'} title={pins.includes(tool.id) ? 'Unpin' : 'Pin to the top'} onClick={() => pin(tool.id)}><Pin /></button>}</header>
          <div className="body">
            {outs && <>
              {[...new Set(outs.map(o => o.note).filter(Boolean))].length === 1 && <p className="tip">{outs[0].note}</p>}
              {saved && <div className="saved-to" role="status"><p>Saved to <b>{saved.label}</b></p>{saved.path && <div className="row">{platform.kind === 'windows' && outs.length > 1 ? <button className="ghost" onClick={() => platform.openSaved(saved.path)}><FolderOpen /> Open folder</button> : <button className="ghost" onClick={() => platform.openSaved(saved.path)}><SquareArrowOutUpRight /> Open</button>}{platform.kind === 'windows' && outs.length === 1 && <button className="ghost" onClick={() => platform.reveal(saved.path)}><FolderOpen /> Show in folder</button>}</div>}</div>}
              <div className="stack">
                {onlyPdf && <button className="ghost" onClick={continueWith}><FilePlus /> Use another tool on {outs.length === 1 ? 'this' : 'these'}</button>}
                {onlyPdf && outs.length === 1 && <button className="ghost" onClick={async () => { await continueWith(); void openTool(toolOf('share')) }}><Link2 /> Share as a link</button>}
                {platform.canShare && <button className="ghost" onClick={() => work('Preparing', () => platform.share(outs))}><Share2 /> Share</button>}
                {platform.canPrint && onlyPdf && outs.length === 1 && <button className="ghost" onClick={() => work('Preparing', () => platform.print(outs[0]))}><Printer /> Print</button>}
                {outs.length > 1 && <button className="ghost" onClick={() => work('Packing', async () => { const r = await platform.save([{ name: `${tool.name}.zip`, bytes: await zip(outs) }]); if (r) setSaved(r) })}><FileArchive /> Save as one ZIP</button>}
              </div>
            </>}
            <div className="keep-options" hidden={!!outs}>
              {convertible.length > 0 && <div className="note"><p>{convertible.length === 1 ? `${convertible[0].name} isn't a PDF yet.` : `${convertible.length} files aren't PDFs yet.`}</p><button className="ghost" onClick={convertAll}>Convert to PDF</button></div>}
              {tool.max && docs.filter(fits).length > tool.max && <p className="tip">This tool works on {tool.max === 1 ? 'one file' : `${tool.max} files`} at a time, so it is using {tool.max === 1 ? <b>{use[0]?.name}</b> : 'the first ones'}.</p>}
              {tool.accept !== 'none' && !enough && <p className="tip">{needs(tool)}</p>}
              <div ref={setPanel} className="panel" />
              {tool.space === 'pages' && enough && <><p className="tip">{{ organise: 'Tap pages to pick them. Drag to reorder; on a touch screen, hold first. Shift-click picks a run.', extract: 'Tap the pages you want to keep.', remove: 'Tap the pages you want to delete.', rotate: 'Turn every page, or tap some first to turn only those.' }[tool.id]}</p>
                {tool.id === 'organise' && <button className="ghost" onClick={() => picker.current?.click()}><FilePlus /> Add pages from another file</button>}</>}
              {tool.opts && <Options opts={tool.opts} v={vals} set={setVal} />}
            </div>
            {error && <p className="error" role="alert">{error}</p>}
          </div>
          {outs ? <footer><button className="go" disabled={!!busy} onClick={() => saveOuts(outs)}><Save /> {outs.length === 1 ? 'Save' : `Save all ${outs.length}`}</button></footer>
            : <footer>{!enough || (tool.space === 'flow' && !use.length) ? <button className="go" onClick={() => picker.current?.click()}><FilePlus /> Choose {tool.accept === 'image' ? 'images' : 'files'}</button> : tool.verb && <button className="go" disabled={!!busy} onClick={run}>{tool.verb}</button>}</footer>}
        </>}
      </aside>
    </div>
    {settings && <SettingsSheet close={() => setSettings(false)} found={setOffer} />}
    {offer && <UpdateNote rel={offer} close={() => setOffer(null)} />}
    </div>
  )
}

const needs = (t: Tool) => (t.accept === 'image' ? 'Add at least one image.' : t.accept === 'any' ? 'Add the files to run this on.' : t.accept === 'print' ? `Add a file to convert: ${t.hint}.` : (t.min ?? 1) > 1 ? `Add ${t.min === 2 ? 'two' : t.min} ${t.max === 2 ? '' : 'or more '}PDFs.` : 'Add a PDF to start.')
function summary(o: Out[]) {
  const total = o.reduce((s, x) => s + x.bytes.length, 0)
  return o.length === 1 ? size(total) : `${o.length} files, ${size(total)}`
}

/** Sheets fanned out on the mat, over the angle guides every cutting mat has printed on it. */
const Art = () => <svg className="art" viewBox="0 0 520 520" aria-hidden="true">
  <g className="guides"><path d="M0 520 520 0M0 520 520 220M0 520 300 0" /><path d="M180 520A180 180 0 0 0 0 340M330 520A330 330 0 0 0 0 190M480 520A480 480 0 0 0 0 40" /></g>
  <g className="fan f3"><rect width="210" height="296" fill="#bcd3ca" /></g>
  <g className="fan f2"><rect width="210" height="296" fill="#dbe8e2" /><rect x="22" y="26" width="166" height="112" fill="#8fbfb0" /><circle cx="150" cy="56" r="14" fill="#ffcb2e" /><path d="M22 138 78 82l38 38 22-20 50 38Z" fill="#0e5a4a" /><path d="M22 164h166M22 182h166M22 200h110" /></g>
  <g className="fan f1"><path d="M0 0h166l44 44v252H0Z" fill="#fff" /><path d="M166 0l44 44h-44Z" fill="#cfe0d8" /><path d="M24 40h92" className="thick" /><rect x="20" y="85" width="132" height="15" fill="#ffcb2e" /><path d="M24 74h158M24 93h158M24 112h158M24 131h104" /><path d="M26 236c18-34 30-34 26-8s14 22 22 2 14-12 12 4 14 10 30-6" className="pen" /><path d="M24 256h130" /></g>
</svg>

function Empty({ tool, open, recent, again, forget }: { tool: Tool | null; open: () => void; recent: Recent[]; again: (r: Recent) => void; forget: () => void }) {
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  useEffect(() => {
    const m = Object.fromEntries(recent.filter(r => r.thumb).map(r => [r.id, URL.createObjectURL(r.thumb!)]))
    setThumbs(m)
    return () => Object.values(m).forEach(u => URL.revokeObjectURL(u))
  }, [recent])
  return <div className={'start' + (recent.length ? ' has-recent' : '')}>
    <button className="empty" onClick={open}><Art /><b>{tool ? needs(tool).replace(/\.$/, '') : 'Put your PDFs here'}</b><span>{platform.kind === 'android' ? 'Everything stays on this phone.' : 'Drop files anywhere. Everything stays on this computer.'}</span><i className="cta"><FilePlus /> Choose files</i></button>
    {recent.length > 0 && <section className="recent"><header><h2>Recent</h2><button onClick={forget}>Clear</button></header>
      <ul>{recent.map(r => { const G = glyph(r.name); return <li key={r.id}><button onClick={() => again(r)} title={r.path ?? r.name}><span className="snap">{thumbs[r.id] ? <img src={thumbs[r.id]} alt="" /> : <G />}</span><b>{r.name}</b></button></li> })}</ul></section>}
  </div>
}

/** A file on its own gets room; several share the mat. */
function thumb(d: Doc, solo: boolean) {
  const { w, h } = d.pages[0]
  const [W, H] = solo ? [Math.min(460, innerWidth * 0.62), innerHeight * (innerWidth < 820 ? 0.3 : 0.58)] : [170, 220]
  return Math.min(W, (H * w) / h)
}
const glyph = (n: string) => (/\.(xlsx?|csv)$/i.test(n) ? FileSpreadsheet : /\.pptx?$/i.test(n) ? Presentation : /\.(docx?|txt|md|rtf)$/i.test(n) ? FileText : FileIcon)
function Files({ docs, fits, tool, close, move, unlock, add }: { docs: Doc[]; fits: (d: Doc) => boolean; tool: Tool | null; close: (id: string) => void; move: (i: number, d: number) => void; unlock: (d: Doc, pw: string) => Promise<boolean>; add: () => void }) {
  return (
    <div className="scroll"><div className={'files' + (docs.length === 1 ? ' solo' : '')}>
      {docs.map((d, i) => {
        const G = glyph(d.name)
        return (
          <article key={d.id} className={'sheet-file' + (fits(d) || d.locked ? '' : ' off')}>
            <div className={'pile' + (d.pages.length > 1 ? ' many' : '')}>
              {d.locked ? <Unlock d={d} go={unlock} /> : d.kind === 'pdf' && d.pages[0] ? <PageView doc={d} page={0} width={thumb(d, docs.length === 1 && (!!tool || innerWidth > 820))} /> : d.kind === 'image' && !/hei[cf]$/i.test(d.name) ? <img src={urlOf(d.bytes)} alt="" /> : <div className="page plain"><G /><b>{d.name.split('.').pop()!.toUpperCase()}</b></div>}
            </div>
            <h3 title={d.name}>{d.name}</h3>
            <p>{d.kind === 'pdf' && !d.locked ? `${d.pages.length} page${d.pages.length === 1 ? '' : 's'}, ` : ''}{size(d.bytes.length)}{d.repaired ? ', damaged' : ''}</p>
            <div className="fileacts">
              {docs.length > 1 && <><button aria-label={`Move ${d.name} earlier`} disabled={!i} onClick={() => move(i, -1)}><ArrowLeft /></button><button aria-label={`Move ${d.name} later`} disabled={i === docs.length - 1} onClick={() => move(i, 1)}><ArrowRight /></button></>}
              <button aria-label={`Remove ${d.name}`} onClick={() => close(d.id)}><X /></button>
            </div>
          </article>
        )
      })}
      <button className="addmore" onClick={add}><FilePlus /><span>Add {tool?.accept === 'image' ? 'images' : 'files'}</span></button>
    </div></div>
  )
}
function Unlock({ d, go }: { d: Doc; go: (d: Doc, pw: string) => Promise<boolean> }) {
  const [pw, set] = useState(''), [bad, setBad] = useState(false)
  return <form className="page plain" onSubmit={async e => { e.preventDefault(); setBad(!(await go(d, pw))) }}><Lock /><input type="password" value={pw} onChange={e => { set(e.target.value); setBad(false) }} placeholder="Password" aria-label={`Password for ${d.name}`} aria-invalid={bad} /><button className="go">Open</button>{bad && <small role="alert">Wrong password</small>}</form>
}

function Results({ outs, save }: { outs: Out[]; save: (o: Out) => void }) {
  const [docs, setDocs] = useState<Record<number, Doc>>({})
  useEffect(() => {
    let live = true
    const ids: string[] = []
    void (async () => { for (const [i, o] of outs.slice(0, 24).entries()) if (/\.pdf$/.test(o.name)) { const d = await load(o.name, o.bytes, o.password); ids.push(d.id); if (!live) { void engine.close(d.id); return } setDocs(m => ({ ...m, [i]: d })) } })()
    return () => { live = false; ids.forEach(id => void engine.close(id)) }
  }, [outs])
  const notes = new Set(outs.map(o => o.note)).size > 1
  return (
    <div className="scroll"><div className={'files' + (outs.length === 1 ? ' solo' : '')}>{outs.map((o, i) => {
      const d = docs[i], G = glyph(o.name), diff = o.from ? 1 - o.bytes.length / o.from : 0
      return (
        <article key={i} className="sheet-file">
          <div className={'pile' + (d && d.pages.length > 1 ? ' many' : '')}>{d?.pages[0] ? <PageView doc={d} page={0} width={thumb(d, outs.length === 1)} /> : /\.(jpg|png)$/.test(o.name) ? <img src={urlOf(o.bytes)} alt="" loading="lazy" /> : <div className="page plain"><G /><b>{o.name.split('.').pop()!.toUpperCase()}</b></div>}</div>
          <h3 title={o.name}>{o.name}</h3>
          <p>{o.from && diff > 0.01 ? <>{size(o.from)} to <b>{size(o.bytes.length)}</b>, {Math.round(diff * 100)}% smaller</> : size(o.bytes.length)}</p>
          {notes && o.note && <p>{o.note}</p>}
          {outs.length > 1 && <div className="fileacts"><button aria-label={`Save ${o.name}`} onClick={() => save(o)}><Save /></button></div>}
        </article>
      )
    })}</div></div>
  )
}
