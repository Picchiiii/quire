// Screenshots for the website, taken from the real interface. Also writes the tool list the site shows.
// Usage: node scripts/site-shots.mjs <folder with the two demo PDFs> [local share site] [its password]
import { chromium } from 'playwright-core'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
const [demo, site, pw] = process.argv.slice(2), T = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.css': 'text/css' }
const srv = http.createServer((q, r) => { const u = decodeURIComponent(q.url.split('?')[0]), f = path.join('dist', u === '/' ? 'index.html' : u); if (!fs.existsSync(f)) { r.writeHead(404); return r.end() } r.writeHead(200, { 'content-type': T[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(r) }).listen(0)
const br = await chromium.launch({ channel: 'msedge' }), F = ['Retaining walls.pdf', 'Studio sheets.pdf'].map(f => path.join(demo, f))
const run = async (name, size, dark) => {
  const c = await br.newContext({ viewport: size, deviceScaleFactor: 2, isMobile: size.width < 700, hasTouch: size.width < 700, colorScheme: dark ? 'dark' : 'light' }), w = await c.newPage()
  w.setDefaultTimeout(8000); await w.goto(`http://127.0.0.1:${srv.address().port}/`); await w.waitForSelector('.tools')
  const nap = ms => w.waitForTimeout(ms), shot = n => w.screenshot({ path: `web/public/shots/${name}-${n}.png` })
  const add = f => w.setInputFiles('input[type=file][multiple]', f).then(() => nap(700))
  const tool = async n => { while (await w.locator('.head .icon').count()) await w.locator('.head .icon').first().click(); await w.locator('.tools li button.tool', { has: w.locator(`b:text-is("${n}")`) }).click(); await nap(700) }
  await add(F); await shot('home')
  if (!dark) {
    await tool('Read'); await w.waitForSelector('.textlayer span'); await nap(500)
    const pick = async (txt, title, say) => { await w.evaluate(t => { const s = [...document.querySelectorAll('.textlayer span')].find(e => e.textContent.includes(t)), r = document.createRange(); r.selectNodeContents(s); getSelection().removeAllRanges(); getSelection().addRange(r) }, txt); await w.waitForSelector('.bubble'); await w.click(`[title="${title}"]`); await nap(200); if (say) await w.locator('.notes li').last().locator('textarea').fill(say) }
    await pick('Soil pressure grows', 'Highlight in yellow', 'Ask for the triangle derivation'); await pick('Friction under', 'Highlight in green'); await w.evaluate(() => document.activeElement?.blur()); await nap(300); await shot('read')
    await w.locator('.head .icon').first().click(); await w.locator('.tools li button', { hasText: 'Merge, shrink and number' }).click(); await nap(700); await shot('flow')
    await tool('Organise'); await nap(500); await shot('pages')
  }
  await c.close()
}
const src = fs.readFileSync('src/tools.ts', 'utf8'), all = [...src.matchAll(/id: '\w+', name: '([^']+)', hint: '([^']+)', icon: \w+, group: '([^']+)'/g)], hue = Object.fromEntries([...src.match(/HUE[^{]*\{([^}]*)/)[1].matchAll(/'?(\w[\w ]*?)'?: '(\w+)'/g)].map(m => [m[1], m[2]]))
fs.writeFileSync('web/lib/tools.json', JSON.stringify(Object.entries(hue).map(([group, h]) => ({ group, hue: h, tools: all.filter(m => m[3] === group).map(m => [m[1], m[2]]) })), null, 1) + '\n')
async function shared() {
  const O = site + '/api/owner/', post = (u, b, h = {}) => fetch(u, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(b) }).then(r => r.json())
  const { pass } = await post(O + 'login', { password: pw, app: true }), A = { authorization: 'Bearer ' + pass }, bytes = fs.readFileSync(F[0])
  const t = await post(O + 'upload', { size: bytes.length }, A); await fetch(t.url, { method: 'PUT', headers: A, body: bytes })
  const { link } = await post(O + 'links', { path: t.path, title: 'Field notebook', set: { sign: true, download: true } }, A)
  for (const [name, size] of [['shared-desk', { width: 1320, height: 830 }], ['shared-phone', { width: 390, height: 844 }]]) {
    const c = await br.newContext({ viewport: size, deviceScaleFactor: 2, isMobile: size.width < 700, hasTouch: size.width < 700 }), w = await c.newPage()
    w.setDefaultTimeout(9000); await w.goto(`${site}/p/${link.slug}`); await w.waitForSelector('.textLayer span')
    if (name === 'shared-desk') for (const [who, words, say] of [['Meera', 'Soil pressure grows', 'Can we add the triangle to this sketch?'], ['Kabir', 'Friction under', 'Checked against my notes. Looks right.']]) {
      await w.evaluate(t => { const s = [...document.querySelectorAll('.textLayer span')].find(e => e.textContent.includes(t)), r = document.createRange(); r.selectNodeContents(s); getSelection().removeAllRanges(); getSelection().addRange(r) }, words)
      await w.click('.bubble >> text=Comment'); await w.fill('.write textarea', say); await w.fill('.write input', who); await w.click('.write .go'); await w.waitForSelector(`.said >> text=${say}`)
    }
    await w.waitForTimeout(900); await w.screenshot({ path: `web/public/shots/${name}.png` }); await c.close()
  }
  await fetch(O + 'links/' + link.slug, { method: 'DELETE', headers: A })
}
await Promise.all([site && shared(), run('desk', { width: 1320, height: 830 }), run('phone', { width: 390, height: 844 }), run('dark', { width: 1320, height: 830 }, true)])
await br.close(); srv.close()
