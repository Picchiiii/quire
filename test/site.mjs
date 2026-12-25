// The showcase page at many screen sizes. Usage: node test/site.mjs <url> <folder for screenshots>
import { chromium } from 'playwright-core'
const [url, dir] = process.argv.slice(2), br = await chromium.launch({ channel: 'msedge' }), S = [[280, 653], [320, 568], [360, 640], [360, 800], [375, 667], [390, 844], [412, 915], [430, 932], [540, 720], [768, 1024], [844, 390], [1024, 768], [1366, 768], [1920, 1080]]
let bad = 0
await Promise.all([0, 1, 2, 3].map(async k => { for (const [w, h] of S.filter((_, i) => i % 4 === k)) {
  const c = await br.newContext({ viewport: { width: w, height: h }, isMobile: w < 800, hasTouch: w < 800, colorScheme: w === 412 || w === 1366 ? 'dark' : 'light' }), p = await c.newPage(), errs = []
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()))
  await p.goto(url, { waitUntil: 'load' }); await p.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 500) { scrollTo({ top: y, behavior: 'instant' }); await new Promise(r => setTimeout(r, 60)) } scrollTo({ top: 0, behavior: 'instant' }) }); await p.waitForTimeout(1200)
  const r = await p.evaluate(() => { const W = document.documentElement.clientWidth, seen = e => { const s = getComputedStyle(e); return s.display !== 'none' && e.getClientRects().length }; return {
    wide: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - W, out: [...document.querySelectorAll('h1,h2,h3,p,a,dt,dd,li,button')].filter(e => seen(e) && (e.getBoundingClientRect().right > W + 1 || e.getBoundingClientRect().left < -1)).map(e => e.textContent.slice(0, 30)),
    small: [...document.querySelectorAll('nav a, .acts a, button, .links a, footer > a')].filter(e => seen(e) && e.getBoundingClientRect().height < 40).map(e => e.textContent), broken: [...document.images].filter(i => !i.naturalWidth).length } })
  const fail = r.wide > 0 || r.out.length || r.small.length || r.broken || errs.length; if (fail) bad++
  console.log(fail ? 'FAIL' : 'ok  ', `${w}x${h}`, fail ? JSON.stringify({ ...r, errs }) : '')
  if ([320, 390, 412, 768, 1366].includes(w)) await p.screenshot({ path: `${dir}/site-${w}.png`, fullPage: true })
  if (w === 390 || w === 1366 || w === 844) await p.screenshot({ path: `${dir}/top-${w}.png` })
  await c.close()
} }))
await br.close(); process.exit(bad ? 1 : 0)
