// Checks page proportions through a simulated phone camera, and the scan looks. Usage: node test/flat.mjs
import { ratio, dress, straighten } from '../src/scan/flat.ts'
let seed = 5; const R = (a, b) => a + (b - a) * ((seed = (seed * 16807) % 2147483647) / 2147483647)
let worst = 0, plain = 0, sum = 0; const N = 400
for (let i = 0; i < N; i++) {
  const W = 3000, H = 4000, f = 0.75 * H, true_ = [210 / 297, 8.5 / 11, 0.62, 1][i % 4], [a, b, c] = [R(-.5, .5), R(-.35, .35), R(-.2, .2)], z = 1.5
  const pt = (x, y) => { let p = [x * Math.cos(c) - y * Math.sin(c), x * Math.sin(c) + y * Math.cos(c), 0]; p = [p[0], p[1] * Math.cos(a), p[1] * Math.sin(a)]; p = [p[0] * Math.cos(b) + p[2] * Math.sin(b), p[1], -p[0] * Math.sin(b) + p[2] * Math.cos(b) + z]; return [W / 2 + f * p[0] / p[2] + R(-4, 4), H / 2 + f * p[1] / p[2] + R(-4, 4)] }
  const h = .5, w = h * true_, q = [pt(-w, -h), pt(w, -h), pt(w, h), pt(-w, h)], r = ratio(q, W, H), d = (m, n) => Math.hypot(q[m][0] - q[n][0], q[m][1] - q[n][1])
  const e = Math.abs(r / true_ - 1); worst = Math.max(worst, e); sum += e; plain += Math.abs(Math.max(d(0, 1), d(3, 2)) / Math.max(d(0, 3), d(1, 2)) / true_ - 1)
}
console.log(`proportions off by ${(sum / N * 100).toFixed(1)}% on average, worst ${(worst * 100).toFixed(1)}%; from side lengths alone ${(plain / N * 100).toFixed(1)}%`)
// A page with writing under a strong shadow: paper must end up white and ink dark in every look
const w = 1200, h = 1700, mk = () => { const data = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const s = x > 600 ? .55 : 1, ink = y % 40 < 6 && x % 14 < 5, i = (y * w + x) * 4; data[i] = (ink ? 60 : 225) * s; data[i + 1] = (ink ? 60 : 215) * s; data[i + 2] = (ink ? 70 : 185) * s; data[i + 3] = 255 } return { data, width: w, height: h } }
let bad = sum / N > .03
for (const look of ['magic', 'light', 'grey', 'bw']) { const t = performance.now(), im = dress(mk(), look), ms = performance.now() - t, at = (x, y) => [0, 1, 2].map(c => im.data[(y * w + x) * 4 + c]); const p = [at(108, 900), at(1108, 900)], k = [at(100, 883), at(1108 - 1108 % 14 + 2, 883)]; const ok = Math.min(...p.flat()) > 235 && Math.max(...k.flat()) < 110; bad ||= !ok; console.log(ok ? 'ok  ' : 'FAIL', look, 'paper', p.join(' | '), 'ink', k.join(' | '), ms.toFixed(0) + ' ms') }
const id = mk(), o = straighten(id, [[0, 0], [w, 0], [w, h], [0, h]], w, h, { data: new Uint8ClampedArray(w * h * 4), width: w, height: h }); let diff = 0; for (let i = 0; i < o.data.length; i++) diff = Math.max(diff, Math.abs(o.data[i] - id.data[i])); console.log(diff <= 1 ? 'ok  ' : 'FAIL', 'an already flat page is left alone, largest change', diff); process.exit(bad || diff > 1 ? 1 : 0)
