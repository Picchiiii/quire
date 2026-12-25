// The sharing service, end to end. Usage: node test/share.mjs <base url> <owner password> <scratch folder>
import { chromium } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
const [base, PW, dir] = process.argv.slice(2), live = !/localhost|127\.0\.0\.1/.test(base), py = (...a) => execFileSync('python', ['-I', 'test/share.py', ...a], { encoding: 'utf8' })
const form = path.join(dir, 'consent.pdf'), pdf = (py('make', form), fs.readFileSync(form))
let bad = 0, n = 0, dropped = 0
// A socket the network drops is tried once more, and counted; an answer from the server never is
const fetch = async (...a) => { try { return await globalThis.fetch(...a) } catch (e) { if (!/ECONNRESET|other side closed|SOCKET/.test(String(e.cause?.code) + e.cause)) throw e; dropped++; return globalThis.fetch(...a) } }
const ok = (what, pass, more = '') => { n++; if (!pass) bad++; console.log(pass ? 'ok  ' : 'FAIL', what, pass ? '' : more) }
class Who {
  jar = new Map(); pass = ''
  async go(p, method = 'GET', data, h = {}) {
    const r = await fetch(base + p, { method, redirect: 'manual', headers: { ...(this.jar.size ? { cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') } : {}), ...(this.pass ? { authorization: 'Bearer ' + this.pass } : {}), ...(data ? { 'content-type': 'application/json' } : {}), ...h }, body: data && JSON.stringify(data) })
    for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); this.jar.set(k, v) }
    const b = new Uint8Array(await r.arrayBuffer()); let j = null
    if (r.status >= 500) console.log('  5xx', r.status, method, p, r.headers.get('x-vercel-error'), new TextDecoder().decode(b).slice(0, 200))
    try { j = JSON.parse(new TextDecoder().decode(b)) } catch { /* a file */ }
    return { s: r.status, j, b, h: r.headers }
  }
}
const me = new Who(), O = '/api/owner/', made = []
const send = async t => { if (t.url) await fetch(new URL(t.url, base), { method: 'PUT', headers: { authorization: 'Bearer ' + me.pass }, body: pdf }); else { const { put } = await import('../web/node_modules/@vercel/blob/dist/client.js'); await put(t.path, new Blob([pdf]), { access: 'private', token: t.token, contentType: 'application/pdf' }) } }
const link = async set => { const t = (await me.go(O + 'upload', 'POST', { size: pdf.length })).j; await send(t); const l = (await me.go(O + 'links', 'POST', { path: t.path, title: 'Consent form', set })).j.link; made.push(l.slug); return l }

const api = async () => {
  const a = new Who()
  ok('owner pages need a sign-in', (await a.go(O + 'links')).s === 401 && (await a.go(O + 'upload', 'POST', { size: 5 })).s === 401)
  ok('wrong owner password', (await a.go(O + 'login', 'POST', { password: 'nope' })).s === 401)
  a.pass = 'e30.abc'; ok('forged pass', (await a.go(O + 'links')).s === 401)
  const p = '/api/p/', open = await link({}), u = p + open.slug, v = new Who()
  ok('new links have no limits', open.set.until === null && open.set.max === null && !open.set.locked)
  ok('file needs an open visit', (await v.go(u + '/file')).s === 401)
  const e = await v.go(u + '/enter', 'POST', {}), f = await v.go(u + '/file')
  ok('open and read', e.j.state === 'open' && Buffer.compare(f.b, pdf) === 0 && f.h.get('cache-control').includes('no-store'))
  ok('address bar can’t fetch the file', (await v.go(u + '/file', 'GET', null, { 'sec-fetch-dest': 'document', 'sec-fetch-site': 'none' })).s === 403)
  await v.go(u + '/enter', 'POST', {}); ok('a reload isn’t a new view', (await me.go(O + 'links')).j.links.find(l => l.slug === open.slug).views === 1)
  ok('sending back is off unless allowed', (await v.go(u + '/back', 'POST', { size: 10, name: 'X' })).s === 403)
  ok('a visitor can’t use owner actions', (await v.go(O + 'links/' + open.slug, 'DELETE')).s === 401)
  const K = live ? 4 : 12, many = await Promise.all(Array.from({ length: K }, (_, i) => v.go(u + '/comments', 'POST', { page: 0, rects: [[1, 2, 3, 4]], body: 'Note ' + i, name: 'Asha' })))
  const all = (await v.go(u + '/comments')).j.comments
  ok(`${K} comments at once all survive`, many.every(r => r.s === 200) && all.length === K, many.map(r => r.s + (r.j.error ?? '')).join())
  ok('no visitor ids leak', !JSON.stringify(all).includes('"v"'))
  const w = new Who(); await w.go(u + '/enter', 'POST', {})
  const no = await w.go(`${u}/comments/${all[0].id}`, 'DELETE'); ok('can’t delete someone else’s comment', no.s === 403, no.s + JSON.stringify(no.j))
  ok('reply, then delete own thread', (await v.go(u + '/comments', 'POST', { page: 0, rects: [], re: all[0].id, body: 'Yes', name: 'Asha' })).s === 200 && (await v.go(`${u}/comments/${all[0].id}`, 'DELETE')).j.comments.length === K - 1)
  ok('bad comment places refused', (await v.go(u + '/comments', 'POST', { page: -1, rects: [['x']], body: 'a', name: 'b' })).s === 400)

  const lock = await link({ password: 'मेरा पासवर्ड', max: live ? 2 : 5 }), q = p + lock.slug, g = new Who()
  ok('password never sent back', !JSON.stringify(lock).includes('salt') && lock.set.locked)
  ok('gate hides the title', !JSON.stringify((await g.go(q)).j).includes('Consent'))
  g.jar.set('quire_' + lock.slug, v.jar.get('quire_' + open.slug)); ok('a visit to one link doesn’t open another', (await g.go(q + '/file')).s === 401)
  ok('wrong link password', (await g.go(q + '/enter', 'POST', { password: 'x' })).s === 401)
  const M = live ? 2 : 5, crowd = await Promise.all(Array.from({ length: M + 3 }, () => new Who().go(q + '/enter', 'POST', { password: 'मेरा पासवर्ड' })))
  ok(`view limit holds under a rush (${M})`, crowd.filter(r => r.s === 200).length === M, crowd.map(r => r.s).join())
  ok('limit can be lifted', (await me.go(O + 'links/' + lock.slug, 'PATCH', { set: { max: null } })).j.link.set.max === null && (await g.go(q + '/enter', 'POST', { password: 'मेरा पासवर्ड' })).s === 200)
  await me.go(O + 'links/' + lock.slug, 'PATCH', { set: { password: 'new one' } }); ok('changing the password ends old visits', (await g.go(q + '/file')).s === 401)
  if (!live) { let last; for (let i = 0; i < 9; i++) last = await new Who().go(q + '/enter', 'POST', { password: 'guess' + i }); ok('guessing is stopped', last.s === 429 && (await new Who().go(q + '/enter', 'POST', { password: 'new one' })).s === 429, last.s) }
  const patch = b => me.go(O + 'links/' + open.slug, 'PATCH', b)
  await patch({ set: { until: new Date(Date.now() - 1000).toISOString() } }); ok('ended link closes open visits too', (await v.go(u + '/file')).s === 410)
  await patch({ set: { until: null } }); ok('end date can be removed', (await v.go(u + '/file')).s === 200)
  await patch({ on: false }); ok('turned off', (await v.go(u)).s === 410); await patch({ on: true })
  await patch({ set: { stamp: true } }); ok('asking for names ends unnamed visits', (await v.go(u + '/file')).s === 401 && (await v.go(u + '/enter', 'POST', {})).s === 400 && (await v.go(u + '/enter', 'POST', { name: 'Asha R' })).j.stamp === 'Asha R')
  const t = (await me.go(O + 'upload', 'POST', { size: 9, slug: open.slug })).j; await send(t)
  ok('replace the file, keep the link', (await patch({ path: t.path })).j.link.slug === open.slug && (await v.go(u + '/file')).s === 200)
  ok('odd paths refused', (await patch({ path: '../../x.pdf' })).s === 400 && (await v.go(p + '..%2F..%2Fx')).s === 404)
  ok('bad settings refused', (await patch({ set: { max: -1 } })).s === 400 && (await patch({ set: { until: 'soon' } })).s === 400)
  ok('delete removes everything', (await me.go(O + 'links/' + open.slug, 'DELETE')).s === 200 && (await v.go(u)).s === 404)
}
const screens = async () => {
  const br = await chromium.launch({ channel: 'msedge' }), errs = [], watch = (w, k) => { w.on('response', async r => { if (r.status() >= 500) console.log('  5xx', k, r.status(), r.request().method(), r.url().slice(0, 140), (await r.text().catch(() => '')).slice(0, 200)) }); w.on('pageerror', e => errs.push(k + ' ' + e.message)); w.on('console', m => m.type() === 'error' && !/status of 4/.test(m.text()) && errs.push(k + ' ' + m.text())); w.setDefaultTimeout(live ? 20000 : 9000); return w }
  const shot = (w, k) => w.screenshot({ path: path.join(dir, k + '.png') })
  try {
    const own = watch(await (await br.newContext({ viewport: { width: 1280, height: 800 } })).newPage(), 'owner')
    await own.goto(base + '/desk'); await own.fill('input[type=password]', PW); await own.click('text=Sign in'); await own.waitForSelector('.newlink')
    await own.setInputFiles('input[type=file]', form); await own.click('.flag:has-text("viewer’s name")'); await own.click('.flag:has-text("Sign and send")'); await own.click('.flag:has-text("Fill in and send")'); await own.click('.flag:has-text("Save and print")'); await shot(own, 's1-new')
    await own.click('text=Create link'); const url = await own.inputValue('[aria-label=Link]'); made.push(url.split('/').pop()); await shot(own, 's2-made')
    ok('desk makes a link', /\/p\/[a-z0-9]{14}$/.test(url), url)
    for (const [k, size, touch] of [['desk', { width: 1280, height: 800 }, false], ['phone', { width: 390, height: 780 }, true]]) {
      const c = await br.newContext({ viewport: size, hasTouch: touch, isMobile: touch, deviceScaleFactor: 2, acceptDownloads: true }), w = watch(await c.newPage(), k)
      await w.goto(url); await w.fill('.gatebox input', k === 'desk' ? 'Meera Nair' : 'आशा'); await shot(w, `s3-gate-${k}`); await w.click('text=Open PDF')
      await w.waitForSelector('.textLayer span'); await w.waitForSelector('.annotationLayer input[type=text]')
      const over = await w.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok(k + ': nothing wider than the screen', over <= 0, over)
      await w.fill('.annotationLayer input[type=text]', 'Meera Nair'); await w.locator('.annotationLayer input[type=checkbox]').click()
      await w.evaluate(() => { const s = [...document.querySelectorAll('.textLayer span')].find(e => /Site visit/.test(e.textContent)), r = document.createRange(); r.selectNodeContents(s); getSelection().removeAllRanges(); getSelection().addRange(r) })
      await w.click('.bubble >> text=Comment'); await w.fill('.write textarea', 'Is this for both days?'); await shot(w, `s4-comment-${k}`); await w.click('.write .go'); await w.waitForSelector('.hl.on'); ok(k + ': comment on selected words', (await w.locator('.where q').first().textContent()) === 'Site visit consent')
      if (touch) await w.click('[aria-label="Close comments"]')
      const sign = async page => {
        await w.locator('.topbar .bar', { has: w.locator('.lucide-signature') }).click()
        const b = await w.locator('.pad canvas').boundingBox(); await w.mouse.move(b.x + 40, b.y + 120); await w.mouse.down(); for (let i = 0; i < 24; i++) await w.mouse.move(b.x + 40 + i * 9, b.y + 100 + Math.sin(i) * 38); await w.mouse.up()
        await w.click('text=Place on page'); await w.waitForSelector('.hint')
        const r = await w.locator(`.page[data-page-number="${page}"]`).boundingBox(); await w.mouse.click(r.x + r.width * 0.5, r.y + Math.min(r.height * 0.45, 330)); await w.waitForSelector('.mark')
      }
      await sign(1); const at = await w.locator('.mark').boundingBox(); await w.mouse.move(at.x + 20, at.y + 10); await w.mouse.down(); await w.mouse.move(at.x + 50, at.y + 60, { steps: 4 }); await w.mouse.up()
      const to = await w.locator('.mark').boundingBox(); ok(k + ': signature drags', Math.abs(to.x - at.x - 30) < 3 && Math.abs(to.y - at.y - 50) < 3, JSON.stringify([at, to]))
      await shot(w, `s5-sign-${k}`)
      await w.fill('.matbar input', '2'); await w.press('.matbar input', 'Enter'); await w.waitForTimeout(600); await w.waitForSelector('.page[data-page-number="2"] canvas'); await sign(2); await shot(w, `s6-turned-${k}`)
      await w.click('.sendbar .go'); await w.waitForSelector('.sendbar >> text=Sent.'); ok(k + ': sent back', true)
      await w.locator('.matbar [aria-label=Search]').click(); await w.fill('.findbar input', 'turned'); await w.press('.findbar input', 'Enter'); await w.waitForSelector('.findbar >> text=/1 of 1/'); ok(k + ': search', true); await shot(w, `s7-find-${k}`)
      const [d] = await Promise.all([w.waitForEvent('download'), w.click('[aria-label="Save a copy"]')]); await d.saveAs(path.join(dir, `saved-${k}.pdf`)); ok(k + ': save a copy with the name on it', fs.statSync(path.join(dir, `saved-${k}.pdf`)).size > pdf.length)
      await c.close()
    }
    await own.reload(); await own.click('.linkrow >> nth=0'); await own.click('.seg >> text=Returned'); await shot(own, 's8-returned')
    const slug = url.split('/').pop(), l = (await me.go(O + 'links')).j.links.find(x => x.slug === slug)
    ok('owner sees answers, names and views', l.back.length === 2 && l.views === 2 && JSON.stringify(l.back[0].answers) === '[["Full name","Meera Nair"],["Agree","Yes"]]' && l.people.length === 2, JSON.stringify(l.back.map(b => b.answers)))
    for (const [i, b] of l.back.entries()) { const f = path.join(dir, `back-${i}.pdf`); fs.writeFileSync(f, (await me.go(`${O}links/${slug}/back/${b.id}`)).b); const r = py('check', f); ok('returned PDF is filled in and signed upright', /'Full name': 'Meera Nair'/.test(r) && !/'Agree': ('Off'|False|'')/.test(r) && (r.match(/upright/g) ?? []).length === 2 && !/TURNED/.test(r), r) }
    const small = watch(await (await br.newContext({ viewport: { width: 360, height: 700 }, isMobile: true, colorScheme: 'dark', deviceScaleFactor: 2 })).newPage(), 'small')
    await small.goto(base + '/desk'); await small.fill('input[type=password]', PW); await small.click('text=Sign in'); await small.click('.linkrow >> nth=0'); await shot(small, 's9-desk-phone'); ok('desk fits a small phone', await small.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  } catch (e) { ok('screens', false, e.message.slice(0, 400)); for (const [i, c] of br.contexts().entries()) for (const w of c.pages()) await shot(w, 'fail-' + i).catch(() => {}) }
  ok('no page errors', !errs.length, errs.join(' | ').slice(0, 600))
  await br.close()
}
const s = await me.go(O + 'login', 'POST', { password: PW, app: true })
me.pass = s.j.pass; ok('app sign-in', !!me.pass, JSON.stringify(s.j))
await Promise.all([api().catch(e => ok('api run', false, e.stack + e.cause)), screens()])
for (const m of made) await me.go(O + 'links/' + m, 'DELETE')
ok('nothing left behind', !(await me.go(O + 'links')).j.links.some(l => made.includes(l.slug)))
console.log(`${n - bad} ok, ${bad} failed${dropped ? `, ${dropped} dropped connections retried` : ''}`); process.exit(bad ? 1 : 0)
