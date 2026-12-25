// The live scanner: shows the camera, outlines the page it sees and takes the picture once the page holds still.
import { useEffect, useRef, useState } from 'react'
import { Camera as Cam, Flashlight, Images, X } from 'lucide-react'
import * as platform from '../platform'
import { scanner } from '../scan/client'
import type { Pt } from '../scan/find'

type Props = { count: number; last?: string; card: boolean; setCard: (b: boolean) => void; once: boolean; shot: (b: Blob) => void; close: () => void; pick: () => void }
type Seen = { at: Pt[]; sign: Float32Array }
const HOLD = 850, off = (a: Pt[], b: Pt[]) => Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1])))

/** Android hands back a thumbnail unless a size is asked for. 20 megapixels is plenty for a page, and more only makes phones slow. */
async function biggest(track: MediaStreamTrack) {
  try {
    const c = await new (window as any).ImageCapture(track).getPhotoCapabilities(), w = c.imageWidth?.max, h = c.imageHeight?.max
    if (!w || !h) return {}
    const k = Math.min(1, Math.sqrt(20e6 / (w * h)))
    return { imageWidth: Math.floor(w * k), imageHeight: Math.floor(h * k) }
  } catch { return {} }
}

export function Camera({ count, last, card, setCard, once, shot, close, pick }: Props) {
  const box = useRef<HTMLDialogElement>(null), video = useRef<HTMLVideoElement>(null), app = useRef<HTMLInputElement>(null)
  const [auto, setAuto] = useState(() => localStorage.getItem('quire.scan.auto') !== 'off'), [torch, setTorch] = useState<boolean | null>(null)
  const [see, setSee] = useState<{ at: Pt[] | null; hold: number }>({ at: null, hold: 0 }), [dim, setDim] = useState({ w: 3, h: 4 }), [say, setSay] = useState('Starting the camera'), [fault, setFault] = useState<'blocked' | 'none' | ''>(''), [flash, setFlash] = useState(0), [tries, setTries] = useState(0)
  const live = useRef({ auto, shot, busy: false, off: false, take: async () => {} })
  live.current.auto = auto; live.current.shot = shot

  useEffect(() => { const d = box.current!; d.showModal(); return () => d.close() }, [])
  useEffect(() => {
    let stream: MediaStream | null = null, stop = false
    const L = live.current, v = video.current!
    let prev: Pt[] | null = null, since = 0, frames = 0, gone = 0, taken = null as Seen | null, seen = null as Seen | null
    let full: Promise<object> = Promise.resolve({})
    L.busy = false; setFault(''); setTorch(null)

    L.take = async () => {
      if (L.busy || !stream) return
      L.busy = true; setSay('Hold still'); taken = seen
      try {
        const track = stream.getVideoTracks()[0]
        let b: Blob | null = null
        // A real photo is far sharper than a video frame. Some phones can't take one here, so a frame is the fallback
        if ('ImageCapture' in window) b = await Promise.race([full.then(o => new (window as any).ImageCapture(track).takePhoto(o)).catch(() => null), new Promise<null>(r => setTimeout(() => r(null), 7000))])
        const frame = !b?.size || await createImageBitmap(b).then(p => { const small = p.width * p.height < v.videoWidth * v.videoHeight; p.close(); return small }, () => true)
        if (frame) { const c = new OffscreenCanvas(v.videoWidth, v.videoHeight); c.getContext('2d')!.drawImage(v, 0, 0); b = await c.convertToBlob({ type: 'image/jpeg', quality: 0.96 }) }
        if (stop) return
        navigator.vibrate?.(25); setFlash(n => n + 1); L.shot(b!); setSay('Got it. Next page')
      } catch { setSay('That didn\'t work. Press the button again') } finally { L.busy = false; since = 0; frames = 0; prev = null }
    }

    void (async () => {
      try {
        if (!(await platform.mayUseCamera())) throw new DOMException('', 'NotAllowedError')
        if (stop) return
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1920 } } })
      } catch (e) { if (!stop) { setFault(/NotAllowed|Security/.test((e as Error).name) ? 'blocked' : 'none'); setSay('') } return }
      if (stop) return stream.getTracks().forEach(t => t.stop())
      const track = stream.getVideoTracks()[0]
      // Android takes the camera away when you switch apps
      track.onended = () => { if (!stop) setTries(n => n + 1) }
      full = biggest(track)
      v.srcObject = stream
      await v.play().catch(() => {})
      if ((track.getCapabilities?.() as any)?.torch) setTorch(false)
      void track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as any] }).catch(() => {})
      setSay('Point at a page')
      while (!stop) {
        const t0 = performance.now()
        if (!L.busy && v.videoWidth && !document.hidden) {
          setDim(d => (d.w === v.videoWidth && d.h === v.videoHeight ? d : { w: v.videoWidth, h: v.videoHeight }))
          try {
            const k = 320 / Math.max(v.videoWidth, v.videoHeight), r = await scanner.live(await createImageBitmap(v, { resizeWidth: Math.round(v.videoWidth * k), resizeHeight: Math.round(v.videoHeight * k), resizeQuality: 'medium' }))
            if (stop) return
            if (!L.busy) {
              if (!r.corners) { if (++gone > 2) { prev = null; since = 0; if (gone > 3) taken = null; setSee({ at: null, hold: 0 }); setSay(s => (s.startsWith('Got') && gone < 12 ? s : 'Point at a page')) } }
              else {
                const at = r.corners as Pt[], now = performance.now()
                gone = 0; seen = { at, sign: r.sign }
                // Wait for the page to be turned or moved before taking another
                if (taken) { let d = 0; r.sign.forEach((x, i) => { d += Math.abs(x - taken!.sign[i]) }); if (off(at, taken.at) > 0.07 || d / 64 > 9) taken = null }
                if (!prev || off(at, prev) > 0.014 || r.sure < 0.55) { since = now; frames = 0 }
                frames++; prev = at
                const hold = taken || !L.auto || frames < 2 ? 0 : Math.min(1, (now - since) / HOLD)
                setSee({ at, hold }); if (!taken) setSay(L.auto ? 'Hold still' : 'Press the button to scan')
                if (hold >= 1 && frames >= 4) void L.take()
              }
            }
          } catch { /* a dropped frame */ }
        }
        await new Promise(r => setTimeout(r, Math.max(30, 110 - (performance.now() - t0))))
      }
    })()
    return () => { stop = true; stream?.getTracks().forEach(t => { t.onended = null; t.stop() }) }
  }, [tries])

  const light = async () => { const t = (video.current!.srcObject as MediaStream).getVideoTracks()[0]; try { await t.applyConstraints({ advanced: [{ torch: !torch } as any] }); setTorch(!torch) } catch { setTorch(null) } }
  return <dialog ref={box} className="cam" aria-label="Camera" onClose={close} onKeyDown={e => { if (e.key === ' ' && e.target === box.current) { e.preventDefault(); void live.current.take() } }}>
    <input ref={app} hidden type="file" accept="image/*" capture="environment" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { shot(f); close() } }} />
    <div className="cam-top"><button className="icon" aria-label="Close the camera" onClick={close}><X /></button>
      {!once && <div className="modes" role="group" aria-label="What to scan"><button aria-pressed={!card} onClick={() => setCard(false)}>Pages</button><button aria-pressed={card} onClick={() => setCard(true)}>ID card</button></div>}
      {torch !== null ? <button className="icon" aria-pressed={torch} aria-label="Light" onClick={light}><Flashlight /></button> : <span className="icon" />}</div>
    <div className="cam-view">
      <video ref={video} muted playsInline />
      {see.at && !fault && <svg viewBox={`0 0 ${dim.w} ${dim.h}`} aria-hidden="true"><polygon points={see.at.map(p => `${p[0] * dim.w},${p[1] * dim.h}`).join(' ')} style={{ fillOpacity: 0.08 + see.hold * 0.32 }} /></svg>}
      {flash > 0 && <i key={flash} className="flash" />}
      {fault ? <div className="cam-fault"><Cam /><b>{fault === 'blocked' ? 'Quire can\'t use the camera' : 'The camera didn\'t start'}</b><p>{fault === 'blocked' ? (platform.kind === 'android' ? 'Allow the camera for Quire in your phone\'s settings, then try again.' : 'Allow camera use for desktop apps in Windows settings, then try again.') : 'It may be missing or in use by another app. You can still scan from photos.'}</p>
        <button className="go" onClick={() => setTries(n => n + 1)}>Try again</button>{fault === 'blocked' && platform.kind === 'android' && <button className="ghost" onClick={platform.appSettings}>Open settings</button>}{fault === 'none' && platform.kind === 'android' && <button className="ghost" onClick={() => app.current?.click()}>Use the phone's camera app</button>}</div>
        : <p className="cam-say" role="status">{card && !once && !say.startsWith('Starting') && !live.current.busy ? `${say}. ${count % 2 ? 'Back' : 'Front'} of the card` : say}</p>}
    </div>
    <div className="cam-foot">
      <button className="cam-pick" onClick={() => { close(); pick() }}><Images /><span>Photos</span></button>
      <button className="cam-auto" aria-pressed={auto} onClick={() => { localStorage.setItem('quire.scan.auto', auto ? 'off' : 'on'); setAuto(!auto) }}>Auto {auto ? 'on' : 'off'}</button>
      <button className="shutter" aria-label="Take the picture" disabled={!!fault} onClick={() => void live.current.take()} />
      <span />
      <button className="cam-done" onClick={close}>{last && <img src={last} alt="" />}<span>{count && !once ? `Done, ${count}` : 'Done'}</span></button>
    </div>
  </dialog>
}
