// Scores the edge finder. Usage: node test/find.mjs <folder from scenes.py>
import fs from 'node:fs'
import { find, refine } from '../src/scan/find.ts'
const dir = process.argv[2], T = JSON.parse(fs.readFileSync(dir + '/truth.json')), D = Math.hypot(1200, 1600), sum = {}
const load = (f, w, h) => ({ data: new Uint8Array(fs.readFileSync(`${dir}/${f}`)), w, h }), off = (c, t, k) => Math.max(...t.map(q => Math.min(...c.map(p => Math.hypot(p[0] / k - q[0], p[1] / k - q[1]))))) / D * 100
let ms = 0, all = 0, good = 0
for (const [f, t] of Object.entries(T)) {
  const a = performance.now(), r = find(load(f + '.s', 192, 256)); ms += performance.now() - a
  const g = f.replace(/ \d+$/, ''), s = (sum[g] ??= { good: 0, n: 0, miss: 0, err: [], bad: [] }); s.n++; all++
  if (!r) { s.miss++; continue }
  const e = off(refine(load(f + '.l', 675, 900), r.corners.map(c => c.map(x => x * 900 / 256))), t, 900 / 1600)
  if (e < 1.5) { s.good++; good++; s.err.push(e) } else s.bad.push(`${f}: ${e.toFixed(1)}% sure ${r.sure.toFixed(2)}`)
}
for (const [g, s] of Object.entries(sum)) console.log(g.padEnd(12), `${s.good}/${s.n} right`, `mean corner error ${(s.err.reduce((x, y) => x + y, 0) / s.err.length).toFixed(2)}%`, s.miss ? `not found ${s.miss}` : '', s.bad.join('; '))
const ghosts = fs.readdirSync(dir).filter(f => f.startsWith('empty')).filter(f => find(load(f, 192, 256)))
console.log(`${good}/${all} right, ${(ms / all).toFixed(0)} ms each; false finds on empty desks: ${ghosts.length} of 7 ${ghosts}`)
process.exit(good >= all * 0.9 ? 0 : 1)
