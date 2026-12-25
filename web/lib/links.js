// A link is one small JSON file: its settings, counts, comments and returned copies.
import { hash, id } from './auth'
import { names, readJson, remove, writeJson } from './store'

export const MAX_BYTES = 200 * 1024 * 1024
export const SLUG = /^[a-z0-9]{8,32}$/
export const PDF_PATH = /^pdf\/([a-z0-9]{8,32})\/[a-z0-9]{6,32}\.pdf$/
const file = slug => `link/${slug}.json`
export class Oops extends Error { constructor(message, status = 400) { super(message); this.status = status } }

export async function find(slug) { return SLUG.test(slug) ? ((await readJson(file(slug)))?.data ?? null) : null }
export async function create(link) { await writeJson(file(link.slug), link, null) }
/** Reads, changes and writes back. If someone else wrote in between, it starts again from their version. */
export async function change(slug, fn) {
  if (!SLUG.test(slug)) throw new Oops('This link doesn’t exist.', 404)
  for (let i = 0; i < 9; i++) {
    const r = await readJson(file(slug))
    if (!r) throw new Oops('This link doesn’t exist.', 404)
    const out = fn(r.data)
    if (out === false) return r.data
    try { await writeJson(file(slug), r.data, r.etag); return r.data } catch (e) { if (!e.stale) throw e }
    await new Promise(z => setTimeout(z, 40 + Math.random() * 120 * (i + 1)))
  }
  throw new Oops('Too many people are using this link at once. Try again in a moment.', 503)
}
export async function all() {
  const l = await names('link/')
  return (await Promise.all(l.map(p => find(p.slice(5, -5))))).filter(Boolean).sort((a, b) => (a.at < b.at ? 1 : -1))
}
export async function destroy(link) { await remove([link.path, ...link.back.map(b => b.path), file(link.slug)]) }

const FLAGS = ['download', 'stamp', 'copy', 'comment', 'sign', 'form']
export const FRESH = { pass: null, until: null, max: null, download: false, stamp: false, copy: true, comment: true, sign: false, form: false }
/** Applies the owner's choices to a link's settings. null means no limit. Returns whether old visits must end. */
export function settle(set, x = {}) {
  let restart = false
  for (const k of FLAGS) if (typeof x[k] === 'boolean') { if (k === 'stamp' && x[k] && !set[k]) restart = true; set[k] = x[k] }
  if ('until' in x) { const t = x.until === null ? null : Date.parse(x.until); if (Number.isNaN(t)) throw new Oops('That end date isn’t valid.'); set.until = t === null ? null : new Date(t).toISOString() }
  if ('max' in x) { if (x.max !== null && !(Number.isInteger(x.max) && x.max > 0 && x.max <= 1e6)) throw new Oops('The view limit must be a whole number above zero.'); set.max = x.max }
  if ('password' in x) {
    if (x.password !== null && (typeof x.password !== 'string' || !x.password || x.password.length > 200)) throw new Oops('Enter a password of up to 200 characters.')
    set.pass = x.password === null ? null : hash(x.password); restart = true
  }
  return restart
}
export const clip = (s, n) => String(s ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, n)
export const newSlug = () => id(14)

/** Why nobody can open this link right now, or null. */
export const ended = l => (!l.on ? 'off' : l.set.until && Date.parse(l.set.until) < Date.now() ? 'date' : null)
export const full = l => l.set.max !== null && l.views >= l.set.max

/** What the owner sees. The password itself is never sent back. */
export function forOwner({ fails, set: { pass, ...set }, back, comments, ...l }) {
  return { ...l, set: { ...set, locked: !!pass }, state: ended({ ...l, set }) ?? (full({ ...l, set }) ? 'views' : 'live'), comments: comments.map(c => show(c, null, true)), back: back.filter(b => b.done).map(({ path: _p, v: _v, ...b }) => b) }
}
export const show = (c, viewer, owner) => { const { v, ...x } = c; return { ...x, mine: owner ? !!c.owner : !!viewer && v === viewer } }
