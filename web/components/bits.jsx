'use client'
import { useMemo } from 'react'
import QRCode from 'qrcode'

export const Mark = () => <svg viewBox="0 0 40 40" aria-hidden="true"><path d="M15 5 36 8 32 35 11 32Z" fill="#7fb3a4" /><path d="M8 7h15l8 8v20H8Z" className="sheet1" /><path d="m23 7 8 8h-8Z" fill="#ffcb2e" /></svg>

export function Qr({ text }) {
  const d = useMemo(() => { const m = QRCode.create(text, { errorCorrectionLevel: 'M' }).modules; let p = ''; for (let y = 0; y < m.size; y++) for (let x = 0; x < m.size; x++) if (m.get(x, y)) p += `M${x} ${y}h1v1h-1z`; return { p, n: m.size } }, [text])
  return <svg className="qr" viewBox={`-3 -3 ${d.n + 6} ${d.n + 6}`} role="img" aria-label="QR code for this link"><path d={d.p} fill="#0a2a22" shapeRendering="crispEdges" /></svg>
}

export async function api(url, method = 'GET', data) {
  let r
  try { r = await fetch(url, { method, ...(data ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {}) }) } catch { throw new Error('No connection. Check your internet and try again.') }
  const j = await r.json().catch(() => ({ error: 'Something went wrong. Try again in a moment.' }))
  if (j.error) throw Object.assign(new Error(j.error), { status: r.status })
  return j
}
/** Sends a PDF straight to storage with a one-off pass from the server. */
export async function upload(t, blob, onProgress) {
  if (t.url) { const r = await fetch(t.url, { method: 'PUT', body: blob }); if (!r.ok) throw new Error('The upload failed. Try again.'); return }
  const { put } = await import('@vercel/blob/client')
  await put(t.path, blob, { access: 'private', token: t.token, contentType: 'application/pdf', multipart: blob.size > 20e6, onUploadProgress: e => onProgress?.(e.percentage / 100) })
}
export function save(bytes, name) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([bytes], { type: name.endsWith('.csv') ? 'text/csv' : 'application/pdf' })); a.download = name.replace(/[\\/:*?"<>|]/g, '_'); a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000)
}
export const size = n => (n < 1e6 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toFixed(1) + ' MB')
export function ago(t) {
  const s = (Date.now() - Date.parse(t)) / 1000
  if (s < 60) return 'just now'
  for (const [n, u] of [[86400, 'day'], [3600, 'hour'], [60, 'minute']]) if (s >= n) { const k = Math.floor(s / n); return k > 30 && u === 'day' ? new Date(t).toLocaleDateString() : `${k} ${u}${k > 1 ? 's' : ''} ago` }
}
