'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, Copy, Download, ExternalLink, FilePlus, FileText, LogOut, MessageSquare, Replace, Signature, Trash2 } from 'lucide-react'
import { Mark, Qr, ago, api, save, size, upload } from './bits'

const O = '/api/owner/'
const STATE = { live: 'On', off: 'Turned off', date: 'Ended', views: 'View limit reached' }
const url = l => `${location.origin}/p/${l.slug}`
const day = 86400e3

export default function Desk() {
  const [links, setLinks] = useState(null), [out, setOut] = useState(false), [err, setErr] = useState(''), [at, setAt] = useState(null), [file, setFile] = useState(null), [over, setOver] = useState(false)
  const pick = useRef(null)
  const load = useCallback(async () => { try { setLinks((await api(O + 'links')).links); setOut(false); setErr('') } catch (e) { e.status === 401 ? setOut(true) : setErr(e.message) } }, [])
  useEffect(() => { void load() }, [load])
  const take = f => { if (!f) return; if (!/\.pdf$/i.test(f.name)) return setErr('Links hold PDFs. Turn other files into a PDF with Quire first.'); setErr(''); setFile(f); setAt(null) }
  const put = l => { setLinks(x => x.map(o => (o.slug === l.slug ? l : o))) }
  const one = links?.find(l => l.slug === at)
  if (out) return <SignIn done={load} />
  return <div className="desk" onDragOver={e => { e.preventDefault(); setOver(true) }} onDragLeave={e => { if (!e.relatedTarget) setOver(false) }} onDrop={e => { e.preventDefault(); setOver(false); take(e.dataTransfer.files[0]) }}>
    <header className="topbar"><a className="logo" href="/"><Mark />Quire</a><h1>Shared links</h1><button className="bar" onClick={async () => { await api(O + 'logout', 'POST'); setLinks(null); setOut(true) }}><LogOut /><span>Sign out</span></button></header>
    <input ref={pick} type="file" accept="application/pdf,.pdf" hidden onChange={e => { take(e.target.files[0]); e.target.value = '' }} />
    <div className={'deskgrid' + (one || file ? ' picked' : '')}>
      <main className={'mat list' + (over ? ' over' : '')}>
        {err && <p className="error" role="alert">{err}</p>}
        {!links ? !err && <p className="tip" role="status">Loading your links…</p> : <>
          <button className="newlink" onClick={() => pick.current.click()}><FilePlus /><b>Share a PDF</b><span>Choose one, or drop it here</span></button>
          {!links.length && <p className="tip">Nothing shared yet. Links you make in the Quire app show up here too.</p>}
          <ul>{links.map(l => <li key={l.slug}><button className={'linkrow' + (at === l.slug ? ' on' : '')} onClick={() => { setAt(l.slug); setFile(null) }}><FileText /><span><b>{l.title}</b><small>{l.views} {l.views === 1 ? 'view' : 'views'}{l.last ? `, last ${ago(l.last)}` : ''}</small></span>
            {l.comments.length > 0 && <i title="Comments"><MessageSquare />{l.comments.length}</i>}{l.back.length > 0 && <i title="Returned copies"><Signature />{l.back.length}</i>}{l.state !== 'live' && <em>{STATE[l.state]}</em>}</button></li>)}</ul></>}
      </main>
      <aside className="side">{file ? <New file={file} close={() => setFile(null)} made={l => { setLinks(x => [l, ...(x ?? [])]); setFile(null); setAt(l.slug) }} /> : one ? <One key={one.slug} l={one} put={put} close={() => setAt(null)} gone={() => { setLinks(x => x.filter(o => o.slug !== one.slug)); setAt(null) }} /> : <div className="sidebody blank"><p className="tip">Pick a link to see who opened it, read comments, collect signed copies or change its settings.</p></div>}</aside>
    </div></div>
}

function SignIn({ done }) {
  const [pw, setPw] = useState(''), [err, setErr] = useState('')
  return <div className="gatewrap"><div className="mat gate"><a className="logo" href="/"><Mark />Quire</a><form className="gatebox" onSubmit={async e => { e.preventDefault(); try { await api(O + 'login', 'POST', { password: pw }); await done() } catch (x) { setErr(x.message) } }}>
    <h1>Your shared links</h1><label>Owner password<input type="password" value={pw} onChange={e => setPw(e.target.value)} autoFocus autoComplete="current-password" required /></label>{err && <p className="error" role="alert">{err}</p>}<button className="go">Sign in</button></form></div></div>
}

const blank = { download: false, stamp: false, copy: true, comment: true, sign: false, form: false, until: null, max: null, locked: false }
/** Form state for a link's settings. `password` is only sent when it changes. */
function Settings({ v, set }) {
  const flag = (k, t, help) => <label className="flag"><span><b>{t}</b>{help && <small>{help}</small>}</span><input type="checkbox" role="switch" checked={v[k]} onChange={e => set({ ...v, [k]: e.target.checked })} /></label>
  const [ends, setEnds] = useState(v.until ? 'on' : 'never')
  const local = v.until ? new Date(Date.parse(v.until) - new Date().getTimezoneOffset() * 60e3).toISOString().slice(0, 16) : ''
  return <div className="settings">
    <h3>Who can open it</h3>
    <label className="flag"><span><b>Password</b></span><input type="checkbox" role="switch" checked={v.locked} onChange={e => set({ ...v, locked: e.target.checked, password: e.target.checked ? '' : null })} /></label>
    {v.locked && <input value={v.password ?? ''} onChange={e => set({ ...v, password: e.target.value })} placeholder={v.password === undefined ? 'Unchanged. Type to replace it' : 'Choose a password'} aria-label="Link password" autoComplete="off" />}
    <div className="two"><label>Ends<select value={ends} onChange={e => { const k = e.target.value; setEnds(k); set({ ...v, until: k === 'never' ? null : new Date(Date.now() + (k === 'on' ? 7 : +k) * day).toISOString() }) }}><option value="never">Never</option><option value="1">In 1 day</option><option value="7">In 1 week</option><option value="30">In 30 days</option><option value="on">On a date</option></select></label>
      <label>Views<select value={v.max === null ? '' : 'n'} onChange={e => set({ ...v, max: e.target.value ? 10 : null })}><option value="">No limit</option><option value="n">Limited</option></select></label></div>
    {ends === 'on' && <label>End date<input type="datetime-local" value={local} onChange={e => e.target.value && set({ ...v, until: new Date(e.target.value).toISOString() })} /></label>}
    {v.max !== null && <label>Stop after this many views<input type="number" min={1} max={1000000} value={v.max} onChange={e => set({ ...v, max: Math.max(1, Math.round(+e.target.value) || 1) })} /></label>}
    {flag('stamp', 'Print the viewer’s name on pages', 'Asks for a name first, then shows it faintly on every page')}
    <h3>What they can do</h3>
    {flag('download', 'Save and print', 'Off means view only. It can’t stop screenshots')}{flag('copy', 'Copy text')}{flag('comment', 'Comment on pages', 'Everyone with the link sees the comments')}{flag('sign', 'Sign and send back')}{flag('form', 'Fill in and send back', 'For PDFs with form fields')}
  </div>
}
const packed = ({ locked, password, ...v }) => ({ ...v, ...(password === undefined ? {} : { password: locked ? password : null }) })
const ready = v => !(v.locked && v.password === '')

function New({ file, close, made }) {
  const [v, set] = useState(blank), [title, setTitle] = useState(file.name.replace(/\.pdf$/i, '')), [n, setN] = useState(null), [err, setErr] = useState('')
  const go = async () => {
    setErr(''); setN(0.02)
    try { const t = await api(O + 'upload', 'POST', { size: file.size }); await upload(t, file, setN); made((await api(O + 'links', 'POST', { path: t.path, title, set: packed(v) })).link) } catch (e) { setErr(e.message); setN(null) }
  }
  return <><header><button className="icon" onClick={close} aria-label="Cancel"><ArrowLeft /></button><h2>Share a PDF</h2></header>
    <div className="sidebody"><label>Title<input value={title} onChange={e => setTitle(e.target.value)} maxLength={140} /></label><p className="tip">{file.name}, {size(file.size)}</p><Settings v={v} set={set} />{err && <p className="error" role="alert">{err}</p>}</div>
    <footer>{n === null ? <button className="go" disabled={!ready(v)} onClick={go}>Create link</button> : <><span role="status">Uploading</span><progress max={1} value={n} /></>}</footer></>
}

function One({ l, put, close, gone }) {
  const [v, set] = useState(l.set), [title, setTitle] = useState(l.title), [tab, setTab] = useState('settings'), [msg, setMsg] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [sure, setSure] = useState(false), pick = useRef(null)
  const act = async (fn, done) => { setBusy(true); setErr(''); setMsg(''); try { await fn(); setMsg(done ?? '') } catch (e) { setErr(e.message) } finally { setBusy(false) } }
  const patch = async b => { const r = await api(O + 'links/' + l.slug, 'PATCH', b); put(r.link); return r.link }
  const changed = title !== l.title || JSON.stringify(v) !== JSON.stringify(l.set)
  const csv = () => {
    const keys = [...new Set(l.back.flatMap(b => (b.answers ?? []).map(a => a[0])))], cell = s => { const t = String(s ?? ''); return `"${(/^[=+\-@\t]/.test(t) ? "'" + t : t).replace(/"/g, '""')}"` }
    save('\ufeff' + [['Name', 'Sent', ...keys], ...l.back.map(b => [b.name, b.at, ...keys.map(k => b.answers?.find(a => a[0] === k)?.[1])])].map(r => r.map(cell).join(',')).join('\r\n'), l.title + ' answers.csv')
  }
  return <><header><button className="icon" onClick={close} aria-label="Back to links"><ArrowLeft /></button><h2>{l.title}</h2></header>
    <div className="sidebody">
      <div className="share"><Qr text={url(l)} /><div><input readOnly value={url(l)} aria-label="Link" onFocus={e => e.target.select()} /><div className="row"><button className="ghost" onClick={() => act(() => navigator.clipboard.writeText(url(l)), 'Link copied.')}><Copy /> Copy link</button><a className="ghost" href={url(l)} target="_blank" rel="noreferrer"><ExternalLink /> Open</a></div></div></div>
      <p className="tip">{STATE[l.state]}. {l.views}{l.set.max ? ` of ${l.set.max}` : ''} {l.views === 1 ? 'view' : 'views'}{l.set.until ? `. Ends ${new Date(l.set.until).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : ''}</p>
      <div className="seg" role="group" aria-label="Show">{[['settings', 'Settings'], ['comments', `Comments ${l.comments.length || ''}`], ['back', `Returned ${l.back.length || ''}`], ['people', 'Viewers']].map(([k, t]) => <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>{t}</button>)}</div>
      {tab === 'settings' && <><label>Title<input value={title} onChange={e => setTitle(e.target.value)} maxLength={140} /></label><Settings v={v} set={set} />
        <h3>The file</h3><input ref={pick} type="file" accept="application/pdf,.pdf" hidden onChange={e => { const f = e.target.files[0]; e.target.value = ''; if (f) void act(async () => { const t = await api(O + 'upload', 'POST', { size: f.size, slug: l.slug }); await upload(t, f); await patch({ path: t.path }) }, 'Replaced. The link stays the same.') }} />
        <div className="stack"><button className="ghost" disabled={busy} onClick={() => pick.current.click()}><Replace /> Replace the PDF, keep the link</button>
          <button className="ghost" disabled={busy} onClick={() => act(() => patch({ on: !l.on }), l.on ? 'The link is off.' : 'The link is on again.')}>{l.on ? 'Turn link off' : 'Turn link on'}</button>
          {l.views > 0 && <button className="ghost" disabled={busy} onClick={() => act(() => patch({ resetViews: true }), 'Counting from zero.')}>Reset view count</button>}
          {sure ? <div className="row"><button className="ghost" onClick={() => setSure(false)}>Keep it</button><button className="ghost bad" disabled={busy} onClick={() => act(async () => { await api(O + 'links/' + l.slug, 'DELETE'); gone() })}>Delete for good</button></div> : <button className="ghost bad" onClick={() => setSure(true)}><Trash2 /> Delete link and file</button>}</div></>}
      {tab === 'comments' && (l.comments.length ? <><p className="tip">Open the link to reply or delete.</p><ul>{l.comments.map(c => <li key={c.id}><div className="said"><b>{c.name}{c.owner && <em>Owner</em>}</b><time>{ago(c.at)}</time><p>{c.body}</p><small>Page {c.page + 1}</small></div></li>)}</ul></> : <p className="tip">No comments yet.</p>)}
      {tab === 'back' && (l.back.length ? <>{l.back.some(b => b.answers?.length) && <button className="ghost" onClick={csv}><Download /> All answers as a spreadsheet</button>}<ul>{[...l.back].reverse().map(b => <li key={b.id}><div className="said"><b>{b.name}</b><time>{ago(b.at)}</time><p>{b.signed ? 'Signed copy' : 'Filled copy'}, {size(b.size)}</p>{b.answers?.length > 0 && <dl>{b.answers.map(([k, a], i) => <div key={i}><dt>{k}</dt><dd>{a || 'Left blank'}</dd></div>)}</dl>}
        <div className="row"><a className="ghost" href={`${O}links/${l.slug}/back/${b.id}`} download><Download /> Save PDF</a><button className="ghost bad" disabled={busy} aria-label={`Delete the copy from ${b.name}`} onClick={() => act(async () => put((await api(`${O}links/${l.slug}/back/${b.id}`, 'DELETE')).link), 'Deleted.')}><Trash2 /></button></div></div></li>)}</ul></> : <p className="tip">Nothing sent back yet. Turn on signing or form filling in Settings.</p>)}
      {tab === 'people' && (l.people.length ? <ul>{[...l.people].reverse().map((p, i) => <li key={i}><div className="said"><b>{p.name}</b><time>{ago(p.at)}</time></div></li>)}</ul> : <p className="tip">Names appear here when “Print the viewer’s name on pages” is on. Otherwise Quire only counts views.</p>)}
      {msg && <p className="tip" role="status">{msg}</p>}{err && <p className="error" role="alert">{err}</p>}
    </div>
    {tab === 'settings' && changed && <footer><button className="go" disabled={busy || !ready(v)} onClick={() => act(async () => { const n = await patch({ title, set: packed(v) }); set(n.set); setTitle(n.title) }, 'Saved.')}>Save changes</button></footer>}</>
}
