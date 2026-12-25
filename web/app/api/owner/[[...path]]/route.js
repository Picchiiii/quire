// Everything the owner does, from the dashboard (cookie) or the Quire app (bearer pass).
import { cookies } from 'next/headers'
import { OWNER, id, isOwner, ownerPass, rightPassword, secure, tooMany, visitor } from '@/lib/auth'
import { body, guard, json, pdf } from '@/lib/http'
import { FRESH, MAX_BYTES, Oops, PDF_PATH, all, change, clip, create, destroy, find, forOwner, newSlug, settle } from '@/lib/links'
import { devWrite, local, remove, sizeOf, stream, ticket } from '@/lib/store'

export const dynamic = 'force-dynamic'
export const maxDuration = 300
// The app calls from its own origin with a bearer pass. No cookies cross over, so any origin may ask.
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE', 'Access-Control-Max-Age': '86400' }

const stored = async p => {
  if (!PDF_PATH.test(p ?? '')) throw new Oops('That upload isn’t valid.')
  const size = await sizeOf(p)
  if (!size) throw new Oops('The PDF didn’t finish uploading. Try again.')
  return size
}
const need = async slug => { const l = await find(slug); if (!l) throw new Oops('This link doesn’t exist.', 404); return l }

async function route(req, { path = [] }) {
  const [what, slug, sub, n] = path, m = req.method
  if (what === 'login' && m === 'POST') {
    if (tooMany('login:' + (await visitor()), 10, 15)) throw new Oops('Too many tries. Wait 15 minutes.', 429)
    if (!process.env.ADMIN_PASSWORD) throw new Oops('Set ADMIN_PASSWORD in the Vercel project first.', 500)
    const { password, app } = await body(req)
    if (!rightPassword(password)) throw new Oops('Wrong password.', 401)
    if (app) return json({ pass: ownerPass(180) })
    ;(await cookies()).set(OWNER, ownerPass(30), { httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: 30 * 86400 })
    return json({ ok: true })
  }
  if (what === 'logout' && m === 'POST') { (await cookies()).delete(OWNER); return json({ ok: true }) }
  if (!(await isOwner())) throw new Oops('Sign in first.', 401)

  if (what === 'upload' && m === 'POST') {
    const b = await body(req)
    if (!(b.size > 0)) throw new Oops('That file is empty.')
    if (b.size > MAX_BYTES) throw new Oops('Links can hold PDFs up to 200 MB. Compress it first.', 413)
    const s = b.slug ? (await need(b.slug)).slug : newSlug()
    return json(await ticket(`pdf/${s}/${id(10)}.pdf`, MAX_BYTES, new URL(req.url).origin))
  }
  if (what === 'dev-upload' && m === 'PUT' && local) {
    const p = new URL(req.url).searchParams.get('path')
    if (!/^(pdf|back)\/[a-z0-9/]+\.pdf$/.test(p)) throw new Oops('Bad path')
    await devWrite(p, Buffer.from(await req.arrayBuffer())); return json({ ok: true })
  }
  if (what !== 'links') throw new Oops('Not found.', 404)
  if (!slug && m === 'GET') return json({ links: (await all()).map(forOwner) })
  if (!slug && m === 'POST') {
    const b = await body(req), size = await stored(b.path), set = { ...FRESH }
    settle(set, b.set)
    const now = new Date().toISOString(), link = { slug: b.path.match(PDF_PATH)[1], title: clip(b.title, 140) || 'Untitled', path: b.path, size, at: now, changed: now, epoch: 1, on: true, views: 0, last: null, people: [], set, comments: [], back: [], fails: {} }
    if (await find(link.slug)) throw new Oops('That upload was already used.')
    await create(link)
    return json({ link: forOwner(link) })
  }
  if (sub === 'file' && m === 'GET') { const l = await need(slug); return pdf(await stream(l.path), l.size, l.title + '.pdf') }
  if (sub === 'back' && m === 'GET') {
    const l = await need(slug), b = l.back.find(x => x.id === n && x.done)
    if (!b) throw new Oops('That copy is gone.', 404)
    return pdf(await stream(b.path), b.size, `${l.title}, from ${b.name}.pdf`)
  }
  if (sub === 'back' && m === 'DELETE') {
    let p
    const l = await change(slug, l => { p = l.back.find(x => x.id === n)?.path; l.back = l.back.filter(x => x.id !== n) })
    await remove([p]); return json({ link: forOwner(l) })
  }
  if (!sub && m === 'PATCH') {
    const b = await body(req), size = b.path ? await stored(b.path) : 0
    if (b.path && b.path.match(PDF_PATH)[1] !== slug) throw new Oops('That upload belongs to another link.')
    let old
    const l = await change(slug, l => {
      if (b.title !== undefined) l.title = clip(b.title, 140) || l.title
      if (typeof b.on === 'boolean') l.on = b.on
      if (b.resetViews) l.views = 0
      if (b.set && settle(l.set, b.set)) l.epoch++
      if (b.path) { old = l.path; l.path = b.path; l.size = size; l.changed = new Date().toISOString() }
    })
    if (old && old !== l.path) await remove([old])
    return json({ link: forOwner(l) })
  }
  if (!sub && m === 'DELETE') { await destroy(await need(slug)); return json({ ok: true }) }
  throw new Oops('Not found.', 404)
}
const h = guard(route, CORS)
export { h as GET, h as POST, h as PATCH, h as PUT, h as DELETE }
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS })
