import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Download, FileText, Laptop, QrCode, Send } from 'lucide-react'
import * as platform from '../platform'
import { type Doc, size } from '../store'
import { type Listed, keyText, newKey, readKey, seal, unseal } from '../wire'
import { Field } from './Options'
import { Qr } from './Qr'

type Props = { docs: Doc[]; panel: HTMLElement | null; open: (f: File[]) => Promise<void>; to: platform.LinkTo | null }

function Host({ docs, panel, open }: Props) {
  const desk = platform.desk!
  const [nets, setNets] = useState<{ name: string; address: string }[] | null>(null), [net, setNet] = useState(''), [url, setUrl] = useState(''), [seen, setSeen] = useState(false), [err, setErr] = useState(''), [got, setGot] = useState<{ name: string; bytes: Uint8Array }[]>([]), [saved, setSaved] = useState('')
  const key = useRef(newKey()), add = useRef(open)
  add.current = open
  useEffect(() => { void desk.lan().then(l => { setNets(l); setNet(l[0]?.address ?? '') }) }, [])
  useEffect(() => {
    if (!net) return
    let live = true
    key.current = newKey(); setSeen(false); setUrl(''); setErr('')
    const off = desk.onLink(b => {
      try { const { head, body } = unseal<{ name: string }>(key.current, 'up', b); const name = String(head.name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 180) || 'file'; setGot(l => [...l, { name, bytes: body }]); void add.current([new File([body as BlobPart], name)]) } catch (e) { setErr((e as Error).message) }
    }, () => setSeen(true))
    desk.linkStart(net).then(r => { if (live) setUrl(`${r.origin}${r.path}#${keyText(key.current)}`) }, e => live && setErr(e.message))
    return () => { live = false; off(); desk.linkStop() }
  }, [net])
  useEffect(() => {
    if (!url) return
    const list: Listed = docs.map(d => ({ id: d.id, name: d.name, size: d.bytes.length }))
    void desk.linkOffer(seal(key.current, 'list', list), docs.map(d => ({ id: d.id, bytes: seal(key.current, 'down', { name: d.name }, d.bytes) })))
  }, [url, docs])
  return <>
    {panel && createPortal(<>
      <ol className="how"><li>Put the phone and this laptop on the same Wi-Fi, or on your phone's hotspot.</li><li>Scan the code with the phone's camera and open the link.</li><li>Pick files to send, or take the ones open here.</li></ol>
      <p className="tip">If Windows asks about the firewall, allow Quire on private networks. Files are encrypted on the way and touch no server. The link closes when you leave this screen.</p>
      {nets && nets.length > 1 && <Field o={{ key: 'net', type: 'choice', label: 'Network', def: '', look: 'cards', help: 'If the phone can\'t connect, try another one.', items: nets.map(n => [n.address, n.name, n.address]) }} x={net} set={setNet} />}
      {err && <p className="error" role="alert">{err}</p>}
      {got.length > 0 && <div className="saved-to" role="status"><p><b>{got.length === 1 ? got[0].name : `${got.length} files`}</b> arrived and {got.length === 1 ? 'is' : 'are'} open.{saved && ` Saved to ${saved}.`}</p><button className="ghost" onClick={async () => { const r = await platform.save(got); if (r) setSaved(r.label) }}><Download /> Save to this laptop</button></div>}
    </>, panel)}
    <div className="scroll linkup">{nets && !nets.length ? <div className="empty still"><b>No Wi-Fi found</b><span>Connect this laptop to Wi-Fi or to your phone's hotspot, then open this screen again.</span></div> : <>
      <div className="card">{url ? <Qr text={url} /> : <div className="qr" />}<p role="status">{seen ? 'Your phone is connected' : 'Scan with your phone'}</p></div>
      <div className="offer"><h2>{docs.length ? 'Your phone can take' : 'Nothing open to send yet'}</h2>{docs.length ? <ul>{docs.map(d => <li key={d.id}><FileText /><b>{d.name}</b><span>{size(d.bytes.length)}</span></li>)}</ul> : <p>Open a file with the + button at the top and it shows up on the phone.</p>}</div></>}</div>
  </>
}

function Guest({ docs, panel, open, to }: Props) {
  const [list, setList] = useState<Listed | null>(null), [err, setErr] = useState(''), [say, setSay] = useState(''), [busy, setBusy] = useState(false)
  const base = to ? to.origin + to.path : ''
  useEffect(() => {
    if (!to) return
    let live = true, t = 0
    const look = async () => {
      try { const { head } = unseal<Listed>(readKey(to.key), 'list', await platform.linkGet(base + 'list')); if (live) { setList(head); setErr('') } } catch (e) { if (live) { setErr((e as Error).message); setList(null) } }
      if (live) t = window.setTimeout(look, 4000)
    }
    void look()
    return () => { live = false; clearTimeout(t) }
  }, [to])
  const act = async (text: string, done: string, fn: () => Promise<void>) => { setBusy(true); setSay(text); try { await fn(); setSay(done) } catch (e) { setSay((e as Error).message) } finally { setBusy(false) } }
  if (!to) return <div className="empty still"><QrCode /><b>Scan the laptop</b><span>Open Quire on your laptop, choose “Phone and laptop”, and point this phone's camera at the code. Then tap “Open in the Quire app”.</span></div>
  return <>
    {panel && createPortal(<>
      <button className="go" disabled={busy || !docs.length || !list} onClick={() => act('Sending…', docs.length === 1 ? 'It\'s on your laptop.' : 'They\'re on your laptop.', async () => { for (const d of docs) await platform.linkPost(base + 'up', seal(readKey(to.key), 'up', { name: d.name }, d.bytes)) })}><Send /> {docs.length ? `Send ${docs.length === 1 ? docs[0].name : docs.length + ' files'}` : 'Open a file to send it'}</button>
      <p className="tip" role="status">{err || say || (list ? 'Connected to your laptop. Files are encrypted on the way.' : 'Connecting…')}</p></>, panel)}
    <div className="scroll"><div className="ledger"><h2><Laptop /> From your laptop</h2>{list && !list.length && <p>Nothing here yet. Open a file in Quire on the laptop and it shows up here.</p>}
      <ul>{list?.map(f => <li key={f.id}><FileText /><b>{f.name}</b><span>{size(f.size)}</span><button className="ghost" disabled={busy} onClick={() => act(`Getting ${f.name}…`, `${f.name} is open now.`, async () => { const { body } = unseal(readKey(to.key), 'down', await platform.linkGet(base + 'f/' + f.id)); await open([new File([body as BlobPart], f.name)]) })}>Get</button></li>)}</ul></div></div>
  </>
}
export const LinkSpace = (p: Props) => (platform.desk ? <Host {...p} /> : <Guest {...p} />)
