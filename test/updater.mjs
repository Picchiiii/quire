// The update flow in the real Windows app, with a pretend website and installer. Usage: node test/updater.mjs <fix> <out> [exe]
// Nothing is installed: in test mode the app keeps the checked download instead of running it.
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const must = (c, m) => { if (!c) throw new Error(m) }
const file = Buffer.from('MZ pretend installer '.repeat(40000)), sha = createHash('sha256').update(file).digest('hex')
let feed = null
// Stands in for the website: the app reads its update file from here (QUIRE_UPDATE_FEED) and the installer too
const srv = createServer((q, s) => {
  if (q.url === '/update/windows.json') { if (feed === 'offline') s.destroy(); else { s.writeHead(200, { 'content-type': 'application/json' }); s.end(JSON.stringify(feed)) } }
  else if (q.url === '/Quire-Setup-9.9.0.exe') { s.writeHead(200); s.end(file) } else { s.writeHead(404); s.end() }
}).listen(0, '127.0.0.1')
await new Promise(r => srv.once('listening', r))
const base = `http://127.0.0.1:${srv.address().port}`, dest = path.join(os.tmpdir(), 'quire-update', 'Quire-Setup.exe')
process.env.QUIRE_UPDATE_FEED = base
const { app, w, step, shot, errors, fails } = await import('./app.mjs')
// The installer address is https as the app demands; the main process is pointed at the local server instead
await app.evaluate(({ net }, base) => { const f = net.fetch.bind(net); net.fetch = (u, o) => f(String(u).replace('https://quire-test.invalid', base), o) }, base)
const release = o => ({ versionName: '9.9.0', versionCode: 99, size: file.length, url: 'https://quire-test.invalid/Quire-Setup-9.9.0.exe', sha256: sha, notes: 'Pretend release\nwith two lines', ...o })
const reopen = async () => { await w.reload(); await w.waitForSelector('.tools'); await w.waitForTimeout(1500) }
const settings = async () => { await w.locator('[aria-label=Settings]:visible').first().click(); await w.waitForSelector('dialog.settings[open]') }
const note = () => w.locator('dialog.update[open]')

await step('shows a newer version on open', async () => {
  feed = release(); fs.rmSync(dest, { force: true }); await reopen()
  await note().waitFor(); const t = await note().textContent(); await shot('u1-note')
  must(/Quire 9\.9\.0 is out/.test(t) && /Pretend release/.test(t) && /You have 1\.4\.0/.test(t), t); return t.slice(0, 80) })
await step('downloads and checks the installer', async () => {
  await note().locator('button:text-is("Download")').click(); await w.waitForSelector('text=The installer is starting.', { timeout: 30000 }); await shot('u2-started')
  must(fs.existsSync(dest) && createHash('sha256').update(fs.readFileSync(dest)).digest('hex') === sha, 'download missing or different'); await note().locator('button:text-is("Close")').click() })
await step('a bad checksum is refused', async () => {
  feed = release({ sha256: 'b'.repeat(64) }); fs.rmSync(dest, { force: true })
  await settings(); await w.click('dialog.settings button:text-is("Check for updates")'); await note().waitFor()
  await note().locator('button:text-is("Download")').click(); await w.waitForSelector('dialog.update .error', { timeout: 30000 }); await shot('u3-bad')
  const t = await w.locator('dialog.update .error').textContent(); must(/didn't match/.test(t), t); must(!fs.existsSync(dest), 'bad download was kept')
  await note().locator('button:text-is("Later")').click(); must(!(await w.locator('dialog[open]').count()), 'dialog stayed'); return t })
await step('Later is remembered for that version', async () => {
  feed = release(); await reopen(); must(!(await note().count()), 'offered again after Later')
  await settings(); await w.click('dialog.settings button:text-is("Check for updates")'); await note().waitFor(); await note().locator('button:text-is("Later")').click()
  feed = release({ versionName: '9.9.1' }); await reopen(); await note().waitFor(); const t = await note().locator('h2').textContent(); must(/9\.9\.1/.test(t), t)
  await note().locator('button:text-is("Later")').click(); return t })
await step('current version says so', async () => {
  feed = release({ versionName: '1.4.0' }); await settings(); await w.click('dialog.settings button:text-is("Check for updates")')
  await w.waitForSelector('text=You have the latest version.'); await shot('u4-latest'); await w.keyboard.press('Escape') })
await step('offline stays quiet and the app works', async () => {
  feed = 'offline'; await reopen(); must(!(await note().count()), 'note shown while offline')
  await w.locator('.tools li button').first().click(); await w.waitForSelector('.head'); await w.click('.head .icon')
  await settings(); await w.click('dialog.settings button:text-is("Check for updates")'); await w.waitForSelector('text=Couldn\'t check right now'); await w.keyboard.press('Escape') })
await step('broken file stays quiet', async () => { feed = { versionName: '9.9.0' }; await reopen(); must(!(await note().count()), 'note shown for a broken file') })
await step('automatic updates can be turned off', async () => {
  await settings(); const sw = w.locator('dialog.settings [role=switch]'); must(await sw.isChecked(), 'should start on'); await sw.click(); await w.keyboard.press('Escape')
  feed = release(); await reopen(); must(!(await note().count()), 'checked although turned off')
  await settings(); must(!(await w.locator('dialog.settings [role=switch]').isChecked()), 'setting forgotten'); await shot('u5-off')
  await w.locator('dialog.settings [role=switch]').click(); await w.keyboard.press('Escape'); feed = release({ versionName: '9.9.2' }); await reopen(); await note().waitFor() })
srv.close(); fs.rmSync(path.dirname(dest), { recursive: true, force: true })
console.log('console errors:', errors.length ? errors : 'none'); await app.close(); process.exit(fails() ? 1 : 0)
