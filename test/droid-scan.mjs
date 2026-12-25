// The scanner on an Android emulator: refusing the camera, allowing it, the live view, and scanning a photo. Usage: node test/droid-scan.mjs <serial> <photo of paper> <out>
import { _android } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
const [serial, photo, out] = process.argv.slice(2)
if (!/^emulator-/.test(serial)) throw new Error('Run this on an emulator only.')
const adb = (...a) => execFileSync('adb', ['-s', serial, ...a], { encoding: 'utf8', timeout: 25000, env: { ...process.env, MSYS_NO_PATHCONV: '1' } }), sh = c => adb('shell', c).trim(), nap = ms => new Promise(r => setTimeout(r, ms))
const shot = n => { sh('screencap -p /sdcard/s.png'); adb('pull', '/sdcard/s.png', path.join(out, n + '.png')) }
// Taps a button of Android's own permission dialog
const press = async re => { for (let i = 0; i < 25; i++) { sh('uiautomator dump /sdcard/u.xml >/dev/null 2>&1 || true'); const m = sh('cat /sdcard/u.xml').match(new RegExp(`resource-id="[^"]*${re}"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`)); if (m) { sh(`input tap ${(+m[1] + +m[3]) / 2} ${(+m[2] + +m[4]) / 2}`); return } await nap(600) } throw new Error('no dialog button ' + re) }
sh('pm revoke app.quire android.permission.CAMERA || true; pm clear-permission-flags app.quire android.permission.CAMERA user-set user-fixed || true; logcat -c; am force-stop app.quire; am start -W -n app.quire/.MainActivity')
const dev = (await _android.devices()).find(d => d.serial() === serial), w = await (await dev.webView({ pkg: 'app.quire' }, { timeout: 30000 })).page()
w.setDefaultTimeout(15000); const errors = []; w.on('console', m => m.type() === 'error' && errors.push(m.text())); w.on('pageerror', e => errors.push(e.message))
let fails = 0
const step = async (n, fn) => { const s = Date.now(); try { console.log('ok  ', n, await fn() ?? '', Date.now() - s + 'ms') } catch (e) { fails++; console.log('FAIL', n, e.message.split('\n')[0]); shot('fail-' + n.replace(/\W/g, '_')) } }
await step('scan button on the start screen', async () => { await w.waitForSelector('.tools'); shot('d1-home'); await w.click('.scan-now'); await w.waitForSelector('.cam') })
await step('refusing the camera explains what to do', async () => { await press('permission_deny_button'); await w.waitForSelector('text=Quire can\'t use the camera'); shot('d2-refused') })
await step('allowing it shows the live view', async () => { await nap(1500); await w.click('.cam-fault .go'); await nap(1500); await press('permission_allow_foreground_only_button'); await w.waitForFunction(() => document.querySelector('video')?.videoWidth > 0, null, { timeout: 25000 }); await nap(2500); shot('d3-camera'); return w.evaluate(() => { const v = document.querySelector('video'); return `${v.videoWidth} x ${v.videoHeight}` }) })
await step('shutter', async () => { if (await w.locator('.cam-auto[aria-pressed=true]').count()) await w.click('.cam-auto'); const n = await w.locator('.cam-done').textContent(); const t = Date.now(); await w.click('.shutter'); await w.waitForFunction(n => document.querySelector('.cam-done').textContent !== n, n, { timeout: 20000 }); return Date.now() - t + ' ms' })
await step('back closes the camera, keeps the page', async () => { sh('input keyevent 4'); await w.waitForFunction(() => !document.querySelector('.cam')); await w.waitForSelector('.reel li'); await nap(500); if (/app.quire/.test(sh('dumpsys media.camera | grep -i "Client Package Name" || true'))) throw new Error('camera still held') })
await step('photo to scan to PDF', async () => { while (await w.locator('.reel li').count()) await w.click('[title="Delete this page"]'); await w.setInputFiles('input[type=file][multiple]', photo); await w.waitForSelector('.scanned'); await w.waitForFunction(() => !document.querySelector('.wait')); await nap(400); shot('d4-scan'); await w.click('footer .go'); await w.waitForSelector('.done, .error'); const e = await w.locator('.error').allTextContents(); if (e.length) throw new Error(e[0]); await w.click('footer .go'); await w.waitForSelector('.saved-to'); shot('d5-saved'); return w.locator('.saved-to b').textContent() })
const crash = sh('logcat -d -b crash | grep -c app.quire || true'); console.log('console errors:', errors.length ? errors : 'none', '; crashes:', crash)
await dev.close(); process.exit(fails || +crash ? 1 : 0)
