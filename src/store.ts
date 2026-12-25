import { engine } from './engine/client'

export type Doc = {
  id: string; name: string; bytes: Uint8Array; kind: 'pdf' | 'image' | 'other'
  pages: { w: number; h: number }[]; password: string; locked: boolean; repaired: boolean; encrypted: boolean
}
export type Out = { name: string; bytes: Uint8Array; from?: number; note?: string; password?: string }

let n = 0
export const uid = () => 'd' + ++n + Math.random().toString(36).slice(2, 7)
export const stem = (s: string) => s.replace(/\.[^.]+$/, '')
export const size = (b: number) => (b < 1024 ? b + ' B' : b < 1048576 ? (b / 1024).toFixed(b < 10240 ? 1 : 0) + ' KB' : (b / 1048576).toFixed(b < 10485760 ? 2 : 1) + ' MB')

const IMG = /\.(jpe?g|png|webp|gif|bmp|avif|hei[cf])$/i
const ENGINE = /\.(epub|xps|oxps|cbz|svg|fb2|mobi)$/i

export async function load(name: string, bytes: Uint8Array, password = '', id = uid()): Promise<Doc> {
  const base = { id, name, bytes, password, pages: [], locked: false, repaired: false, encrypted: false }
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024))
  if (head.includes('%PDF-') || /\.pdf$/i.test(name)) {
    if (!bytes.length) throw new Error(`${name} is empty.`)
    if (!/\.pdf$/i.test(name)) name += '.pdf'
    let r
    // A copy goes to the engine; the original stays here for saving and chaining
    try { r = await engine.open(id, bytes, name, password) } catch { throw new Error(`${name} couldn't be opened. It may not be a PDF, or it is damaged beyond repair.`) }
    return { ...base, name, kind: 'pdf', ...r }
  }
  if (IMG.test(name)) return { ...base, kind: 'image' }
  if (ENGINE.test(name)) {
    const r = await engine.open(id, bytes, name)
    return { ...base, kind: 'other', pages: r.pages }
  }
  return { ...base, kind: 'other' }
}
export const engineCanConvert = (name: string) => ENGINE.test(name)

/** "1-3, 5, 8-" → zero-based page numbers, in the order written. */
export function parsePages(s: string, total: number): number[] {
  if (!s.trim()) return Array.from({ length: total }, (_, i) => i)
  const out: number[] = []
  for (const part of s.split(/[,;\s]+/).filter(Boolean)) {
    const m = part.match(/^(\d*)(-?)(\d*)$/)
    if (!m || (!m[1] && !m[3])) throw new Error(`“${part}” isn't a page range. Write it like 1-3, 5, 8-`)
    const a = m[1] ? +m[1] : 1, b = m[2] ? (m[3] ? +m[3] : total) : a
    if (a < 1 || b < 1 || a > total || b > total) throw new Error(`“${part}” is outside this document. It has ${total} page${total === 1 ? '' : 's'}.`)
    if (a <= b) for (let i = a; i <= b; i++) out.push(i - 1)
    else for (let i = a; i >= b; i--) out.push(i - 1)
  }
  return out
}
