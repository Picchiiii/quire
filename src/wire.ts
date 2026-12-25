// Encryption for the Wi-Fi link. The key travels only in the QR code, never over the network.
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js'

const enc = new TextEncoder(), dec = new TextDecoder()
export type Kind = 'up' | 'list' | 'down'
export const newKey = () => crypto.getRandomValues(new Uint8Array(32))
export const keyText = (k: Uint8Array) => btoa(String.fromCharCode(...k)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
export const readKey = (s: string) => { const k = Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)); if (k.length !== 32) throw new Error('This link is incomplete. Scan the code again.'); return k }

/** The kind is authenticated too, so one message can't be passed off as another. */
export function seal(key: Uint8Array, kind: Kind, head: unknown, body: Uint8Array = new Uint8Array()) {
  const h = enc.encode(JSON.stringify(head)), plain = new Uint8Array(4 + h.length + body.length)
  new DataView(plain.buffer).setUint32(0, h.length)
  plain.set(h, 4); plain.set(body, 4 + h.length)
  const nonce = crypto.getRandomValues(new Uint8Array(24)), box = xchacha20poly1305(key, nonce, enc.encode('quire1 ' + kind)).encrypt(plain)
  const out = new Uint8Array(24 + box.length)
  out.set(nonce); out.set(box, 24)
  return out
}
export function unseal<T>(key: Uint8Array, kind: Kind, data: Uint8Array): { head: T; body: Uint8Array } {
  let p: Uint8Array
  try { p = xchacha20poly1305(key, data.slice(0, 24), enc.encode('quire1 ' + kind)).decrypt(data.slice(24)) } catch { throw new Error('That transfer was damaged or came from somewhere else. Scan the code again.') }
  const n = new DataView(p.buffer, p.byteOffset).getUint32(0)
  return { head: JSON.parse(dec.decode(p.subarray(4, 4 + n))), body: p.slice(4 + n) }
}
export type Listed = { id: string; name: string; size: number }[]
