import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, CircleAlert, FileText, FolderOpen, FolderSearch } from 'lucide-react'
import { engine } from '../engine/client'
import { type Flow, LINKS, flows, runSteps, toolOf } from '../flow'
import * as platform from '../platform'
import { load, size } from '../store'
import { GROUPS, type Vals, defaults } from '../tools'
import { Field, Options } from './Options'
import type { JobRef } from './job'

type Row = { rel: string; size: number; state?: 'ok' | 'bad' | 'now'; say?: string }
const CAN = LINKS.filter(t => t.id !== 'merge')
/** Windows only: the same work on every PDF in a folder, one file at a time so memory stays flat. */
export function BatchSpace({ panel, job }: { panel: HTMLElement | null; job: JobRef }) {
  const desk = platform.desk!
  const [dir, setDir] = useState<{ id: string; path: string } | null>(null), [deep, setDeep] = useState(false), [rows, setRows] = useState<Row[]>([]), [what, setWhat] = useState('t:compress'), [v, setV] = useState<Vals>(defaults(toolOf('compress'))), [saved, setSaved] = useState<Flow[]>([]), [out, setOut] = useState(''), [going, setGoing] = useState(false)
  const halt = useRef(false)
  useEffect(() => { void flows().then(l => setSaved(l.filter(f => f.steps.length))) }, [])
  useEffect(() => { if (dir) void desk.folderList(dir.id, deep).then(l => { setRows(l); setOut('') }) }, [dir, deep])
  useEffect(() => () => { halt.current = true }, [])
  const flow = what.startsWith('f:') ? saved.find(f => f.id === what.slice(2)) : undefined, tool = flow ? undefined : toolOf(what.slice(2))
  const mark = (i: number, f: Partial<Row>) => setRows(l => l.map((r, k) => (k === i ? { ...r, ...f } : r)))
  job.current = { run: async step => {
    if (!dir) throw new Error('Choose a folder first.')
    if (!rows.length) throw new Error('There are no PDFs in this folder.')
    const label = (flow?.name || tool!.name).toLowerCase(), steps = flow?.steps ?? [{ tool: tool!.id, v }]
    halt.current = false; setGoing(true); setRows(l => l.map(r => ({ ...r, state: undefined, say: undefined })))
    try {
      const to = await desk.folderOut(dir.id, label)
      setOut(to)
      for (const [i, r] of rows.entries()) {
        if (halt.current) break
        mark(i, { state: 'now' })
        document.querySelector(`[data-row="${i}"]`)?.scrollIntoView({ block: 'nearest' })
        let id = ''
        try {
          const cut = Math.max(r.rel.lastIndexOf('\\'), r.rel.lastIndexOf('/')), d = await load(r.rel.slice(cut + 1), await desk.folderRead(dir.id, r.rel))
          id = d.id
          if (d.locked) throw new Error('Skipped: it needs a password')
          const outs = await runSteps([d], steps, label, n => step((i + n) / rows.length))
          // Several results from one PDF get a folder of their own
          const sub = [cut > 0 ? r.rel.slice(0, cut) : '', outs.length > 1 ? r.rel.slice(cut + 1).replace(/\.pdf$/i, '') : ''].filter(Boolean).join('/')
          for (const o of outs) await desk.folderWrite(dir.id, sub, o.name, o.bytes)
          mark(i, { state: 'ok', say: outs.length === 1 ? size(outs[0].bytes.length) : `${outs.length} files` })
        } catch (e) { mark(i, { state: 'bad', say: (e as Error).message }) } finally { if (id) void engine.close(id) }
        step((i + 1) / rows.length)
      }
    } finally { setGoing(false) }
    return []
  } }
  const done = rows.filter(r => r.state === 'ok').length, bad = rows.filter(r => r.state === 'bad').length
  return <>
    {panel && createPortal(<>
      {out && !going && <div className="saved-to" role="status"><p><b>{done} of {rows.length} done.</b>{bad ? ` ${bad} couldn't be done; the list says why.` : ''}</p><button className="ghost" onClick={() => platform.openSaved(out)}><FolderOpen /> Open the results</button></div>}
      <div className="opt"><span>Folder</span><button className="ghost" disabled={going} onClick={async () => { const d = await desk.folder(); if (d) setDir(d) }}><FolderSearch /> {dir ? 'Choose another folder' : 'Choose folder'}</button></div>
      <Field o={{ key: 'deep', type: 'toggle', label: 'Include folders inside it', def: false }} x={deep} set={setDeep} />
      <div className="opt"><label htmlFor="batch-do">What to do</label><select id="batch-do" value={what} disabled={going} onChange={e => { setWhat(e.target.value); if (e.target.value.startsWith('t:')) setV(defaults(toolOf(e.target.value.slice(2)))) }}>
        {saved.length > 0 && <optgroup label="Your workflows">{saved.map(f => <option key={f.id} value={'f:' + f.id}>{f.name}</option>)}</optgroup>}
        {GROUPS.map(g => { const l = CAN.filter(t => t.group === g); return !!l.length && <optgroup key={g} label={g}>{l.map(t => <option key={t.id} value={'t:' + t.id}>{t.name}</option>)}</optgroup> })}</select></div>
      {tool?.opts && <Options opts={tool.opts} v={v} set={(k, x) => setV(o => ({ ...o, [k]: x }))} />}
      <p className="tip">Results go into a new folder inside the one you choose. Your original files are never touched.</p>
      {going && <button className="ghost" onClick={() => { halt.current = true }}>Stop after this file</button>}
    </>, panel)}
    {dir ? <div className="scroll"><div className="ledger"><h2>{dir.path}</h2><p>{rows.length ? `${rows.length} PDF${rows.length === 1 ? '' : 's'}, ${size(rows.reduce((n, r) => n + r.size, 0))}` : 'No PDFs here. Try including the folders inside it.'}</p>
      <ul>{rows.map((r, i) => <li key={r.rel} data-row={i} className={r.state}>{r.state === 'ok' ? <Check /> : r.state === 'bad' ? <CircleAlert /> : <FileText />}<b>{r.rel}</b><span>{r.state === 'now' ? 'Working…' : r.say ? (r.state === 'ok' ? `${size(r.size)} to ${r.say}` : r.say) : size(r.size)}</span></li>)}</ul></div></div>
      : <button className="empty" onClick={async () => { const d = await desk.folder(); if (d) setDir(d) }}><FolderSearch /><b>Choose a folder</b><span>Quire runs one tool, or a whole workflow, on every PDF inside.</span></button>}
  </>
}
