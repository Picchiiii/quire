// Settings, and the note that a newer Quire is out. Checking never blocks the app; a failed check says nothing unless asked.
import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import * as platform from '../platform'
import { SITE } from '../share'
import { size } from '../store'
import { type Release, findUpdate } from '../update'

declare const __QUIRE_VERSION__: string
export const VERSION = __QUIRE_VERSION__
const AUTO = 'quire.autoupdate'
export const autoUpdates = () => localStorage.getItem(AUTO) !== 'off'
const SKIP = 'quire.later'
/** On open, a version the person put off with Later isn't offered again. A newer one is, and clears that memory. */
export function offerOnOpen(r: Release) {
  const later = localStorage.getItem(SKIP)
  if (later === r.versionName) return false
  if (later) localStorage.removeItem(SKIP)
  return true
}
export const checkUpdate = () => findUpdate(`${SITE}/update/${platform.kind}.json`, platform.kind as 'windows' | 'android', VERSION, platform.getFeed)

function useModal(close: () => void) {
  const box = useRef<HTMLDialogElement>(null)
  useEffect(() => { const d = box.current; if (d && !d.open) d.showModal() }, [])
  return { ref: box, onClose: close }
}

export function UpdateNote({ rel, close }: { rel: Release; close: () => void }) {
  const [state, setState] = useState<'ask' | 'down' | 'checksum' | 'network' | 'opened'>('ask')
  const [n, setN] = useState(0)
  // Putting it off is remembered for this version. After the installer opened, closing remembers nothing
  const later = () => { if (state !== 'opened') localStorage.setItem(SKIP, rel.versionName); close() }
  const modal = useModal(later)
  const go = async () => {
    setState('down'); setN(0)
    try { await platform.installUpdate(rel, setN); setState('opened') } catch (e) { setState((e as Error).message === 'checksum' ? 'checksum' : 'network') }
  }
  return <dialog {...modal} className="sheet update" aria-label={`Quire ${rel.versionName} is out`}>
    <header><h2>Quire {rel.versionName} is out</h2><button className="icon" onClick={later} aria-label="Close"><X /></button></header>
    {rel.notes && <p className="whatsnew">{rel.notes}</p>}
    <p className="tip">You have {VERSION}. The download is {size(rel.size)}{platform.kind === 'android' ? ', then your phone asks you to tap Install.' : ', and Quire closes while the installer runs.'}</p>
    {state === 'down' && <div role="status" className="stack"><b>Downloading</b><progress max={1} value={n || undefined} /></div>}
    {state === 'checksum' && <p className="error" role="alert">The download didn't match the published file, so Quire didn't open it. Nothing has changed. Try again later.</p>}
    {state === 'network' && <p className="error" role="alert">The download didn't finish. Check the connection and try again later.</p>}
    {state === 'opened' && <p className="tip" role="status">{platform.kind === 'android' ? 'Tap Install on the next screen to finish. Your files and settings stay as they are.' : 'The installer is starting.'}</p>}
    <div className="row"><span className="push" /><button className="ghost" onClick={later}>{state === 'opened' ? 'Close' : 'Later'}</button>{state !== 'opened' && <button className="go" disabled={state === 'down'} onClick={go}>{state === 'ask' || state === 'down' ? 'Download' : 'Try again'}</button>}</div>
  </dialog>
}

export function SettingsSheet({ close, found }: { close: () => void; found: (r: Release) => void }) {
  const [auto, setAuto] = useState(autoUpdates)
  const [state, setState] = useState<'' | 'checking' | 'latest' | 'fail'>('')
  const modal = useModal(close)
  const check = async () => {
    setState('checking')
    try { const r = await checkUpdate(); if (r) { close(); found(r) } else setState('latest') } catch { setState('fail') }
  }
  return <dialog {...modal} className="sheet settings" aria-label="Settings">
    <header><h2>Settings</h2><button className="icon" onClick={close} aria-label="Close"><X /></button></header>
    <p className="tip">Quire {VERSION}</p>
    <label className="opt switch"><span>Automatic updates<small>Check for a new version each time Quire opens</small></span><input type="checkbox" role="switch" checked={auto} onChange={e => { setAuto(e.target.checked); localStorage.setItem(AUTO, e.target.checked ? 'on' : 'off') }} /></label>
    <div className="row"><button className="ghost" disabled={state === 'checking'} onClick={check}>{state === 'checking' ? 'Checking' : 'Check for updates'}</button>
      <span role="status" className="tip">{state === 'latest' ? 'You have the latest version.' : state === 'fail' ? 'Couldn\'t check right now. Try again later.' : ''}</span></div>
  </dialog>
}
