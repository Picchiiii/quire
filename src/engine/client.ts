import type * as Base from './core'
import type * as Extra from './extra'

type Fn = (...a: any[]) => any
type Core = typeof Base & typeof Extra
type Api = { [K in keyof Core as Core[K] extends Fn ? K : never]: Core[K] extends (...a: infer A) => infer R ? (...a: A) => Promise<Awaited<R>> : never }

/** Position of each operation's progress callback. */
const TRACK: Record<string, number> = { assemble: 2, edit: 3, find: 3, compress: 2, nup: 2, resize: 2, grayscale: 1, pdfa: 3, headings: 1, extractImages: 1, imagesToPdf: 2, convertToPdf: 1 }

let seq = 0
const waiting = new Map<number, { ok: (v: any) => void; no: (e: Error) => void; p?: (n: number) => void }>()
const queued: any[] = []
let ready = false
const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
worker.onmessage = e => {
  if (e.data.ready) { ready = true; queued.splice(0).forEach(m => worker.postMessage(m)); return }
  const w = waiting.get(e.data.id)
  if (!w) return
  if ('progress' in e.data) { w.p?.(e.data.progress); return }
  waiting.delete(e.data.id)
  if ('error' in e.data) w.no(new Error(e.data.error))
  else w.ok(e.data.result)
}
worker.onerror = e => { waiting.forEach(w => w.no(new Error(e.message || 'The PDF engine stopped. Restart the app.'))); waiting.clear() }

let onProgress: ((n: number) => void) | undefined
/** Report progress of long operations started inside `fn`. */
export function setProgress(fn?: (n: number) => void) { onProgress = fn }

export const engine = new Proxy({} as Api, {
  get: (_t, op: string) => (...args: unknown[]) => new Promise((ok, no) => {
    const id = ++seq
    waiting.set(id, { ok, no, p: op in TRACK ? onProgress : undefined })
    const msg = { id, op, args, track: TRACK[op] }
    if (ready) worker.postMessage(msg)
    else queued.push(msg)
  }),
})
