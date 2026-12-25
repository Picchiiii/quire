// Drives the Android app on an emulator or phone through its real native bridge. Needs the debug APK installed.
import { _android } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
const [serial, fix, out] = process.argv.slice(2)
// This clears Downloads/Quire on the device, so it must never run on somebody's real phone
if (!/^emulator-/.test(serial)) throw new Error('Run this on an emulator only.')
const adb = (...a) => execFileSync('adb', ['-s', serial, ...a], { encoding: 'utf8', timeout: 25000, env: { ...process.env, MSYS_NO_PATHCONV: '1' } })
const sh = c => adb('shell', c).trim()
const F = n => path.join(fix, n), nap = ms => new Promise(r => setTimeout(r, ms))
sh('mkdir -p /sdcard/Download && rm -rf /sdcard/Download/Quire'); adb('push', F('doc.pdf'), '/sdcard/Download/doc.pdf')
sh('content call --uri content://media --method scan_volume --arg external_primary'); await nap(800)
sh('am force-stop app.quire; am start -W -n app.quire/.MainActivity')
const dev = (await _android.devices()).find(d => d.serial() === serial)
const w = await (await dev.webView({ pkg: 'app.quire' }, { timeout: 15000 })).page()
w.setDefaultTimeout(7000)
const errors = []; w.on('console', m => m.type() === 'error' && errors.push(m.text())); w.on('pageerror', e => errors.push(e.message))
let fails = 0
const shot = n => { sh(`screencap -p /sdcard/s.png`); adb('pull', '/sdcard/s.png', path.join(out, n + '.png')) }
const step = async (n, fn) => { const s = Date.now(); try { console.log('ok  ', n, await fn() ?? '', Date.now() - s + 'ms') } catch (e) { fails++; console.log('FAIL', n, e.message.split('\n')[0], errors.splice(0).join(' ## ').slice(0, 400)); shot('fail-' + n.replace(/\W/g, '_')) } }
const tool = async n => { while (await w.locator('.head .icon').count()) await w.click('.head .icon'); await w.locator('.tools li button', { has: w.locator(`b:text-is("${n}")`) }).click() }
const clear = async () => { while (await w.locator('.head .icon').count()) await w.click('.head .icon'); while (await w.locator('.fileacts [aria-label^="Remove "]').count()) await w.locator('.fileacts [aria-label^="Remove "]').first().click() }
const go = async () => { await w.click('footer .go'); await w.waitForFunction(() => document.querySelector('.done') || document.querySelector('.error'), null, { timeout: 25000 }); const e = await w.locator('.error').allTextContents(); if (e.length) throw new Error(e[0]) }
const save = async () => { await w.click('footer .go'); await w.waitForSelector('.saved-to'); return w.locator('.saved-to b').textContent() }
const add = async n => { await w.setInputFiles('input[type=file][multiple]', F(n)); await w.waitForFunction(() => !document.querySelector('.busy')) }
await step('starts', async () => { await w.waitForSelector('.tools', { timeout: 30000 }); shot('a1-home'); return sh('dumpsys package app.quire | grep versionName') })
await step('open with', async () => { const id = sh("content query --uri content://media/external/downloads --projection _id --where \"_display_name='doc.pdf'\"").match(/_id=(\d+)/)[1]; sh(`am start -a android.intent.action.VIEW -t application/pdf -d content://media/external/downloads/${id} --grant-read-uri-permission app.quire/.MainActivity`); await w.waitForSelector('text=6 pages'); shot('a2-opened') })
if (!(await w.locator('text=6 pages').count())) await add('doc.pdf')
await step('compress and save', async () => { await tool('Compress'); await w.click('text=Balanced'); await go(); return [await save(), sh('ls -l /sdcard/Download/Quire')].join(' :: ') })
await step('edit screen', async () => { await tool('Edit PDF'); await nap(900); shot('a3-edit') })
await step('organise screen', async () => { await tool('Organise'); await nap(900); shot('a4-organise') })
sh('am crash com.android.systemui || true'); await nap(2500) // clears a stuck emulator dialog that would swallow the key
await step('back button', async () => { sh('input keyevent 4'); await w.waitForSelector('.search') })
await clear(); await add('w.docx'); await step('Word to PDF', async () => { await tool('Word to PDF'); await go(); const r = await save(); adb('pull', '/sdcard/Download/Quire/w.pdf', path.join(out, 'android-w.pdf')); return r })
await clear(); await add('p.pptx'); await step('PowerPoint to PDF', async () => { await tool('PowerPoint to PDF'); await go(); await save(); adb('pull', '/sdcard/Download/Quire/p.pdf', path.join(out, 'android-p.pdf')) })
await clear(); await step('web page to PDF', async () => { await tool('Web page to PDF'); await w.locator('.opt input').first().fill('example.com'); await go(); const r = await save(); adb('pull', '/sdcard/Download/Quire/example.com.pdf', path.join(out, 'android-web.pdf')); return r })
await clear(); await add('x.xlsx'); await step('Excel to PDF', async () => { await tool('Excel to PDF'); await go(); return save() })
await clear(); await add('scan.pdf'); await step('OCR', async () => { await tool('Make searchable'); await go(); return w.locator('.body .tip').first().textContent() })
await step('share sheet', async () => { await w.click('.stack button:text-is("Share")'); await nap(1800); const a = sh('dumpsys activity activities | grep -m1 -i ResumedActivity'); shot('a5-share'); sh('input keyevent 4'); if (!/chooser|resolver|intentresolver/i.test(a)) throw new Error(a); return 'opened' })
// 1.1
await clear(); await add('doc.pdf')
await step('certificate', async () => { await tool('Sign with a certificate'); await w.click('text=Make my own'); await w.fill('#cert-name', 'Asha'); await w.fill('#cert-pw', 'secret 1'); await w.click('text=Make and save certificate'); await w.waitForSelector('.certified'); await go(); const r = await save(); adb('pull', '/sdcard/Download/Quire/doc certified.pdf', path.join(out, 'android-certified.pdf')); return r })
await step('PDF/A', async () => { await tool('PDF/A for archiving'); await go(); return save() })
await step('share a link', async () => {
  if (!process.env.QUIRE_PW) return 'skipped: set QUIRE_PW to the owner password'
  await tool('Share a link'); if (await w.locator('#share-pw').count()) { await w.fill('#share-pw', 'wrong'); await w.click('.stack .go'); await w.waitForSelector('.error >> text=Wrong password'); await w.fill('#share-pw', process.env.QUIRE_PW); await w.click('.stack .go') }
  await w.waitForSelector('#share-title', { timeout: 20000 }); await w.fill('#share-title', 'App test'); await w.locator('.panel .go:has-text("Create link")').click(); await w.waitForSelector('.madeurl', { timeout: 40000 }); shot('a10-share')
  const url = await w.locator('.madeurl').textContent(), r = await (await fetch(url.replace('/p/', '/api/p/') + '/enter', { method: 'POST', body: '{}' })).json(); if (r.state !== 'open' || r.title !== 'App test') throw new Error(JSON.stringify(r))
  await w.locator('[aria-label="Delete App test"]').first().click(); await w.click('.ledger .danger'); await w.waitForFunction(() => !document.querySelector('.ledger .danger'), null, { timeout: 20000 }); const gone = await fetch(url.replace('/p/', '/api/p/')); if (gone.status !== 404) throw new Error('still there'); return url
})
await step('workflow', async () => { await clear(); await add('doc.pdf'); await add('table.pdf'); await w.locator('.tools li button', { hasText: 'Merge, shrink and number' }).click(); await w.waitForSelector('.link'); await nap(500); shot('a6-flow'); await go(); return save() })
await step('reader', async () => { await clear(); await add('doc.pdf'); await tool('Read'); await w.waitForSelector('.textlayer span'); await nap(600); await w.evaluate(() => { const s = document.querySelectorAll('.textlayer span')[1], r = document.createRange(); r.selectNodeContents(s); getSelection().removeAllRanges(); getSelection().addRange(r) }); await w.waitForSelector('.bubble'); await nap(300); shot('a7-read'); await w.click('[title="Highlight in yellow"]'); await w.waitForSelector('.notes li') })
await step('read aloud', async () => { await w.click('[title="Read aloud"]'); await w.waitForSelector('.saying, .error', { timeout: 16000 }); const e = await w.locator('.error').allTextContents(); const a = await w.locator('.saying').first().getAttribute('style').catch(() => ''); await nap(4000); const b = await w.locator('.saying').first().getAttribute('style').catch(() => ''); await w.click('[title="Pause"]').catch(() => {}); return e[0] ?? (a !== b ? 'moved to the next sentence' : 'same sentence after 4 s') })
await step('Wi-Fi link', async () => {
  // Stands in for the laptop, using the same server code the Windows app runs. The emulator reaches this computer through its own network.
  const { createRequire } = await import('node:module'), link = createRequire(import.meta.url)('../electron/link.cjs'), { xchacha20poly1305 } = await import('@noble/ciphers/chacha.js'), { randomBytes } = await import('node:crypto'), fs = await import('node:fs')
  const key = randomBytes(32), aad = k => Buffer.from('quire1 ' + k), box = (k, h, b = Buffer.alloc(0)) => { const j = Buffer.from(JSON.stringify(h)), n = randomBytes(24), l = Buffer.alloc(4); l.writeUInt32BE(j.length); return Buffer.concat([n, xchacha20poly1305(key, n, aad(k)).encrypt(Buffer.concat([l, j, b]))]) }
  const got = [], net = link.addresses()[0]; if (!net) return 'skipped: this computer is on no private network'
  const u = await link.start(net.address, path.resolve('dist'), b => got.push(b), () => {}), body = fs.readFileSync(F('form.pdf'))
  link.offer(box('list', [{ id: 'x1', name: 'form.pdf', size: body.length }]), [{ id: 'x1', bytes: box('down', { name: 'form.pdf' }, body) }])
  try {
    sh(`am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d '${u.origin.replace('http', 'quire')}${u.path}' --es key ${key.toString('base64url')} app.quire/.MainActivity`)
    await w.waitForSelector('.ledger li:has-text("form.pdf")', { timeout: 12000 }); await nap(300); shot('a8-link'); await w.click('.panel .go'); await w.waitForSelector("text=/It's on your laptop|They're on/", { timeout: 15000 })
    const p = Buffer.from(xchacha20poly1305(key, got[0].subarray(0, 24), aad('up')).decrypt(got[0].subarray(24))), n = p.readUInt32BE(0); if (!p.subarray(4 + n).equals(fs.readFileSync(F('doc.pdf')))) throw new Error('file differs')
    await w.click('.ledger li button'); await w.waitForSelector('text=/form.pdf is open now/', { timeout: 15000 }); return JSON.parse(p.subarray(4, 4 + n)).name + ' arrived intact' } finally { link.stop() } })
await clear(); await nap(400); await step('recent', async () => { const n = await w.locator('.recent li').count(); shot('a9-recent'); if (!n) throw new Error('none'); await w.locator('.recent li button').first().click(); await w.waitForSelector('.sheet-file'); return n })
console.log('console errors:', errors.length ? errors : 'none', '| crashes:', sh('logcat -d -b crash | grep -c app.quire || true')); process.exit(fails ? 1 : 0)
