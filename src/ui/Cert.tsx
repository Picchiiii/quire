import { useRef, useState } from 'react'
import { BadgeCheck, FileKey2 } from 'lucide-react'
import * as platform from '../platform'
import { makeCert, type CertFile } from '../sign'

/** Choose a .p12 or .pfx, or make one on the spot. */
export function CertField({ x, set }: { x: CertFile | null; set: (c: CertFile | null) => void }) {
  const pick = useRef<HTMLInputElement>(null)
  const [making, setMaking] = useState(false), [name, setName] = useState(''), [pw, setPw] = useState(''), [say, setSay] = useState('')
  const make = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return setSay('Type the name to sign with.')
    if (pw.length < 6) return setSay('Use a password of at least 6 characters. It protects your signing key.')
    setSay('Making it…')
    try {
      const c = await makeCert(name.trim(), pw), r = await platform.save([c])
      if (!r) return setSay('It wasn\'t saved, so it hasn\'t been used. Try again and choose where to keep it.')
      set(c); setMaking(false); setSay(`Saved to ${r.label}. Keep it safe: anyone with this file and its password can sign as you.`); setPw('')
    } catch (err) { setSay((err as Error).message) }
  }
  return (
    <div className="opt"><span>Certificate</span>
      {x && <p className="certified"><BadgeCheck /><b>{x.owner ?? x.name}</b></p>}
      <div className="row"><button type="button" className="ghost" onClick={() => pick.current?.click()}><FileKey2 /> {x ? 'Choose another' : 'Choose file'}</button>{!x && <button type="button" className="ghost" aria-expanded={making} onClick={() => setMaking(!making)}>Make my own</button>}</div>
      <input ref={pick} hidden type="file" accept=".p12,.pfx,application/x-pkcs12" onChange={async e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { set({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }); setSay(''); setMaking(false) } }} />
      {making && <form className="note" onSubmit={make}>
        <p>Your own certificate proves a PDF hasn't changed since you signed it. For official filings, use one from a licensed authority.</p>
        <div className="opt"><label htmlFor="cert-name">Your name</label><input id="cert-name" value={name} onChange={e => setName(e.target.value)} autoComplete="off" /></div>
        <div className="opt"><label htmlFor="cert-pw">New password</label><input id="cert-pw" type="password" value={pw} onChange={e => setPw(e.target.value)} autoComplete="new-password" /></div>
        <button className="ghost">Make and save certificate</button></form>}
      {say ? <small role="status">{say}</small> : !x && <small>A .p12 or .pfx file. It is only used here and never stored by Quire.</small>}
    </div>
  )
}
