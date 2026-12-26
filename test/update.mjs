// The update check without the apps: version order, reading the published file, and the checksum on downloads. Usage: node test/update.mjs
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { newer, parseRelease, findUpdate } from '../src/update.ts'
const { download } = createRequire(import.meta.url)('../electron/update.cjs')
let bad = 0
const ok = (what, pass) => { if (!pass) bad++; console.log(pass ? 'ok  ' : 'FAIL', what) }

ok('1.4.0 is newer than 1.3.1', newer('1.4.0', '1.3.1'))
ok('1.10.0 is newer than 1.9.2', newer('1.10.0', '1.9.2'))
ok('2 is newer than 1.9.9', newer('2', '1.9.9'))
ok('1.3.1 is not newer than itself', !newer('1.3.1', '1.3.1'))
ok('1.3.0 is not newer than 1.3.1', !newer('1.3.0', '1.3.1'))
ok('1.4 equals 1.4.0', !newer('1.4', '1.4.0') && !newer('1.4.0', '1.4'))
ok('nonsense is never newer', !newer('v2', '1.0.0') && !newer('1.5.0-beta', '1.0.0') && !newer('', '1.0.0') && !newer('9.9.9', 'x'))

const sha = 'a'.repeat(64), good = { versionName: '1.4.0', versionCode: 6, size: 1000, url: 'https://quire-pdf.vercel.app/update/Quire.apk', sha256: sha.toUpperCase(), notes: 'New things' }
const j = o => JSON.stringify({ ...good, ...o })
const r = parseRelease(j({}), 'android')
ok('reads a good file', r && r.versionName === '1.4.0' && r.versionCode === 6 && r.sha256 === sha && r.notes === 'New things')
ok('notes and versionCode are optional', parseRelease(j({ notes: undefined, versionCode: undefined }), 'android')?.notes === '')
ok('refuses broken JSON', parseRelease('{"versionName": "1.4.0"', 'android') === null && parseRelease('null', 'android') === null && parseRelease('[]', 'android') === null)
ok('refuses plain http', parseRelease(j({ url: 'http://quire-pdf.vercel.app/update/Quire.apk' }), 'android') === null)
ok('refuses the wrong file for the platform', parseRelease(j({}), 'windows') === null && parseRelease(j({ url: 'https://x.example/Quire-Setup-1.4.0.exe' }), 'windows')?.versionName === '1.4.0')
ok('refuses a short checksum', parseRelease(j({ sha256: 'abc' }), 'android') === null)
ok('refuses a bad size', parseRelease(j({ size: 0 }), 'android') === null && parseRelease(j({ size: '12' }), 'android') === null && parseRelease(j({ size: 1.5 }), 'android') === null)
ok('refuses an odd version', parseRelease(j({ versionName: '1.4.0-rc1' }), 'android') === null && parseRelease(j({ versionName: 14 }), 'android') === null)
ok('refuses a non-text note', parseRelease(j({ notes: ['x'] }), 'android') === null)

const file = Buffer.from('pretend installer '.repeat(5000)), fileSha = createHash('sha256').update(file).digest('hex')
let feed = '', drops = 0
const srv = createServer((q, s) => {
  // Sends half the file, then hangs up, as long as drops are left
  if (q.url === '/Flaky.exe') { s.writeHead(200, { 'content-length': file.length }); if (drops > 0) { drops--; s.write(file.subarray(0, file.length >> 1), () => s.destroy()) } else s.end(file); return }
  if (q.url === '/feed.json') { s.writeHead(200, { 'content-type': 'application/json' }); s.end(feed) }
  else if (q.url === '/Setup.exe') { s.writeHead(200); s.end(file) }
  else { s.writeHead(404); s.end() }
}).listen(0, '127.0.0.1')
await new Promise(r => srv.once('listening', r))
const base = `http://127.0.0.1:${srv.address().port}`
feed = j({ url: 'https://x.example/Quire-Setup-1.4.0.exe' })
ok('finds a newer release', (await findUpdate(base + '/feed.json', 'windows', '1.3.1'))?.versionName === '1.4.0')
ok('says nothing when current', (await findUpdate(base + '/feed.json', 'windows', '1.4.0')) === null)
const fails = async f => { try { await f(); return false } catch { return true } }
ok('a missing file is an error, not an update', await fails(() => findUpdate(base + '/nope.json', 'windows', '1.3.1')))
feed = '<html>'; ok('an unreadable file is an error', await fails(() => findUpdate(base + '/feed.json', 'windows', '1.3.1')))
ok('no network is an error', await fails(() => findUpdate('http://127.0.0.1:1/feed.json', 'windows', '1.3.1')))

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quire-update-')), dest = path.join(dir, 'Setup.exe')
const seen = []
await download({ url: base + '/Setup.exe', sha256: fileSha, size: file.length, dest, progress: n => seen.push(n) })
ok('keeps a download whose checksum matches', Buffer.compare(fs.readFileSync(dest), file) === 0 && seen.at(-1) === 1)
fs.rmSync(dest)
ok('refuses a wrong checksum', await fails(() => download({ url: base + '/Setup.exe', sha256: 'b'.repeat(64), size: file.length, dest })))
ok('and leaves nothing behind', !fs.existsSync(dest))
ok('refuses a file larger than published', await fails(() => download({ url: base + '/Setup.exe', sha256: fileSha, size: file.length - 1, dest })) && !fs.existsSync(dest))
ok('refuses a file smaller than published', await fails(() => download({ url: base + '/Setup.exe', sha256: fileSha, size: file.length + 1, dest })) && !fs.existsSync(dest))
ok('refuses a missing file', await fails(() => download({ url: base + '/gone.exe', sha256: fileSha, size: file.length, dest })))
drops = 1; await download({ url: base + '/Flaky.exe', sha256: fileSha, size: file.length, dest })
ok('a dropped download is tried again by itself', drops === 0 && Buffer.compare(fs.readFileSync(dest), file) === 0); fs.rmSync(dest)
drops = 2; ok('but only once', await fails(() => download({ url: base + '/Flaky.exe', sha256: fileSha, size: file.length, dest })) && drops === 0 && !fs.existsSync(dest))
let asked = 0; const counting = (u, o) => { asked++; return fetch(u, o) }
ok('a wrong checksum is not retried', await fails(() => download({ url: base + '/Setup.exe', sha256: 'b'.repeat(64), size: file.length, dest, get: counting })) && asked === 1)
srv.close(); fs.rmSync(dir, { recursive: true, force: true })
console.log(bad ? `${bad} failed` : 'all passed')
process.exit(bad ? 1 : 0)
