import * as base from './core'
import * as extra from './extra'

const core = { ...base, ...extra }

const buffers = (v: unknown, out: Transferable[] = []): Transferable[] => {
  if (v instanceof Uint8Array || v instanceof Uint8ClampedArray) out.push(v.buffer as ArrayBuffer)
  else if (Array.isArray(v)) v.forEach(x => buffers(x, out))
  else if (v && typeof v === 'object') Object.values(v).forEach(x => buffers(x, out))
  return out
}

let queue = Promise.resolve()
self.onmessage = (e: MessageEvent) => {
  const { id, op, args, track } = e.data
  queue = queue.then(async () => {
    try {
      const fn = (core as unknown as Record<string, (...a: unknown[]) => unknown>)[op]
      let last = 0
      const progress = (done: number, total: number) => {
        const now = Date.now()
        if (now - last > 80 || done === total) { last = now; self.postMessage({ id, progress: done / total }) }
      }
      const result = await fn(...args, ...(track !== undefined ? [...Array(Math.max(0, track - args.length)).fill(undefined), progress] : []))
      self.postMessage({ id, result }, { transfer: [...new Set(buffers(result))] })
    } catch (err) {
      self.postMessage({ id, error: err instanceof Error ? err.message : String(err) })
    }
  })
}
self.postMessage({ ready: true })
