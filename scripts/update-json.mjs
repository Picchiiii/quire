// Publishes a release to the apps' update check. Run after the GitHub release v<version> has both files:
//   node scripts/update-json.mjs "What's new, one line per point"
// The files stay on the GitHub release. This downloads them from there, hashes what anyone would get, checks that
// against the local builds when they exist, and writes web/public/update/windows.json and android.json.
// Pushing to main publishes those two files.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
const REPO = 'https://github.com/Picchiiii/quire'
const notes = (process.argv[2] ?? '').replace(/\\n/g, '\n').trim()
if (/[\u2013\u2014]/.test(notes)) throw new Error('Use a plain hyphen in the notes.')
const versionName = JSON.parse(readFileSync('package.json', 'utf8')).version
const gradle = readFileSync('android/app/build.gradle', 'utf8')
if (!gradle.includes(`versionName '${versionName}'`)) throw new Error(`android/app/build.gradle still has another versionName than ${versionName}.`)
const versionCode = +gradle.match(/versionCode (\d+)/)[1]
// Big downloads sometimes drop halfway, so each gets three tries
const get = async url => { for (let i = 1; ; i++) try { const r = await fetch(url); if (!r.ok) throw Object.assign(new Error(`${url} answered ${r.status}. Create the release with both files first.`), { final: true }); return new Uint8Array(await r.arrayBuffer()) } catch (e) { if (e.final || i === 3) throw e; console.log('retrying', url) } }
const hash = b => createHash('sha256').update(b).digest('hex')

mkdirSync('web/public/update', { recursive: true })
for (const [kind, file, local] of [['windows', `Quire-Setup-${versionName}.exe`, `release/Quire-Setup-${versionName}.exe`], ['android', 'Quire.apk', 'android/app/build/outputs/apk/release/app-release.apk']]) {
  const url = `${REPO}/releases/download/v${versionName}/${file}`
  const b = await get(url), sha256 = hash(b)
  if (existsSync(local) && hash(readFileSync(local)) !== sha256) throw new Error(`${file} on the release isn't the same as ${local}.`)
  const j = { versionName, versionCode, size: b.length, sha256, url, notes }
  writeFileSync(`web/public/update/${kind}.json`, JSON.stringify(j, null, 2) + '\n')
  console.log(kind + '.json', j.versionName, j.size, j.sha256)
}
