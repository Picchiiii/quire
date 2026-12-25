import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Copy, ExternalLink, FileText, Link2, MessageSquare, Send, Signature, Trash2 } from 'lucide-react'
import * as platform from '../platform'
import { SITE, type Shared, account, create, drop, list, signIn, signOut, urlOf } from '../share'
import { type Doc, size, stem } from '../store'
import type { Opt, Vals } from '../tools'
import { Options } from './Options'
import { Qr } from './Qr'

const OPTS: Opt[] = [
  { key: 'locked', type: 'toggle', label: 'Ask for a password', def: false },
  { key: 'password', type: 'text', label: 'Password', def: '', when: v => v.locked },
  { key: 'ends', type: 'choice', label: 'Link ends', def: 'never', items: [['never', 'Never'], ['1', '1 day'], ['7', '1 week'], ['30', '30 days']] },
  { key: 'limit', type: 'choice', label: 'Views', def: 'none', items: [['none', 'No limit'], ['some', 'Limited']] },
  { key: 'max', type: 'number', label: 'Stop after', def: 10, min: 1, max: 1000000, unit: 'views', when: v => v.limit === 'some' },
  { key: 'download', type: 'toggle', label: 'Allow saving', help: 'Off means view only. It can\'t stop screenshots.', def: false },
  { key: 'stamp', type: 'toggle', label: 'Print the viewer\'s name on pages', help: 'Asks for a name before opening.', def: false },
  { key: 'comment', type: 'toggle', label: 'Allow comments', def: true },
  { key: 'copy', type: 'toggle', label: 'Allow copying text', def: true },
  { key: 'sign', type: 'toggle', label: 'Let them sign and send back', def: false },
  { key: 'form', type: 'toggle', label: 'Let them fill in the form and send back', help: 'For PDFs with form fields.', def: false },
]
const STATE = { live: '', off: 'Off', date: 'Ended', views: 'View limit reached' }

export function ShareSpace({ doc, panel, pick }: { doc: Doc | undefined; panel: HTMLElement | null; pick: () => void }) {
  const [who, setWho] = useState(account), [pw, setPw] = useState('')
  const [v, setV] = useState<Vals>(() => Object.fromEntries(OPTS.map(o => [o.key, o.def]))), [title, setTitle] = useState('')
  const [links, setLinks] = useState<Shared[] | null>(null), [made, setMade] = useState<Shared | null>(null), [n, setN] = useState<number | null>(null), [err, setErr] = useState(''), [copied, setCopied] = useState(''), [sure, setSure] = useState('')
  useEffect(() => { setTitle(doc ? stem(doc.name) : ''); setMade(null) }, [doc?.id])
  const guard = async (fn: () => Promise<void>) => { setErr(''); try { await fn() } catch (e) { setErr((e as Error).message); setWho(account()) } }
  useEffect(() => { if (who) void guard(async () => setLinks(await list())) }, [who])
  const copy = (l: Shared) => guard(async () => { await navigator.clipboard.writeText(urlOf(l)); setCopied(l.slug); setTimeout(() => setCopied(''), 1800) })
  const go = () => guard(async () => {
    setN(0)
    try {
      const l = await create(doc!.bytes, title.trim() || stem(doc!.name), { download: v.download, stamp: v.stamp, copy: v.copy, comment: v.comment, sign: v.sign, form: v.form, until: v.ends === 'never' ? null : new Date(Date.now() + +v.ends * 864e5).toISOString(), max: v.limit === 'some' ? +v.max : null, ...(v.locked ? { password: v.password } : {}) }, setN)
      setMade(l); setLinks(x => [l, ...(x ?? [])])
    } finally { setN(null) }
  })
  const trouble = err && <p className="error" role="alert">{err}</p>
  return <>
    {panel && createPortal(!who ? <form className="stack" onSubmit={e => { e.preventDefault(); void guard(async () => { await signIn(pw); setPw(''); setWho(account()) }) }}>
      <p className="tip">Everything else in Quire stays on this device. A share link is different: it uploads the one PDF you choose to your own private storage.</p>
      <div className="opt"><label htmlFor="share-pw">Owner password for {new URL(SITE).host}</label><input id="share-pw" type="password" value={pw} onChange={e => setPw(e.target.value)} required /></div>
      {trouble}<button className="go">Sign in</button></form>
      : <>{made ? <div className="stack"><button className="go" onClick={() => copy(made)}>{copied === made.slug ? <Check /> : <Copy />} {copied === made.slug ? 'Copied' : 'Copy link'}</button>
        {platform.canShare && <button className="ghost" onClick={() => platform.shareText(urlOf(made))}><Send /> Send link</button>}<button className="ghost" onClick={() => platform.visit(urlOf(made))}><ExternalLink /> See it as a viewer</button><button className="ghost" onClick={() => setMade(null)}>Make another link</button></div>
        : doc ? <><div className="opt"><label htmlFor="share-title">Title</label><input id="share-title" type="text" value={title} maxLength={140} onChange={e => setTitle(e.target.value)} /></div>
          <Options opts={OPTS} v={v} set={(k, x) => setV(o => ({ ...o, [k]: x }))} />{doc.password && <p className="tip">This PDF has its own password. Viewers will need it too.</p>}
          {n === null ? <button className="go" disabled={v.locked && !v.password} onClick={go}><Link2 /> Create link</button> : <div role="status"><p className="tip">Uploading {size(doc.bytes.length)}</p><progress max={1} value={n || undefined} /></div>}</>
        : <button className="go" onClick={pick}><FileText /> Choose a PDF to share</button>}{trouble}
        <div className="stack"><button className="ghost" onClick={() => platform.visit(SITE + '/desk')}><ExternalLink /> Comments, signed copies and settings</button><button className="ghost" onClick={() => { signOut(); setWho(null); setLinks(null) }}>Sign out on this device</button></div></>, panel)}
    <div className="scroll">{!who ? <div className="empty still"><Link2 /><b>Share with a link</b><span>People open your PDF in any browser. They can comment, sign it or fill it in, and you decide who gets in and for how long.</span></div> : <>
      {made && <div className="linkup"><div className="card"><Qr text={urlOf(made)} label="QR code for the link" /><p>Scan to open</p></div><div className="offer"><h2>{made.title} is ready to share</h2><p className="madeurl">{urlOf(made)}</p></div></div>}
      <div className="ledger"><h2>Your links</h2>{!links ? <p role="status">{err ? 'They couldn\'t be loaded.' : 'Loading…'}</p> : !links.length && <p>Nothing shared yet.</p>}
        <ul>{links?.map(l => <li key={l.slug}><FileText /><b>{l.title}<small>{l.views} {l.views === 1 ? 'view' : 'views'}{STATE[l.state] && `, ${STATE[l.state].toLowerCase()}`}</small></b>
          {l.comments.length > 0 && <span title="Comments"><MessageSquare /> {l.comments.length}</span>}{l.back.length > 0 && <span title="Returned copies"><Signature /> {l.back.length}</span>}
          {sure === l.slug ? <><button className="ghost" onClick={() => setSure('')}>Keep</button><button className="ghost danger" onClick={() => guard(async () => { await drop(l.slug); setLinks(x => x!.filter(o => o.slug !== l.slug)); if (made?.slug === l.slug) setMade(null) })}>Delete</button></> : <><button className="ghost" aria-label={`Copy link to ${l.title}`} onClick={() => copy(l)}>{copied === l.slug ? <Check /> : <Copy />}</button><button className="ghost" aria-label={`Delete ${l.title}`} onClick={() => setSure(l.slug)}><Trash2 /></button></>}</li>)}</ul></div></>}</div>
  </>
}
