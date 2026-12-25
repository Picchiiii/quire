// Finds a sheet of paper in a photo. Paper edges are long straight lines, so this looks for lines
// first, then for the four that make the most convincing sheet. It works on light tables too.
export type Pt = [number, number]
export type Found = { corners: [Pt, Pt, Pt, Pt]; sure: number }
type Px = { data: Uint8ClampedArray | Uint8Array; w: number; h: number }
type Ln = { c: number; s: number; r: number; v: number; frame?: boolean }

const TB = 120, STEP = Math.PI / TB

/** Edge strength and direction from whichever colour channel shows the edge best, plus brightness. */
function edges({ data, w, h }: Px) {
  const n = w * h, mag = new Float32Array(n), gx = new Float32Array(n), gy = new Float32Array(n), lum = new Float32Array(n), a = new Float32Array(n), b = new Float32Array(n)
  for (let i = 0; i < n; i++) lum[i] = 0.3 * data[i * 4] + 0.59 * data[i * 4 + 1] + 0.11 * data[i * 4 + 2]
  for (let ch = 0; ch < 3; ch++) {
    for (let i = 0; i < n; i++) a[i] = data[i * 4 + ch]
    // Small blur, twice, so paper grain and print don't count as edges
    for (let k = 0; k < 2; k++) {
      for (let y = 0; y < h; y++) for (let x = 0, o = y * w; x < w; x++, o++) b[o] = (a[x ? o - 1 : o] + 2 * a[o] + a[x < w - 1 ? o + 1 : o]) / 4
      for (let y = 0; y < h; y++) for (let x = 0, o = y * w; x < w; x++, o++) a[o] = (b[y ? o - w : o] + 2 * b[o] + b[y < h - 1 ? o + w : o]) / 4
    }
    for (let y = 1; y < h - 1; y++) for (let x = 1, o = y * w + 1; x < w - 1; x++, o++) {
      const p = a[o - w - 1], q = a[o - w + 1], r = a[o + w - 1], s = a[o + w + 1]
      const u = (q + 2 * a[o + 1] + s - p - 2 * a[o - 1] - r) / 4, v = (r + 2 * a[o + w] + s - p - 2 * a[o - w] - q) / 4, m = Math.hypot(u, v)
      if (m > mag[o]) { mag[o] = m; gx[o] = u / m; gy[o] = v / m }
    }
  }
  return { mag, gx, gy, lum }
}

export function find(px: Px): Found | null {
  const { w, h } = px, n = w * h, { mag, gx, gy, lum } = edges(px)
  const hist = new Uint32Array(512)
  for (let i = 0; i < n; i++) hist[Math.min(511, mag[i] * 2 | 0)]++
  let top = 0, seen = 0
  for (let i = 511; i >= 0 && seen < n * 0.07; i--) { seen += hist[i]; top = i / 2 }
  const cap = Math.max(5, Math.min(34, top)), low = cap * 0.3

  // ---- vote for lines ----
  const R = Math.ceil(Math.hypot(w, h)), RB = R + 2, acc = new Float32Array(TB * RB), cos = new Float32Array(TB), sin = new Float32Array(TB)
  for (let t = 0; t < TB; t++) { cos[t] = Math.cos(t * STEP); sin[t] = Math.sin(t * STEP) }
  const cx = w / 2, cy = h / 2
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const o = y * w + x, m = mag[o]
    if (m < low) continue
    const u = gx[o], v = gy[o], dx = Math.round(u), dy = Math.round(v)
    if (m < mag[o + dy * w + dx] || m < mag[o - dy * w - dx]) continue
    let t0 = Math.round(Math.atan2(v, u) / STEP)
    const vote = Math.min(1, m / cap)
    for (let k = -3; k <= 3; k++) { const t = (((t0 + k) % TB) + TB) % TB; const r = (x - cx) * cos[t] + (y - cy) * sin[t]; acc[t * RB + Math.round((r + R) / 2)] += vote * (1 - Math.abs(k) * 0.12) }
  }
  const lines: Ln[] = [], smooth = (t: number, r: number) => acc[t * RB + r] + 0.6 * (acc[t * RB + r - 1] + acc[t * RB + r + 1])
  const peaks: [number, number, number][] = []
  const need = Math.min(w, h) * 0.13
  for (let t = 0; t < TB; t++) for (let r = 1; r < RB - 1; r++) { const v = smooth(t, r); if (v > need && acc[t * RB + r] >= acc[t * RB + r - 1] && acc[t * RB + r] >= acc[t * RB + r + 1]) peaks.push([v, t, r]) }
  peaks.sort((p, q) => q[0] - p[0])
  const gap = Math.max(5, Math.min(w, h) * 0.03)
  for (const [v, t, r] of peaks) {
    const c = cos[t], s = sin[t], rr = r * 2 - R
    if (lines.some(l => { const dot = l.c * c + l.s * s; return Math.abs(dot) > 0.985 && Math.abs(l.r - Math.sign(dot) * rr) < gap })) continue
    lines.push({ c, s, r: rr, v })
    if (lines.length >= 22) break
  }
  // The photo's own border can stand in for one side when the sheet runs out of the picture
  lines.push({ c: 1, s: 0, r: -cx + 1, v: 0, frame: true }, { c: 1, s: 0, r: cx - 2, v: 0, frame: true }, { c: 0, s: 1, r: -cy + 1, v: 0, frame: true }, { c: 0, s: 1, r: cy - 2, v: 0, frame: true })

  // ---- try the sheets those lines could make ----
  const meet = (p: Ln, q: Ln): Pt | null => { const d = p.c * q.s - p.s * q.c; return Math.abs(d) < 0.3 ? null : [(p.r * q.s - q.r * p.s) / d + cx, (q.r * p.c - p.r * q.c) / d + cy] }
  const pairs: [Ln, Ln][] = [], span = Math.min(w, h) * 0.17
  for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
    const p = lines[i], q = lines[j], dot = p.c * q.c + p.s * q.s
    if (Math.abs(dot) < 0.78 || (p.frame && q.frame)) continue
    if (Math.abs(p.r - Math.sign(dot) * q.r) > span) pairs.push([p, q])
  }
  const edgeAt = (x: number, y: number, u: number, v: number) => {
    let best = 0
    for (let k = -2; k <= 2; k++) { const X = Math.round(x + u * k), Y = Math.round(y + v * k); if (X < 1 || Y < 1 || X >= w - 1 || Y >= h - 1) continue; const o = Y * w + X; if (Math.abs(gx[o] * u + gy[o] * v) > 0.88) { const m = Math.min(1, mag[o] / cap) * (Math.abs(k) === 2 ? 0.8 : 1); if (m > best) best = m } }
    return best
  }
  const at = (x: number, y: number) => { const X = Math.round(x), Y = Math.round(y); return X < 0 || Y < 0 || X >= w || Y >= h ? -1 : lum[Y * w + X] }
  const side = (p: Pt, q: Pt, l: Ln, mid: Pt) => {
    const dx = q[0] - p[0], dy = q[1] - p[1], len = Math.hypot(dx, dy), N = 26, u = l.c, v = l.s
    let hit = 0, diff = 0, dn = 0, past = 0, pn = 0
    const inw = (mid[0] - p[0]) * u + (mid[1] - p[1]) * v > 0 ? 1 : -1
    for (let i = 0; i < N; i++) {
      const f = (i + 0.5) / N, x = p[0] + dx * f, y = p[1] + dy * f
      hit += edgeAt(x, y, u, v)
      const a = at(x + u * inw * 5, y + v * inw * 5), b = at(x - u * inw * 5, y - v * inw * 5)
      if (a >= 0 && b >= 0) { diff += a - b; dn++ }
    }
    // A sheet's edge stops at its corners. A plank or tile line carries on
    for (const [o, d] of [[p, -1], [q, 1]] as [Pt, number][]) for (let i = 2; i <= 6; i++) { const k = (d * i * 0.03 * Math.max(len, 60)) / len, x = o[0] + dx * k, y = o[1] + dy * k; if (x < 3 || y < 3 || x > w - 4 || y > h - 4) continue; past += edgeAt(x, y, u, v); pn++ }
    return { hit: l.frame ? 0.42 : hit / N, bright: dn ? Math.max(-1, Math.min(1, diff / dn / (cap * 0.8))) : 0, past: pn > 3 && !l.frame ? past / pn : 0 }
  }
  let best: Found | null = null, bestScore = 0
  for (let i = 0; i < pairs.length; i++) for (let j = i + 1; j < pairs.length; j++) {
    const [a, c] = pairs[i], [b, d] = pairs[j]
    if (a === b || a === d || c === b || c === d) continue
    if (Math.abs(a.c * b.c + a.s * b.s) > 0.7 || +!!a.frame + +!!b.frame + +!!c.frame + +!!d.frame > 2) continue
    const p = meet(a, b), q = meet(b, c), r = meet(c, d), s = meet(d, a)
    if (!p || !q || !r || !s) continue
    const P = [p, q, r, s], mx = w * 0.03, my = h * 0.03
    if (P.some(([x, y]) => x < -mx || y < -my || x > w + mx || y > h + my)) continue
    let area = 0, turn = 0
    for (let k = 0; k < 4; k++) { const [x0, y0] = P[k], [x1, y1] = P[(k + 1) % 4], [x2, y2] = P[(k + 2) % 4]; area += x0 * y1 - x1 * y0; turn += Math.sign((x1 - x0) * (y2 - y1) - (y1 - y0) * (x2 - x1)) }
    area = Math.abs(area) / 2 / n
    if (Math.abs(turn) !== 4 || area < 0.07) continue
    const L = P.map((z, k) => Math.hypot(z[0] - P[(k + 1) % 4][0], z[1] - P[(k + 1) % 4][1]))
    if (Math.min(L[0], L[2]) / Math.max(L[0], L[2]) < 0.5 || Math.min(L[1], L[3]) / Math.max(L[1], L[3]) < 0.5) continue
    const mid: Pt = [(p[0] + q[0] + r[0] + s[0]) / 4, (p[1] + q[1] + r[1] + s[1]) / 4]
    // The corner between lines a and b is p, so side p-q lies on b, q-r on c, r-s on d, s-p on a
    const T = [side(p, q, b, mid), side(q, r, c, mid), side(r, s, d, mid), side(s, p, a, mid)]
    const hits = T.map(t => t.hit), mean = hits.reduce((x, y) => x + y) / 4, least = Math.min(...hits), light = T.reduce((x, t) => x + t.bright, 0) / 4, past = T.reduce((x, t) => x + t.past, 0) / 4
    const score = (0.55 * mean + 0.45 * least) * (0.78 + 0.22 * light) - 0.28 * past + 0.22 * Math.sqrt(area)
    if (score > bestScore) { bestScore = score; best = { corners: tidy(P), sure: Math.max(0, Math.min(1, (0.6 * mean + 0.4 * least) * (0.85 + 0.15 * light) - 0.2 * past)) } }
  }
  return best && best.sure > 0.4 ? best : null
}

/** Clockwise from the top left. */
export function tidy(p: Pt[]): Found['corners'] {
  const cx = p.reduce((s, q) => s + q[0], 0) / 4, cy = p.reduce((s, q) => s + q[1], 0) / 4
  const l = [...p].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx))
  let k = 0
  for (let i = 1; i < 4; i++) if (l[i][0] + l[i][1] < l[k][0] + l[k][1]) k = i
  return [l[k], l[(k + 1) % 4], l[(k + 2) % 4], l[(k + 3) % 4]]
}

/** Slides each side onto the sharpest edge nearby in a larger copy of the photo, for tight corners. */
export function refine(px: Px, from: Found['corners']): Found['corners'] {
  const { w, h } = px, { mag, gx, gy } = edges(px), reach = Math.max(4, Math.round(Math.max(w, h) * 0.012))
  const fits = from.map((p, k) => {
    const q = from[(k + 1) % 4], dx = q[0] - p[0], dy = q[1] - p[1], len = Math.hypot(dx, dy), u = -dy / len, v = dx / len
    let pts: Pt[] = []
    for (let i = 0; i < 60; i++) {
      const f = 0.04 + (0.92 * i) / 59, x = p[0] + dx * f, y = p[1] + dy * f
      let m = 6, o: Pt | null = null
      for (let r = -reach; r <= reach; r++) { const X = Math.round(x + u * r), Y = Math.round(y + v * r); if (X < 1 || Y < 1 || X >= w - 1 || Y >= h - 1) continue; const j = Y * w + X, g = mag[j] * (1 - (0.4 * Math.abs(r)) / reach); if (Math.abs(gx[j] * u + gy[j] * v) > 0.9 && g > m) { m = g; o = [x + u * r, y + v * r] } }
      if (o) pts.push(o)
    }
    let line = { x: p[0], y: p[1], u: dx / len, v: dy / len }
    for (let it = 0; it < 4 && pts.length >= 14; it++) {
      const mx = pts.reduce((s, z) => s + z[0], 0) / pts.length, my = pts.reduce((s, z) => s + z[1], 0) / pts.length
      let xx = 0, xy = 0, yy = 0
      for (const [x, y] of pts) { xx += (x - mx) ** 2; xy += (x - mx) * (y - my); yy += (y - my) ** 2 }
      const t = 0.5 * Math.atan2(2 * xy, xx - yy); line = { x: mx, y: my, u: Math.cos(t), v: Math.sin(t) }
      const far = (z: Pt) => Math.abs((z[0] - mx) * line.v - (z[1] - my) * line.u), e = pts.map(far).sort((a, b) => a - b)[Math.floor(pts.length * 0.6)]
      const keep = pts.filter(z => far(z) <= Math.max(0.8, e * 1.8)); if (keep.length === pts.length || keep.length < 14) break; pts = keep
    }
    return line
  })
  const out = from.map((p, k) => { const a = fits[(k + 3) % 4], b = fits[k], d = a.u * b.v - a.v * b.u; if (Math.abs(d) < 0.2) return p; const t = ((b.x - a.x) * b.v - (b.y - a.y) * b.u) / d, q: Pt = [a.x + a.u * t, a.y + a.v * t]; return Math.hypot(q[0] - p[0], q[1] - p[1]) > reach * 3 ? p : q })
  return out.map(([x, y]) => [Math.max(0, Math.min(w, x)), Math.max(0, Math.min(h, y))]) as Found['corners']
}
