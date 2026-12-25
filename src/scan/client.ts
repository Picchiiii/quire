import type { Ops, Page } from './worker'
import type { Look } from './flat'
export type { Look, Page }
type Api = { [K in keyof Ops]: (...a: Parameters<Ops[K]>) => Promise<Awaited<ReturnType<Ops[K]>>> }
let worker: Worker | null = null, n = 0
const waiting = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>()
function start() {
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = e => { const w = waiting.get(e.data.id); waiting.delete(e.data.id); if ('error' in e.data) w?.no(new Error(e.data.error)); else w?.ok(e.data.result) }
  worker.onerror = e => { waiting.forEach(w => w.no(new Error(e.message || 'The scanner stopped. Try again.'))); waiting.clear(); worker = null }
  return worker
}
export const scanner = new Proxy({} as Api, { get: (_t, op: string) => (...args: unknown[]) => new Promise((ok, no) => { const id = ++n; waiting.set(id, { ok, no }); (worker ?? start()).postMessage({ id, op, args }, args[0] instanceof ImageBitmap ? [args[0]] : []) }) })
