// Drawing the viewer's name over pages, and putting signatures into the PDF itself.

/** The name, repeated on a slant. Drawn into the page picture, so it is in screenshots too. */
export function tile(ctx, w, h, name) {
  const s = Math.max(11, Math.min(w, h) / 34)
  ctx.save()
  ctx.font = `600 ${s}px Archivo Variable, Segoe UI, Noto Sans, sans-serif`; ctx.fillStyle = 'rgba(14, 90, 74, .15)'; ctx.textBaseline = 'middle'
  const step = ctx.measureText(name).width + s * 4, d = Math.hypot(w, h)
  ctx.translate(w / 2, h / 2); ctx.rotate(-Math.PI / 6)
  for (let y = -d / 2, r = 0; y < d / 2; y += s * 7, r++) for (let x = -d / 2 - (r % 2 ? step / 2 : 0); x < d / 2; x += step) ctx.fillText(name, x, y)
  ctx.restore()
}
const pngOf = c => new Promise(r => c.toBlob(async b => r(new Uint8Array(await b.arrayBuffer())), 'image/png'))
const open = async bytes => {
  const { PDFDocument } = await import('pdf-lib')
  try { return await PDFDocument.load(bytes, { updateMetadata: false }) } catch (e) { throw new Error(/encrypt/i.test(e.message) ? 'This PDF is protected, so it can’t be changed here.' : 'This PDF is damaged, so it can’t be changed here.') }
}
export async function stampAll(bytes, name) {
  const pdf = await open(bytes), made = new Map()
  for (const p of pdf.getPages()) {
    const b = p.getCropBox(), key = `${Math.round(b.width)}x${Math.round(b.height)}`
    if (!made.has(key)) { const k = 1600 / Math.max(b.width, b.height), c = document.createElement('canvas'); c.width = b.width * k; c.height = b.height * k; tile(c.getContext('2d'), c.width, c.height, name); made.set(key, await pdf.embedPng(await pngOf(c))) }
    p.drawImage(made.get(key), { x: b.x, y: b.y, width: b.width, height: b.height })
  }
  return pdf.save({ updateFieldAppearances: false })
}
/** marks: { page, rect: [x0, y0, x1, y1] in PDF points, png } */
export async function signAll(bytes, marks) {
  const pdf = await open(bytes), { degrees } = await import('pdf-lib'), pages = pdf.getPages(), made = new Map()
  for (const m of marks) {
    if (!made.has(m.png)) made.set(m.png, await pdf.embedPng(m.png))
    const p = pages[m.page], turn = ((p.getRotation().angle % 360) + 360) % 360, [x0, y0, x1, y1] = m.rect, side = turn % 180 !== 0
    // The page may be shown turned; the ink has to turn with it to look upright
    p.drawImage(made.get(m.png), { x: turn === 90 || turn === 180 ? x1 : x0, y: turn === 180 || turn === 270 ? y1 : y0, width: side ? y1 - y0 : x1 - x0, height: side ? x1 - x0 : y1 - y0, rotate: degrees(turn) })
  }
  return pdf.save({ updateFieldAppearances: false })
}
/** Cuts empty margins off a drawn signature. Returns null when nothing was drawn. */
export async function trim(c) {
  const { width: w, height: h } = c, d = c.getContext('2d').getImageData(0, 0, w, h).data
  let a = w, b = h, x1 = -1, y1 = -1
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 8) { if (x < a) a = x; if (x > x1) x1 = x; if (y < b) b = y; if (y > y1) y1 = y }
  if (x1 < 0 || (x1 - a < 6 && y1 - b < 6)) return null
  const o = document.createElement('canvas'); o.width = x1 - a + 9; o.height = y1 - b + 9
  o.getContext('2d').drawImage(c, 4 - a, 4 - b)
  return { png: await pngOf(o), url: o.toDataURL(), ratio: o.height / o.width }
}
