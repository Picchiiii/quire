// Straightens a photographed sheet and gives it a scanned look. Works on plain pixel arrays, so it can be tested without a browser.
import type { Found, Pt } from './find.ts'
export type Pixels = { data: Uint8ClampedArray; width: number; height: number }
export type Look = 'magic' | 'light' | 'grey' | 'bw' | 'photo'

/** True width ÷ height of the sheet, worked out from how perspective bends it. Plain side lengths make a tilted page look squashed. */
export function ratio(c: Found['corners'], w: number, h: number) {
  const L = Math.max(w, h), v = ([x, y]: Pt) => [(x - w / 2) / L, (y - h / 2) / L, 1]
  const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const m1 = v(c[0]), m2 = v(c[1]), m3 = v(c[3]), m4 = v(c[2]), x = cross(m1, m4)
  const k2 = dot(x, m3) / dot(cross(m2, m4), m3), k3 = dot(x, m2) / dot(cross(m3, m4), m2)
  const n2 = m2.map((a, i) => k2 * a - m1[i]), n3 = m3.map((a, i) => k3 * a - m1[i])
  // The bend also gives the lens. When it is too slight to tell, a phone's usual lens is assumed
  let f2 = -(n2[0] * n3[0] + n2[1] * n3[1]) / (n2[2] * n3[2])
  if (!(f2 > 0.3 && f2 < 4) || Math.abs(n2[2]) < 0.05 || Math.abs(n3[2]) < 0.05) f2 = 0.6
  const r = Math.sqrt(((n2[0] ** 2 + n2[1] ** 2) / f2 + n2[2] ** 2) / ((n3[0] ** 2 + n3[1] ** 2) / f2 + n3[2] ** 2))
  if (!Number.isFinite(r) || r < 0.1 || r > 10) return null
  for (const s of [210 / 297, 8.5 / 11, 85.6 / 54]) for (const t of [s, 1 / s]) if (Math.abs(r / t - 1) < 0.025) return t
  return r
}

/** Size of the straightened sheet, never smaller than it is in the photo. */
export function sizeOf(c: Found['corners'], w: number, h: number, max: number): [number, number] {
  const d = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1])
  let W = Math.max(d(c[0], c[1]), d(c[3], c[2])), H = Math.max(d(c[0], c[3]), d(c[1], c[2]))
  const whole = c.every(([x, y]) => (x < 1 || x > w - 1) && (y < 1 || y > h - 1)), r = whole ? null : ratio(c, w, h)
  if (r && Math.abs(Math.log(r / (W / H))) < 0.7) { if (W / H < r) W = H * r; else H = W / r }
  const k = Math.min(1, max / Math.max(W, H))
  return [Math.max(8, Math.round(W * k)), Math.max(8, Math.round(H * k))]
}

export function straighten(src: Pixels, c: Found['corners'], W: number, H: number, out: Pixels): Pixels {
  // Maps the unit square onto the four corners (Heckbert)
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = c, sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3, dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2, den = dx1 * dy2 - dx2 * dy1
  const g = (sx * dy2 - dx2 * sy) / den, h = (dx1 * sy - sx * dy1) / den, a = x1 - x0 + g * x1, b = x3 - x0 + h * x3, d = y1 - y0 + g * y1, e = y3 - y0 + h * y3
  const s = src.data, o = out.data, w = src.width, mx = w - 1.001, my = src.height - 1.001
  for (let y = 0, i = 0; y < H; y++) {
    const v = (y + 0.5) / H
    for (let x = 0; x < W; x++, i += 4) {
      const u = (x + 0.5) / W, z = 1 / (g * u + h * v + 1)
      let X = (a * u + b * v + x0) * z - 0.5, Y = (d * u + e * v + y0) * z - 0.5
      X = X < 0 ? 0 : X > mx ? mx : X; Y = Y < 0 ? 0 : Y > my ? my : Y
      const xi = X | 0, yi = Y | 0, fx = X - xi, fy = Y - yi, p = (yi * w + xi) * 4, q = p + w * 4, w0 = (1 - fx) * (1 - fy), w1 = fx * (1 - fy), w2 = (1 - fx) * fy, w3 = fx * fy
      o[i] = s[p] * w0 + s[p + 4] * w1 + s[q] * w2 + s[q + 4] * w3
      o[i + 1] = s[p + 1] * w0 + s[p + 5] * w1 + s[q + 1] * w2 + s[q + 5] * w3
      o[i + 2] = s[p + 2] * w0 + s[p + 6] * w1 + s[q + 2] * w2 + s[q + 6] * w3
      o[i + 3] = 255
    }
  }
  return out
}

/** How bright bare paper is around each spot, per colour, as a coarse grid. */
function paper(im: Pixels) {
  const { data: d, width: w, height: h } = im, cell = Math.max(6, Math.round(Math.max(w, h) / 70)), gw = Math.ceil(w / cell), gh = Math.ceil(h / cell), n = gw * gh, sub = Math.max(1, Math.round(cell / 10))
  let g = new Float32Array(n * 3)
  const hist = new Uint32Array(256)
  for (let ch = 0; ch < 3; ch++) {
    const all = new Uint32Array(256)
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      hist.fill(0); let c = 0
      for (let v = y * cell; v < Math.min(h, (y + 1) * cell); v += sub) for (let u = x * cell; u < Math.min(w, (x + 1) * cell); u += sub) { const p = d[(v * w + u) * 4 + ch]; hist[p]++; all[p]++; c++ }
      let k = 255, s = 0; const top = c * 0.12
      while (k > 0 && (s += hist[k]) < top) k--
      g[(y * gw + x) * 3 + ch] = k
    }
    // A dark picture on the page is not a shadow, so paper is never taken to be darker than this
    let k = 255, s = 0, t = 0; for (const x of all) t += x
    while (k > 0 && (s += all[k]) < t * 0.1) k--
    for (let i = 0; i < n; i++) g[i * 3 + ch] = Math.max(g[i * 3 + ch], k * 0.42, 24)
  }
  const pass = (r: number, how: 'max' | 'mean') => { const o = new Float32Array(g.length); for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) for (let ch = 0; ch < 3; ch++) { let m = 0, c = 0; for (let v = Math.max(0, y - r); v <= Math.min(gh - 1, y + r); v++) for (let u = Math.max(0, x - r); u <= Math.min(gw - 1, x + r); u++) { const z = g[(v * gw + u) * 3 + ch]; if (how === 'max') m = Math.max(m, z); else { m += z; c++ } } o[(y * gw + x) * 3 + ch] = how === 'max' ? m : m / c } g = o }
  pass(1, 'max'); pass(1, 'mean'); pass(1, 'mean')
  return { g, gw, gh, cell }
}

/** Changes the pixels in place. `ink` from -50 to 50 makes writing fainter or darker. */
export function dress(im: Pixels, look: Look, ink = 0): Pixels {
  if (look === 'photo') return im
  const { data: d, width: w, height: h } = im, { g, gw, gh, cell } = paper(im), power = 2 ** (ink / 32)
  const [lo, hi] = { magic: [0.1, 0.9], light: [0.02, 0.96], grey: [0.08, 0.91], bw: [0, 1] }[look], curve = new Uint8ClampedArray(1025)
  for (let i = 0; i <= 1024; i++) curve[i] = 255 * Math.max(0, Math.min(1, (i / 1024 - lo) / (hi - lo))) ** power
  const lum = look === 'bw' ? new Uint8ClampedArray(w * h) : null
  const X0 = new Int32Array(w), X1 = new Int32Array(w), FX = new Float32Array(w)
  for (let x = 0; x < w; x++) { const q = (x + 0.5) / cell - 0.5, a = Math.floor(q); FX[x] = q - a; X0[x] = Math.min(gw - 1, Math.max(0, a)) * 3; X1[x] = Math.min(gw - 1, Math.max(0, a + 1)) * 3 }
  const row = new Float32Array(gw * 3), t = [0, 0, 0]
  for (let y = 0, i = 0; y < h; y++) {
    const q = (y + 0.5) / cell - 0.5, a = Math.floor(q), f = q - a, r0 = Math.min(gh - 1, Math.max(0, a)) * gw * 3, r1 = Math.min(gh - 1, Math.max(0, a + 1)) * gw * 3
    for (let k = 0; k < row.length; k++) row[k] = 1024 / (g[r0 + k] * (1 - f) + g[r1 + k] * f)
    for (let x = 0; x < w; x++, i += 4) {
      for (let ch = 0; ch < 3; ch++) { const m = d[i + ch] * (row[X0[x] + ch] * (1 - FX[x]) + row[X1[x] + ch] * FX[x]); t[ch] = m > 1024 ? 1024 : m }
      if (lum) { lum[y * w + x] = (0.3 * t[0] + 0.59 * t[1] + 0.11 * t[2]) / 4.016; continue }
      const r = curve[t[0] | 0], e = curve[t[1] | 0], b = curve[t[2] | 0], l = 0.3 * r + 0.59 * e + 0.11 * b
      if (look === 'grey') d[i] = d[i + 1] = d[i + 2] = l
      else { const s = look === 'magic' ? 1.3 : 1.05; d[i] = l + (r - l) * s; d[i + 1] = l + (e - l) * s; d[i + 2] = l + (b - l) * s }
    }
  }
  if (lum) {
    // Each spot is judged against its own surroundings, with a soft step so letters keep smooth edges
    const r = Math.max(4, Math.round(Math.max(w, h) / 110)), W = w + 1, sum = new Float64Array(W * (r * 2 + 2)), rows = r * 2 + 2, at = (y: number) => (y % rows) * W
    let done = 0
    for (let y = 0; y < h; y++) {
      const y1 = Math.min(h, y + r + 1), y0 = Math.max(0, y - r)
      while (done < y1) { const p = at(done), q = at(done + 1); let s = 0; if (!done) sum.fill(0, p, p + W); for (let x = 0; x < w; x++) { s += lum[done * w + x]; sum[q + x + 1] = sum[p + x + 1] + s } done++ }
      const a = at(y0), b = at(y1)
      for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
        const u0 = Math.max(0, x - r), u1 = Math.min(w, x + r + 1), mean = (sum[b + u1] - sum[b + u0] - sum[a + u1] + sum[a + u0]) / ((u1 - u0) * (y1 - y0))
        const cut = Math.min(mean * 0.9, 222) + ink * 0.7, v = 255 * Math.max(0, Math.min(1, (lum[y * w + x] - cut) / 26 + 0.5))
        d[i] = d[i + 1] = d[i + 2] = v
      }
    }
  }
  trim(im)
  return im
}

/** Paper is never perfectly straight, so slivers of table show along the edges. Clears dark runs that start at an edge and end just inside it; anything reaching further in is part of the page. */
function trim({ data: d, width: w, height: h }: Pixels) {
  const run = (start: number, step: number, max: number) => {
    let n = 0, gap = 0, last = 0
    for (; n < max && gap < 3; n++) { const i = start + n * step; if (0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2] < 238) { last = n + 1; gap = 0 } else gap++ }
    if (gap < 3) return
    for (let k = 0; k < last; k++) { const i = start + k * step; d[i] = d[i + 1] = d[i + 2] = 255 }
  }
  const mx = Math.round(w * 0.018) + 3, my = Math.round(h * 0.018) + 3
  for (let y = 0; y < h; y++) { run(y * w * 4, 4, mx); run((y * w + w - 1) * 4, -4, mx) }
  for (let x = 0; x < w; x++) { run(x * 4, w * 4, my); run(((h - 1) * w + x) * 4, -w * 4, my) }
}
