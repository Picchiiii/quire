import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDown, ArrowUp, BookmarkPlus, IndentDecrease, IndentIncrease, Trash2, Wand2 } from 'lucide-react'
import { engine } from '../engine/client'
import type { Bookmark } from '../engine/extra'
import { type Doc, stem } from '../store'
import { PageView, Pager, useSize } from './Page'
import type { JobRef } from './job'

type Row = Bookmark & { key: number }
let keys = 0
const keyed = (l: Bookmark[]): Row[] => l.map(b => ({ ...b, key: ++keys }))
export function TocSpace({ doc, panel, job }: { doc: Doc; panel: HTMLElement | null; job: JobRef }) {
  const [list, setList] = useState<Row[] | null>(null), [page, setPage] = useState(0), [say, setSay] = useState('')
  const [area, room] = useSize<HTMLDivElement>(), added = useRef<number | null>(null)
  useEffect(() => { let live = true; void engine.outline(doc.id).then(l => live && setList(keyed(l))); return () => { live = false } }, [doc.id])
  job.current = { run: async () => {
    if (!list) throw new Error('Still reading the bookmarks. Try again in a moment.')
    return [{ name: stem(doc.name) + ' bookmarked.pdf', bytes: await engine.setOutline(doc.id, list), from: doc.bytes.length, note: list.length ? `${list.length} bookmark${list.length === 1 ? '' : 's'}. They show in the side panel of any PDF reader.` : 'All bookmarks removed.' }]
  } }
  const patch = (k: number, f: Partial<Row>) => setList(l => l!.map(b => (b.key === k ? { ...b, ...f } : b)))
  const shift = (i: number, d: number) => setList(l => { const n = [...l!], [x] = n.splice(i, 1); n.splice(i + d, 0, x); return n })
  const add = () => { const r = { title: '', page, level: 0, key: ++keys }; added.current = r.key; setList(l => { const n = [...(l ?? [])], at = n.findIndex(b => b.page > page); n.splice(at < 0 ? n.length : at, 0, r); return n }) }
  const guess = async () => {
    setSay('Looking for headings…')
    const h = await engine.headings(doc.id)
    if (h.length) setList(keyed(h))
    setSay(h.length ? `Found ${h.length}. Check them, then save.` : 'No headings stood out. Scanned pages need “Make searchable” first.')
  }
  const pg = doc.pages[page]
  return <>
    {panel && createPortal(<>
      <div className="row"><button className="ghost" onClick={add}><BookmarkPlus /> Bookmark page {page + 1}</button><button className="ghost" onClick={guess}><Wand2 /> {list?.length ? 'Rebuild from headings' : 'Build from headings'}</button></div>
      <p className="tip" role="status">{say || (list && !list.length ? 'No bookmarks yet. Go to a page and add one, or let Quire build them from the headings.' : '')}</p>
      <ol className="toc">{list?.map((b, i) => (
        <li key={b.key} style={{ marginLeft: Math.min(b.level, 4) * 16 }} className={b.page === page ? 'here' : ''}>
          <div className="toc-main"><input value={b.title} autoFocus={added.current === b.key} placeholder="Name this bookmark" aria-label={`Bookmark ${i + 1}`} onFocus={() => setPage(b.page)} onChange={e => patch(b.key, { title: e.target.value })} />
            <label>p. <input inputMode="numeric" aria-label={`Page for ${b.title || 'bookmark'}`} value={b.page + 1} onChange={e => { const n = +e.target.value; if (n >= 1 && n <= doc.pages.length) { patch(b.key, { page: n - 1 }); setPage(n - 1) } }} /></label></div>
          <div className="toc-acts"><button title="Move up" disabled={!i} onClick={() => shift(i, -1)}><ArrowUp /></button><button title="Move down" disabled={i === list.length - 1} onClick={() => shift(i, 1)}><ArrowDown /></button>
            <button title="Move out a level" disabled={!b.level} onClick={() => patch(b.key, { level: b.level - 1 })}><IndentDecrease /></button><button title="Move in a level" disabled={!i || b.level > list[i - 1].level} onClick={() => patch(b.key, { level: b.level + 1 })}><IndentIncrease /></button>
            <button title="Delete" onClick={() => setList(l => l!.filter(x => x.key !== b.key))}><Trash2 /></button></div>
        </li>))}</ol>
    </>, panel)}
    <div className="matbar"><Pager page={page} total={doc.pages.length} set={setPage} /></div>
    <div className="scroll stage" ref={area}><PageView key={page} doc={doc} page={page} width={Math.max(120, Math.min(room.w - 32, ((room.h - 32) * pg.w) / pg.h, 1000))} /></div>
  </>
}
