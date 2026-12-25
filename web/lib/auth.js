import crypto from 'node:crypto'
import { cookies, headers } from 'next/headers'

const secret = () => {
  const s = process.env.SESSION_SECRET
  if (!s || s.length < 24) throw new Error('SESSION_SECRET is missing or too short.')
  return s
}
export const same = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(), crypto.createHash('sha256').update(String(b)).digest())
const mac = s => crypto.createHmac('sha256', secret()).update(s).digest('base64url')
export const id = (n = 12) => { const c = 'abcdefghijkmnpqrstuvwxyz23456789'; return [...crypto.randomBytes(n)].map(b => c[b % 32]).join('') }

/** Signed, readable by us only: { ...data, x: when it stops working }. `kind` keeps one sort of pass from being used as another. */
export function seal(kind, data, seconds) {
  const b = Buffer.from(JSON.stringify({ ...data, x: Date.now() + seconds * 1000 })).toString('base64url')
  return `${b}.${mac(`${kind}:${b}`)}`
}
export function unseal(kind, s) {
  const [b, m] = String(s ?? '').split('.')
  if (!b || !m || !same(m, mac(`${kind}:${b}`))) return null
  try { const d = JSON.parse(Buffer.from(b, 'base64url')); return d.x > Date.now() ? d : null } catch { return null }
}

// ---- the owner ----
export const OWNER = 'quire_owner'
/** Tied to the password, so changing it signs every device out. */
const mark = () => mac('password:' + process.env.ADMIN_PASSWORD).slice(0, 16)
export const rightPassword = p => !!process.env.ADMIN_PASSWORD && typeof p === 'string' && p.length < 500 && same(p, process.env.ADMIN_PASSWORD)
export const ownerPass = days => seal('owner', { m: mark() }, days * 86400)
export async function isOwner() {
  if (!process.env.ADMIN_PASSWORD) return false
  const bearer = (await headers()).get('authorization')?.replace(/^Bearer /, '')
  const d = unseal('owner', bearer || (await cookies()).get(OWNER)?.value)
  return !!d && d.m === mark()
}

// ---- link passwords ----
export function hash(pw) { const salt = crypto.randomBytes(16).toString('base64url'); return { salt, key: crypto.scryptSync(pw, salt, 32).toString('base64url') } }
export const matches = (pw, h) => typeof pw === 'string' && pw.length < 500 && same(crypto.scryptSync(pw, h.salt, 32).toString('base64url'), h.key)

/** A visitor's address, scrambled so it is never stored. */
export async function visitor() { const h = await headers(); return mac('ip:' + (h.get('x-real-ip') ?? h.get('x-forwarded-for')?.split(',')[0] ?? 'local')).slice(0, 12) }

const tries = new Map()
/** Slows down guessing. True when this caller should wait. */
export function tooMany(key, max, minutes) {
  const now = Date.now(), l = (tries.get(key) ?? []).filter(t => t > now - minutes * 60e3)
  l.push(now); tries.set(key, l)
  if (tries.size > 5000) tries.clear()
  return l.length > max
}
export const secure = process.env.NODE_ENV === 'production' && !!process.env.VERCEL
