// What someone with a link can do. Every step checks the link's own settings again.
import { cookies } from 'next/headers'
import { id, isOwner, matches, seal, secure, unseal, visitor } from '@/lib/auth'
import { body, byScript, guard, json, pdf } from '@/lib/http'
import { Oops, change, clip, ended, find, full, show } from '@/lib/links'
import { local, remove, sizeOf, stream, ticket, devWrite } from '@/lib/store'

export const dynamic = 'force-dynamic'
export const maxDuration = 300
const HOURS = 12, TRIES = 8
const WHY = { off: 'The owner has turned this link off.', date: 'This link has ended.', views: 'This link has reached its view limit.' }

async function who(link) {
  if (await isOwner()) return { v: 'owner', owner: true, name: 'Owner' }
  const d = unseal('visit:' + link.slug, (await cookies()).get('quire_' + link.slug)?.value)
  return d && d.e === link.epoch ? { v: d.v, name: d.n } : null
}
const opened = (l, me) => {
  const { download, stamp, copy, comment, sign, form } = l.set
  return { state: 'open', title: l.title, size: l.size, version: l.changed, can: { download, copy, comment, sign, form }, stamp: stamp && !me.owner ? me.name : '', me: { name: me.name, owner: !!me.owner }, comments: comment ? l.comments.map(c => show(c, me.v, me.owner)) : [] }
}

async function route(req, { slug, path = [] }) {
  const [what, n] = path, m = req.method, link = await find(slug)
  if (!link) return json({ state: 'missing', why: 'This link doesn’t exist, or its owner deleted it.' }, 404)
  const me = await who(link), over = me?.owner ? null : ended(link)
  if (over) return json({ state: 'ended', why: WHY[over] }, 410)

  if (!what && m === 'GET') {
    if (me) return json(opened(link, me))
    if (full(link)) return json({ state: 'ended', why: WHY.views }, 410)
    return json({ state: 'gate', password: !!link.set.pass, name: link.set.stamp })
  }
  if (what === 'enter' && m === 'POST') {
    if (me) return json(opened(link, me))
    const b = await body(req), ip = await visitor(), name = clip(b.name, 60), f = link.fails[ip]
    if (link.set.pass) {
      if (f?.n >= TRIES && f.t > Date.now() - 15 * 60e3) throw new Oops('Too many wrong passwords. Wait 15 minutes.', 429)
      if (!matches(b.password, link.set.pass)) {
        await change(slug, l => { const o = l.fails[ip], old = !o || o.t < Date.now() - 15 * 60e3; l.fails = Object.fromEntries(Object.entries(l.fails).filter(([, x]) => x.t > Date.now() - 15 * 60e3).slice(-200)); l.fails[ip] = { n: old ? 1 : o.n + 1, t: Date.now() } })
        throw new Oops('Wrong password.', 401)
      }
    }
    if (link.set.stamp && name.length < 2) throw new Oops('Enter your name or email to open this PDF.')
    const v = id(12)
    const l = await change(slug, l => {
      const stop = ended(l) ?? (full(l) ? 'views' : null)
      if (stop) throw new Oops(WHY[stop], 410)
      if (l.epoch !== link.epoch) throw new Oops('The owner just changed this link. Reload the page.', 409)
      l.views++; l.last = new Date().toISOString(); delete l.fails[ip]
      if (name) l.people = [...l.people, { name, at: l.last }].slice(-300)
    })
    ;(await cookies()).set('quire_' + slug, seal('visit:' + slug, { v, e: l.epoch, n: name }, HOURS * 3600), { httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: HOURS * 3600 })
    return json(opened(l, { v, name }))
  }
  if (!me) throw new Oops('Open the link again to continue.', 401)

  if (what === 'file' && m === 'GET') {
    if (!byScript(req)) throw new Oops('Not available here.', 403)
    const s = await stream(link.path)
    if (!s) throw new Oops('The file is missing from storage.', 404)
    return pdf(s, link.size)
  }
  if (what === 'comments' && link.set.comment) {
    if (m === 'GET') return json({ comments: link.comments.map(c => show(c, me.v, me.owner)) })
    if (m === 'POST') {
      const b = await body(req), text = clip(b.body, 2000), name = me.owner ? 'Owner' : me.name || clip(b.name, 60), nums = a => Array.isArray(a) && a.length === 4 && a.every(Number.isFinite)
      if (!text) throw new Oops('Write something first.')
      if (!name) throw new Oops('Enter your name first.')
      if (!Number.isInteger(b.page) || b.page < 0 || b.page > 1e5 || !Array.isArray(b.rects) || b.rects.length > 80 || !b.rects.every(nums)) throw new Oops('That spot on the page isn’t valid.')
      const c = { id: id(10), v: me.v, name, ...(me.owner ? { owner: true } : {}), page: b.page, rects: b.rects.map(r => r.map(x => Math.round(x * 10) / 10)), quote: clip(b.quote, 400), body: text, re: null, at: new Date().toISOString() }
      const l = await change(slug, l => {
        if (l.comments.length >= 1000 || (!me.owner && l.comments.filter(x => x.v === me.v).length >= 100)) throw new Oops('This PDF has as many comments as it can hold.', 429)
        const top = b.re && l.comments.find(x => x.id === b.re)
        if (b.re && !top) throw new Oops('That comment was deleted.', 404)
        if (top) { c.re = top.re ?? top.id; c.page = top.page; c.rects = []; c.quote = '' }
        l.comments.push(c)
      })
      return json({ id: c.id, comments: l.comments.map(x => show(x, me.v, me.owner)) })
    }
    if (m === 'DELETE') {
      const l = await change(slug, l => {
        const c = l.comments.find(x => x.id === n)
        if (!c) return false
        if (!me.owner && c.v !== me.v) throw new Oops('You can only delete your own comments.', 403)
        l.comments = l.comments.filter(x => x.id !== n && x.re !== n)
      })
      return json({ comments: l.comments.map(x => show(x, me.v, me.owner)) })
    }
  }
  if (what === 'back' && (link.set.sign || link.set.form)) {
    if (m === 'POST' && !n) {
      const b = await body(req), name = me.name || clip(b.name, 60), room = link.size + 10e6, r = { id: id(10), v: me.v, name, at: new Date().toISOString(), done: false }
      if (!name) throw new Oops('Enter your name so the owner knows who sent this.')
      if (!(b.size > 0 && b.size <= room)) throw new Oops('The finished PDF is too big to send.', 413)
      r.path = `back/${slug}/${r.id}.pdf`
      const drop = []
      await change(slug, l => {
        drop.length = 0
        l.back = l.back.filter(x => { const dead = !x.done && Date.parse(x.at) < Date.now() - 3600e3; if (dead) drop.push(x.path); return !dead })
        if (l.back.length >= 500 || l.back.filter(x => x.v === me.v).length >= 10) throw new Oops('This link has as many returned copies as it can hold.', 429)
        l.back.push(r)
      })
      await remove(drop)
      const t = await ticket(r.path, room, new URL(req.url).origin)
      return json({ id: r.id, ...t, ...(t.url ? { url: `/api/p/${slug}/back/${r.id}` } : {}) })
    }
    const mine = link.back.find(x => x.id === n && x.v === me.v && !x.done)
    if (!mine) throw new Oops('That copy was already sent.', 404)
    if (m === 'PUT' && local) { await devWrite(mine.path, Buffer.from(await req.arrayBuffer())); return json({ ok: true }) }
    if (m === 'PATCH') {
      const b = await body(req), size = await sizeOf(mine.path)
      if (!size) throw new Oops('The PDF didn’t finish uploading. Try again.')
      const answers = Array.isArray(b.answers) ? b.answers.slice(0, 500).map(a => [clip(a?.[0], 200), clip(a?.[1], 4000)]) : []
      await change(slug, l => { const x = l.back.find(y => y.id === n); if (!x) throw new Oops('That copy was removed.', 404); Object.assign(x, { done: true, size, signed: !!b.signed, answers, at: new Date().toISOString() }) })
      return json({ ok: true })
    }
  }
  throw new Oops('That isn’t allowed on this link.', 403)
}
const h = guard(route)
export { h as GET, h as POST, h as PATCH, h as PUT, h as DELETE }
