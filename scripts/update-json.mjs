// Publishes a release to the apps' update check. Run after `npm run windows` and `npm run android`:
//   node scripts/update-json.mjs "What's new, one line per point" [--windows-url https://.../Quire-Setup-x.y.z.exe]
// The APK is copied to web/public/update/Quire.apk and served by the website. The Windows installer is over
// GitHub's 100 MB file limit, so it can't be served from this repo: windows.json is only written when you give
// the public address where you uploaded it.
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
const SITE = 'https://quire-pdf.vercel.app'
const args = process.argv.slice(2), at = args.indexOf('--windows-url')
const winUrl = at >= 0 ? args.splice(at, 2)[1] : ''
const notes = (args[0] ?? '').replace(/\\n/g, '\n').trim()
if (/[\u2013\u2014]/.test(notes)) throw new Error('Use a plain hyphen in the notes.')
const versionName = JSON.parse(readFileSync('package.json', 'utf8')).version
const gradle = readFileSync('android/app/build.gradle', 'utf8')
if (!gradle.includes(`versionName '${versionName}'`)) throw new Error(`android/app/build.gradle still has another versionName than ${versionName}.`)
const versionCode = +gradle.match(/versionCode (\d+)/)[1]
const info = f => { const b = readFileSync(f); return { size: b.length, sha256: createHash('sha256').update(b).digest('hex') } }

mkdirSync('web/public/update', { recursive: true })
const apk = 'android/app/build/outputs/apk/release/app-release.apk'
copyFileSync(apk, 'web/public/update/Quire.apk')
const a = { versionName, versionCode, ...info(apk), url: `${SITE}/update/Quire.apk`, notes }
writeFileSync('web/public/update/android.json', JSON.stringify(a, null, 2) + '\n')
console.log('android.json', a.versionName, a.size, a.sha256)

if (winUrl) {
  if (!/^https:\/\/.+\.exe$/i.test(winUrl)) throw new Error('The Windows address must be https and end in .exe')
  const w = { versionName, versionCode, ...info(`release/Quire-Setup-${versionName}.exe`), url: winUrl, notes }
  writeFileSync('web/public/update/windows.json', JSON.stringify(w, null, 2) + '\n')
  console.log('windows.json', w.versionName, w.size, w.sha256)
} else console.log('windows.json not written: give --windows-url once the installer is somewhere public')
