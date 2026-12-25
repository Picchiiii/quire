// Share links: the one part of Quire that uses the internet, and only for a PDF you choose to share.
// To run your own, change this and connect-src in vite.config.ts, which blocks every other address.
export const SITE = 'https://quire-pdf.vercel.app'
export type Settings = { download: boolean; stamp: boolean; copy: boolean; comment: boolean; sign: boolean; form: boolean; until: string | null; max: number | null }
export type Shared = { slug: string; title: string; size: number; at: string; views: number; last: string | null; state: 'live' | 'off' | 'date' | 'views'; set: Settings & { locked: boolean }; comments: unknown[]; back: unknown[] }
type Account = { pass: string }
const KEY = 'quire.share'
export const account = (): Account | null => { try { return JSON.parse(localStorage.getItem(KEY) ?? 'null') } catch { return null } }
export const signOut = () => localStorage.removeItem(KEY)
export const urlOf = (l: Shared) => `${SITE}/p/${l.slug}`

async function call<T>(path: string, method = 'GET', data?: unknown, pass?: string): Promise<T> {
  let r: Response
  try { r = await fetch(`${SITE}/api/owner/${path}`, { method, headers: { ...(data ? { 'Content-Type': 'application/json' } : {}), ...(pass ? { Authorization: 'Bearer ' + pass } : {}) }, body: data ? JSON.stringify(data) : undefined }) } catch { throw new Error('Can\'t reach your share site. Check the internet connection.') }
  const j = await r.json().catch(() => ({ error: 'Your share site isn\'t answering properly. Try again in a moment.' }))
  if (r.status === 401 && pass) signOut()
  if (j.error) throw new Error(j.error)
  return j
}
const mine = <T>(path: string, method?: string, data?: unknown) => { const a = account(); if (!a) throw new Error('Sign in to your share site first.'); return call<T>(path, method, data, a.pass) }

export async function signIn(password: string) {
  const { pass } = await call<{ pass: string }>('login', 'POST', { password, app: true })
  localStorage.setItem(KEY, JSON.stringify({ pass }))
}
export const list = async () => (await mine<{ links: Shared[] }>('links')).links
export const drop = (slug: string) => mine('links/' + slug, 'DELETE')
/** Uploads the PDF, straight to your own private storage, and makes its link. */
export async function create(bytes: Uint8Array, title: string, set: Partial<Settings> & { password?: string | null }, step: (n: number) => void) {
  const t = await mine<{ path: string; token?: string; url?: string }>('upload', 'POST', { size: bytes.length }), body = new Blob([bytes as BlobPart], { type: 'application/pdf' })
  if (t.url) { if (!(await fetch(t.url, { method: 'PUT', body, headers: { Authorization: 'Bearer ' + account()!.pass } })).ok) throw new Error('The upload failed. Try again.') }
  else { const { put } = await import('@vercel/blob/client'); await put(t.path, body, { access: 'private', token: t.token!, contentType: 'application/pdf', multipart: bytes.length > 20e6, onUploadProgress: e => step(e.percentage / 105) }) }
  return (await mine<{ link: Shared }>('links', 'POST', { path: t.path, title, set })).link
}
