// Drives everything added in 1.1 in the real Windows app. Usage: node test/new.mjs <fix> <out> [exe]
import { chromium } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'
import { app, w, step, shot, add, tool, clear, go, save, errors, fails, F, O } from './app.mjs'
const nap = ms => w.waitForTimeout(ms)
const must = (c, m) => { if (!c) throw new Error(m) }
const at = async (fx, fy) => { const s = await w.locator('.page > svg').boundingBox(); return [s.x + s.width * fx, s.y + s.height * fy] }
const dir = path.resolve(O('folder')); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir + '/more', { recursive: true })
for (const f of ['doc.pdf', 'table.pdf', 'locked.pdf', 'broken.pdf']) fs.copyFileSync(F(f), path.join(dir, f)); fs.copyFileSync(F('form.pdf'), dir + '/more/form.pdf')

await shot('n01-empty'); await add('doc.pdf')
await step('pin a tool', async () => { await w.hover('.tools li:has(b:text-is("Compress"))'); await w.click('[aria-label="Pin Compress to the top"]'); must((await w.locator('.tools h2').first().textContent()) === 'Pinned', 'no pinned group'); await shot('n02-home') })
await step('notes while reading', async () => {
  await tool('Read'); await w.waitForSelector('.textlayer span'); await nap(500)
  const l = w.locator('.textlayer span', { hasText: 'quick brown fox' }), b = await l.first().boundingBox()
  await w.mouse.move(b.x + 2, b.y + b.height / 2); await w.mouse.down(); await w.mouse.move(b.x + b.width * .6, b.y + b.height * 1.6, { steps: 6 }); await w.mouse.up(); await w.waitForSelector('.bubble'); await nap(200); await shot('n03-bubble')
  await w.click('[title="Highlight and comment"]'); await w.waitForSelector('.notes li'); await nap(150); await w.keyboard.type('Remember this'); const m = await l.nth(1).boundingBox()
  await w.click('[title="Pin a note"]'); await w.mouse.click(m.x + 260, m.y + 160); await nap(150); await w.keyboard.type('Pinned here'); await nap(150); await shot('n04-notes')
  const t = await w.locator('.quote').first().textContent(); must(/quick brown fox/.test(t), t)
  await w.click('text=Notes as text'); await w.waitForSelector('.done'); await save(); const s = fs.readFileSync(O('doc notes.md'), 'utf8'); must(/quick brown/.test(s) && /Remember this/.test(s) && /Pinned here/.test(s), s)
  await w.click('.head .icon'); await w.click('text=Notes as a Word file'); await w.waitForSelector('.done'); await save(); await w.click('.head .icon'); await w.click('text=Save PDF with notes'); await w.waitForSelector('.done'); await save(); return s.length + ' chars' })
await step('draft notes survive', async () => { await w.click('.head .icon'); await w.click('.head .icon'); await tool('Read'); await w.waitForSelector('.notes li'); must(await w.locator('.notes li').count() === 3, 'notes: ' + await w.locator('.notes li').count()) })
await step('read aloud', async () => { await w.click('[title="Read aloud"]'); await w.waitForSelector('.saying, .error', { timeout: 9000 }); const e = await w.locator('.error').allTextContents(); await nap(600); await shot('n05-listen'); if (e.length) throw new Error(e[0]); const n = await w.locator('#voice option').count(); await w.click('[title="Skip a sentence"]'); await nap(400); await w.click('[title="Pause"]'); return n + ' voices' })
await step('bookmarks', async () => { await tool('Bookmarks'); await w.waitForSelector('.toc li'); await w.click('text=Rebuild from headings'); await w.waitForSelector('text=/Found \\d/'); await w.locator('.toc-main > input').nth(1).fill('My chapter'); await w.locator('.toc li').nth(1).hover(); await w.locator('.toc li').nth(1).locator('[title="Move in a level"]').click(); await nap(300); await shot('n06-toc'); await go(); return save() })
await step('create a form', async () => {
  await tool('Create a form'); await nap(500); let p = await at(.15, .36); await w.mouse.move(...p); await w.mouse.down(); await w.mouse.move(...(await at(.6, .39)), { steps: 5 }); await w.mouse.up(); await w.fill('#opt-fname', 'Full name')
  await w.click('.palette button:has-text("Tick box")'); await w.mouse.click(...(await at(.18, .43))); await w.click('.palette button:has-text("Dropdown")'); await w.mouse.click(...(await at(.15, .48))); await w.fill('#fopts', 'Red\nBlue'); await nap(200); await shot('n07-maker'); await go(); const n = await save(); await w.click('text=Use another tool'); await tool('Fill in a form'); await w.waitForSelector('.field'); must(await w.locator('.field').count() === 3, 'fields'); return n })
await clear(); await add('doc.pdf')
await step('share a link', async () => {
  if (!process.env.QUIRE_PW) return 'skipped: set QUIRE_PW to the owner password'
  await tool('Share a link'); if (await w.locator('#share-pw').count()) { await w.fill('#share-pw', 'wrong'); await w.click('.stack .go'); await w.waitForSelector('.error >> text=Wrong password'); await w.fill('#share-pw', process.env.QUIRE_PW); await w.click('.stack .go') }
  await w.waitForSelector('#share-title', { timeout: 20000 }); await w.fill('#share-title', 'App test'); await w.locator('.panel .go:has-text("Create link")').click(); await w.waitForSelector('.madeurl', { timeout: 40000 }); await shot('n19-share')
  const url = await w.locator('.madeurl').textContent(), r = await (await fetch(url.replace('/p/', '/api/p/') + '/enter', { method: 'POST', body: '{}' })).json(); if (r.state !== 'open' || r.title !== 'App test') throw new Error(JSON.stringify(r))
  await w.locator('[aria-label="Delete App test"]').first().click(); await w.click('.ledger .danger'); await w.waitForFunction(() => !document.querySelector('.ledger .danger'), null, { timeout: 20000 }); const gone = await fetch(url.replace('/p/', '/api/p/')); if (gone.status !== 404) throw new Error('still there'); return url
})
await step('certificate', async () => {
  await tool('Sign with a certificate'); await w.click('text=Make my own'); await w.fill('#cert-name', 'Asha Rao'); await w.fill('#cert-pw', 'secret 1'); await w.click('text=Make and save certificate'); await w.waitForSelector('.certified'); await nap(400); await shot('n08-certify'); await go(); await nap(300); const n = await save()
  must(!JSON.stringify(await w.evaluate(() => ({ ...localStorage }))).includes('secret'), 'password stored'); return n })
await step('PDF/A', async () => { await tool('PDF/A for archiving'); await go(); return save() })
await step('portfolio images', async () => { await tool('Portfolio images'); await go(); await nap(300); await shot('n09-portfolio'); await save(); const s = [1, 2, 3, 4, 5, 6].map(i => fs.statSync(O(`page_${i}.jpg`)).size); must(s.every(x => x <= 4 * 1048576), s); return s.map(x => (x / 1048576).toFixed(1)).join() + ' MB' })
await clear(); await add('doc.pdf', 'table.pdf', 'photo.jpg')
await step('workflow', async () => { await w.locator('.tools li button', { hasText: 'Merge, shrink and number' }).click(); await w.waitForSelector('.link'); await nap(300); await shot('n10-flow'); await go(); await nap(300); await shot('n11-flow-done'); return save() })
await step('new workflow', async () => { await tool('Workflows'); await w.click('.chips button:has-text("New")'); await nap(150); await w.locator('.picklist button', { hasText: 'Greyscale' }).click(); await nap(100); await w.click('.link-add'); await w.locator('.picklist button', { hasText: 'PDF to images' }).click(); await nap(200); await shot('n12-flow-edit'); must(!(await w.locator('.link-add').count()), 'can add after the end'); await w.click('text=Done with this step'); await w.fill('#flow-name', 'Grey pictures'); await w.click('.head .icon'); await w.waitForSelector('b:text-is("Grey pictures")') })
await step('whole folder', async () => {
  await app.evaluate(({ dialog }, d) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [d] }) }, dir)
  await tool('Whole folder'); await w.click('.empty'); await w.waitForSelector('.ledger li'); await w.click('text=Include folders inside it'); await w.waitForSelector('b:has-text("form.pdf")'); await w.click('footer .go'); await w.waitForSelector('.saved-to', { timeout: 30000 }); await nap(200); await shot('n13-batch')
  const say = await w.locator('.saved-to p').textContent(); must(/4 of 5/.test(say), say); must(fs.existsSync(dir + '/Quire compress/doc small.pdf') && fs.existsSync(dir + '/Quire compress/more/form small.pdf'), fs.readdirSync(dir, { recursive: true }).join()); must(fs.readFileSync(dir + '/doc.pdf').equals(fs.readFileSync(F('doc.pdf'))), 'original changed'); return say })
await app.evaluate(({ dialog }, d) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [d] }) }, path.resolve(O('.')))
await step('phone link', async () => {
  await tool('Phone and laptop'); await w.waitForSelector('svg.qr', { timeout: 8000 }); await nap(300); await shot('n14-link'); const url = await w.locator('svg.qr').getAttribute('data-url')
  const br = await chromium.launch({ channel: 'msedge' }), pg = await (await br.newContext({ viewport: { width: 400, height: 800 }, acceptDownloads: true })).newPage()
  try {
    const seen = [], logs = []; pg.on('console', m => logs.push(m.text())); pg.on('pageerror', e => logs.push(e.message)); pg.on('request', r => seen.push(r.url())); await pg.goto(url); await pg.waitForSelector('#ready:not([hidden])', { timeout: 8000 }); await pg.setInputFiles('#files', F('form.pdf')); await pg.waitForSelector('text=On your laptop', { timeout: 8000 })
    const get = pg.locator('#offers li', { hasText: 'doc.pdf' }), [d] = await Promise.all([pg.waitForEvent('download', { timeout: 8000 }).catch(async () => { throw new Error('no download: ' + await get.textContent() + ' ## ' + logs.join()) }), get.locator('button').click()]); must(fs.readFileSync(await d.path()).equals(fs.readFileSync(F('doc.pdf'))), 'download differs'); await pg.screenshot({ path: O('n15-phone.png') })
    must(!seen.some(u => u.includes('#') && false) && !seen.some(u => u.includes(url.split('#')[1])), 'key left the page'); const o = new URL(url), raw = await (await fetch(o.origin + o.pathname + 'list')).arrayBuffer(); must(!Buffer.from(raw).includes('doc.pdf'), 'names in the clear'); must((await fetch(o.origin + '/')).status === 404 && (await fetch(o.origin + o.pathname + 'assets/..%2f..%2findex.html')).status === 404, 'open door')
    await w.waitForSelector('text=/form.pdf.*arrived/'); await shot('n16-link-got'); await w.click('.head .icon'); await nap(300); must(await fetch(url).then(() => false, () => true), 'still listening after leaving') } finally { await br.close() } })
await clear(); await nap(300)
await step('recent files', async () => { await w.waitForSelector('.recent li'); await nap(300); await shot('n17-recent'); const n = await w.locator('.recent li').count(); await w.locator('.recent li button', { hasText: 'table.pdf' }).click(); await w.waitForSelector('.sheet-file:has-text("table.pdf")'); return n + ' files' })
await w.locator('.topbar .icon').last().click(); await clear(); await nap(200); await shot('n18-dark')
console.log('console errors:', errors.length ? errors : 'none'); await app.close(); process.exit(fails() ? 1 : 0)
