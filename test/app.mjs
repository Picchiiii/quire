// Drives the real Windows app: clicks through the tools, checks results and takes screenshots.
import { _electron } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'
const [fix, out, exe] = process.argv.slice(2)
fs.mkdirSync(out, { recursive: true })
const F = n => path.join(fix, n), O = n => path.join(out, n)
const app = await _electron.launch({ ...(exe ? { executablePath: exe } : { args: ['.'] }), ...(process.env.QUIRE_ARGS ? { args: [...(exe ? [] : ['.']), ...process.env.QUIRE_ARGS.split('|')] } : {}), env: { ...process.env, QUIRE_TEST: '1' } })
const w = await app.firstWindow()
w.setDefaultTimeout(5000)
const errors = []
w.on('console', m => m.type() === 'error' && errors.push(m.text())); w.on('pageerror', e => errors.push('PAGE ' + e.message))
await app.evaluate(({ dialog }, dir) => { dialog.showSaveDialog = async (_w, o) => ({ canceled: false, filePath: dir + '/' + o.defaultPath.split(/[\\/]/).pop() }); dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] }) }, path.resolve(out))
await w.waitForSelector('.tools')
let fails = 0
const step = async (n, fn) => { if (process.env.ONLY && !new RegExp(process.env.ONLY).test(n)) return; const s = Date.now(); try { const r = await fn(); console.log('ok  ', n, Date.now() - s + 'ms', r ?? '') } catch (e) { fails++; console.log('FAIL', n, e.message.split('\n').slice(0, 1).join(), errors.splice(0).join(' ## ').slice(0, 900)); await w.screenshot({ path: O('fail-' + n.replace(/\W/g, '_') + '.png') }) } }
const shot = n => w.screenshot({ path: O(n + '.png') })
const add = (...f) => w.setInputFiles('input[type=file][multiple]', f.map(F)).then(() => w.waitForFunction(() => !document.querySelector('.busy')))
const tool = async n => { if (await w.locator('.head .icon').count()) { await w.click('.head .icon'); if (await w.locator('.head .icon').count()) await w.click('.head .icon') } await w.locator('.tools li button', { has: w.locator(`b:text-is("${n}")`) }).click() }
const clear = async () => { await tool('Merge'); await w.click('.head .icon'); while (await w.locator('[aria-label^="Remove "]').count()) await w.locator('[aria-label^="Remove "]').first().click() }
const go = async (t = 60000) => { await w.click('footer .go'); await w.waitForFunction(() => document.querySelector('.done') || document.querySelector('.error'), null, { timeout: t }); const e = await w.locator('.error').allTextContents(); if (e.length) throw new Error(e[0]) }
const save = async () => { await w.click('footer .go'); await w.waitForSelector('.saved-to'); return w.locator('.sheet-file h3').first().textContent() }
const failed = () => fails
export { app, w, step, shot, add, tool, clear, go, save, errors, failed as fails, F, O }

if (process.argv[1].endsWith('app.mjs')) {
  await shot('01-empty')
  await add('doc.pdf', 'table.pdf', 'photo.jpg'); await w.waitForTimeout(500); await shot('02-files')
  await step('merge with a photo', async () => { await tool('Merge'); await w.click('text=Convert to PDF'); await w.waitForFunction(() => !document.querySelector('.note')); await go(); await w.waitForTimeout(400); await shot('03-merged'); return save() })
  await clear(); await add('doc.pdf')
  await step('organise', async () => {
    await tool('Organise'); await w.waitForTimeout(500)
    const c = w.locator('.cell'), a = await c.nth(0).boundingBox(), b = await c.nth(2).boundingBox()
    await w.mouse.move(a.x + 40, a.y + 60); await w.mouse.down(); await w.mouse.move(a.x + 90, a.y + 60, { steps: 4 }); await w.mouse.move(b.x + b.width - 10, b.y + 60, { steps: 6 }); await shot('04-drag'); await w.mouse.up()
    await c.nth(0).click(); await w.click('[title="Turn right"]'); await c.nth(0).click(); await c.nth(4).click(); await w.click('[title="Delete"]'); await w.waitForTimeout(300); await shot('05-organise')
    if ((await c.count()) !== 5) throw new Error('page count ' + await c.count()); await go(); return save() })
  await step('edit', async () => {
    await tool('Edit PDF'); await w.waitForTimeout(400)
    await w.click('.palette button:has-text("Change text")'); await w.waitForSelector('.line'); await w.locator('.line').first().click(); await w.keyboard.type('Rewritten heading')
    const s = await w.locator('.page > svg').boundingBox()
    await w.click('.palette button:has-text("Highlight")'); await w.mouse.move(s.x + s.width * .12, s.y + s.height * .15); await w.mouse.down(); await w.mouse.move(s.x + s.width * .6, s.y + s.height * .17, { steps: 4 }); await w.mouse.up()
    await w.click('.palette button:has-text("Arrow")'); await w.mouse.move(s.x + s.width * .7, s.y + s.height * .4); await w.mouse.down(); await w.mouse.move(s.x + s.width * .5, s.y + s.height * .55, { steps: 4 }); await w.mouse.up(); await w.waitForTimeout(150); await shot('06-edit'); await go(); return save() })
  await step('sign', async () => { await tool('Sign'); await w.waitForSelector('dialog[open]'); const c = await w.locator('.ink').boundingBox(); await w.mouse.move(c.x + 60, c.y + 120); await w.mouse.down(); for (let i = 0; i < 40; i++) await w.mouse.move(c.x + 60 + i * 9, c.y + 110 + Math.sin(i / 2) * 45); await w.mouse.up(); await shot('07-sign'); await w.click('text=Use signature'); await w.waitForTimeout(200); await shot('08-signed'); await go(); const n = await save(); await w.click('.head .icon'); if (!(await w.locator('.page image').count())) throw new Error('signature lost after going back'); if (await w.locator('dialog[open]').count()) throw new Error('pad reopened'); return n })
  await step('redact', async () => { await tool('Redact'); await w.click('text=Email addresses'); await w.waitForFunction(() => /Marked \d/.test(document.querySelector('.panel')?.textContent)); await w.waitForTimeout(300); await shot('09-redact'); await go(); return save() })
  await step('watermark', async () => { await tool('Watermark'); await w.waitForTimeout(400); await shot('10-watermark'); await go(); return save() })
  await step('page numbers', async () => { await tool('Page numbers'); await go(); return save() })
  await step('crop', async () => { await tool('Crop'); await w.click('text=Trim white margins'); await w.waitForTimeout(400); await shot('11-crop'); await go(); return save() })
  await step('compress and continue', async () => { await tool('Compress'); await w.click('text=Balanced'); await w.waitForTimeout(100); await shot('12-compress'); await go(); await w.waitForTimeout(400); await shot('13-smaller'); await w.click('text=Use another tool'); await w.waitForSelector('.search'); return w.locator('.sheet-file p').first().textContent() })
  await step('read and find', async () => { await tool('Read'); await w.waitForTimeout(500); await w.fill('[type=search]', 'chapter 5'); await w.keyboard.press('Enter'); await w.waitForSelector('.hit.now'); await w.waitForTimeout(400); await shot('14-read') })
  await clear(); await add('locked.pdf')
  await step('password', async () => { await w.fill('.page.plain input', 'nope'); await w.click('.page.plain .go'); await w.waitForSelector('text=Wrong password'); await w.fill('.page.plain input', 'open me'); await w.click('.page.plain .go'); await w.waitForSelector('text=6 pages'); await tool('Remove password'); await go(); return save() })
  await clear(); await add('form.pdf')
  await step('form', async () => { await tool('Fill in a form'); await w.waitForSelector('.field'); await w.locator('input.field').fill('Asha Rao'); await w.locator('[role=checkbox].field').click(); await w.locator('select.field').selectOption('Green'); await shot('15-form'); await go(); return save() })
  await clear(); await add('doc.pdf', 'table.pdf')
  await step('compare', async () => { await tool('Compare'); await w.waitForFunction(() => /changed/.test(document.querySelector('.panel')?.textContent)); await w.waitForTimeout(600); await shot('16-compare') })
  await clear(); await add('desk.jpg')
  await step('scan', async () => { await tool('Scan documents'); await w.waitForSelector('.scanned'); await w.click('.matbar >> text=Edges'); await w.waitForSelector('.shot polygon'); await w.waitForTimeout(300); await shot('17-scan'); await go(); await w.waitForTimeout(400); await shot('18-scanned'); return save() })
  await clear(); await add('scan.pdf')
  await step('ocr in app', async () => { await tool('Make searchable'); await go(); return save() })
  await w.click('.head .icon'); await w.click('.head .icon'); await w.locator('.topbar .icon').last().click().catch(() => {}); await shot('19-dark')
  console.log('console errors:', errors.length ? errors : 'none'); await app.close(); process.exit(fails ? 1 : 0)
}
