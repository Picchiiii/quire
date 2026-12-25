// Keeps the scanner's pixel work away from the screen, so the camera view stays smooth.
import { find, refine, type Found, type Pt } from './find'
import { dress, sizeOf, straighten, type Look } from './flat'

const paint = (b: CanvasImageSource & { width: number; height: number }, w: number, h: number) => { const c = new OffscreenCanvas(w, h), x = c.getContext('2d', { willReadFrequently: true })!; x.imageSmoothingQuality = 'high'; x.drawImage(b, 0, 0, w, h); return x }
const small = (b: ImageBitmap, side: number) => { const k = Math.min(1, side / Math.max(b.width, b.height)), w = Math.max(8, Math.round(b.width * k)), h = Math.max(8, Math.round(b.height * k)); return { data: paint(b, w, h).getImageData(0, 0, w, h).data, w, h } }
const jpeg = async (c: OffscreenCanvas, quality: number) => c.convertToBlob({ type: 'image/jpeg', quality })
/** Phones take up to 200 megapixels. A page needs far less, and the browser can't hold that many. */
const MAX = 36e6

let held: { id: number; bmp: ImageBitmap } | null = null
const open = async (id: number, photo: Blob) => { if (held?.id !== id) { held?.bmp.close(); held = null; held = { id, bmp: await createImageBitmap(photo) } } return held.bmp }
let flat: { key: string; im: ImageData } | null = null

export type Page = { id: number; photo: Blob; corners: Found['corners']; turn: number; look: Look; ink: number }
async function make(p: Page, max: number, quality: number): Promise<Blob> {
  const key = [p.id, p.corners, max].join('|')
  if (flat?.key !== key) {
    const b = await open(p.id, p.photo), [W, H] = sizeOf(p.corners, b.width, b.height, max), full = sizeOf(p.corners, b.width, b.height, 1e9)
    // Shrink first when the result is much smaller than the photo, or fine print turns to speckle
    const k = Math.min(1, (Math.max(W, H) / Math.max(...full)) * 1.5), w = Math.round(b.width * k), h = Math.round(b.height * k)
    const src = paint(b, w, h).getImageData(0, 0, w, h)
    flat = { key, im: straighten(src, p.corners.map(([x, y]) => [(x * w) / b.width, (y * h) / b.height]) as Found['corners'], W, H, new ImageData(W, H)) as ImageData }
  }
  const { width: w, height: h } = flat.im, im = dress(max > 2500 ? flat.im : new ImageData(new Uint8ClampedArray(flat.im.data), w, h), p.look, p.ink) as ImageData
  if (max > 2500) flat = null
  const c = new OffscreenCanvas(w, h); c.getContext('2d')!.putImageData(im, 0, 0)
  if (!p.turn) return jpeg(c, quality)
  const side = p.turn % 180 !== 0, t = new OffscreenCanvas(side ? h : w, side ? w : h), x = t.getContext('2d')!
  x.translate(t.width / 2, t.height / 2); x.rotate((p.turn * Math.PI) / 180); x.drawImage(c, -w / 2, -h / 2)
  return jpeg(t, quality)
}

const ops = {
  /** One camera frame: where the sheet is (0 to 1), and a tiny picture for telling when the page has been changed. */
  live(b: ImageBitmap) {
    const px = small(b, 256), r = find(px), sign = new Float32Array(64), n = new Float32Array(64)
    b.close()
    for (let y = 0; y < px.h; y++) for (let x = 0; x < px.w; x++) { const k = ((y * 8) / px.h | 0) * 8 + ((x * 8) / px.w | 0); sign[k] += px.data[(y * px.w + x) * 4 + 1]; n[k]++ }
    return { corners: r && (r.corners.map(([x, y]) => [x / px.w, y / px.h]) as Found['corners']), sure: r?.sure ?? 0, sign: sign.map((s, i) => s / n[i]) }
  },
  /** Turns a photo upright and finds the sheet in it. */
  async load(id: number, photo: Blob, upright: boolean) {
    let b = await open(id, photo)
    if (!upright || b.width * b.height > MAX) {
      const k = Math.min(1, Math.sqrt(MAX / (b.width * b.height))), w = Math.round(b.width * k), h = Math.round(b.height * k)
      photo = await jpeg(paint(b, w, h).canvas, 0.97); held?.bmp.close(); held = null; b = await open(id, photo)
    }
    const s = small(b, 256), r = find(s), w = b.width, h = b.height
    let corners: Found['corners'] = [[0, 0], [w, 0], [w, h], [0, h]]
    if (r) { const l = small(b, 1000); corners = refine(l, r.corners.map(([x, y]) => [(x * l.w) / s.w, (y * l.h) / s.h] as Pt) as Found['corners']).map(([x, y]) => [(x * w) / l.w, (y * h) / l.h]) as Found['corners'] }
    return { photo, w, h, corners, found: !!r }
  },
  make,
}
export type Ops = typeof ops

let line = Promise.resolve()
onmessage = e => { line = line.then(async () => {
  const { id, op, args } = e.data
  try { postMessage({ id, result: await (ops as any)[op](...args) }) } catch (x) { postMessage({ id, error: (x as Error).message }) }
}) }
