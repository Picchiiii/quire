// What Quire remembers on this device: recent files, saved workflows, drafts of reading notes. Nothing leaves it.
import { engine } from './engine/client'
import * as platform from './platform'
import type { Doc } from './store'

export type Recent = { id: string; name: string; size: number; pages: number; when: number; thumb?: Blob; path?: string; bytes?: Blob }
const KEEP = 12, EACH = 40 * 1048576, ALL = 200 * 1048576

const db = new Promise<IDBDatabase | null>(ok => {
  try {
    const r = indexedDB.open('quire', 1)
    r.onupgradeneeded = () => { r.result.createObjectStore('recent', { keyPath: 'id' }); r.result.createObjectStore('kv') }
    r.onsuccess = () => ok(r.result)
    r.onerror = () => ok(null) // private mode or a full disk: carry on without a memory
  } catch { ok(null) }
})
async function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  const d = await db
  if (!d) return undefined
  return new Promise((ok, no) => { const t = d.transaction(store, mode), r = fn(t.objectStore(store)); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error) })
}
export const getKv = <T>(k: string) => tx<T>('kv', 'readonly', s => s.get(k)).catch(() => undefined)
export const setKv = (k: string, v: unknown) => tx('kv', 'readwrite', s => s.put(v, k)).catch(() => undefined)

export const recents = async () => ((await tx<Recent[]>('recent', 'readonly', s => s.getAll()).catch(() => [])) ?? []).sort((a, b) => b.when - a.when)
export async function clearRecents() { await tx('recent', 'readwrite', s => s.clear()); await platform.forget() }

async function thumbOf(d: Doc): Promise<Blob | undefined> {
  // A locked file shows no preview: what it says is nobody's business
  if (d.locked || d.encrypted) return
  if (d.kind === 'pdf' && d.pages[0]) {
    const r = await engine.render(d.id, 0, Math.min(1, 260 / d.pages[0].w)), c = new OffscreenCanvas(r.w, r.h)
    c.getContext('2d')!.putImageData(new ImageData(r.data as Uint8ClampedArray<ArrayBuffer>, r.w, r.h), 0, 0)
    return c.convertToBlob({ type: 'image/jpeg', quality: 0.85 })
  }
  if (d.kind === 'image' && !/hei[cf]$/i.test(d.name)) {
    const b = await createImageBitmap(new Blob([d.bytes as BlobPart]), { resizeWidth: 260 }), c = new OffscreenCanvas(b.width, b.height)
    c.getContext('2d')!.drawImage(b, 0, 0)
    return c.convertToBlob({ type: 'image/jpeg', quality: 0.85 })
  }
}
export async function remember(f: File, d: Doc) {
  const path = platform.pathOf(f)
  // Without a path the only way back is a copy, so very large files are left out
  if (!path && f.size > EACH) return
  await tx('recent', 'readwrite', s => s.put({ id: path ?? `${f.name}:${f.size}`, name: d.name, size: d.bytes.length, pages: d.pages.length, when: Date.now(), thumb: undefined, path, bytes: path ? undefined : new Blob([d.bytes as BlobPart]) } satisfies Recent))
  const thumb = await thumbOf(d).catch(() => undefined)
  const all = await recents(), me = all.find(r => r.id === (path ?? `${f.name}:${f.size}`))
  if (me && thumb) await tx('recent', 'readwrite', s => s.put({ ...me, thumb }))
  let total = 0
  for (const [i, r] of all.entries()) { total += r.bytes?.size ?? 0; if (i >= KEEP || total > ALL) await tx('recent', 'readwrite', s => s.delete(r.id)) }
}
export async function reopen(r: Recent): Promise<File> {
  if (r.path) return platform.reopen(r.path)
  return new File([r.bytes!], r.name)
}
export const dropRecent = (id: string) => tx('recent', 'readwrite', s => s.delete(id))

/** The same file gets the same mark, wherever it is opened from. */
export async function fingerprint(b: Uint8Array) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', b as BufferSource))
  return [...h.subarray(0, 12)].map(x => x.toString(16).padStart(2, '0')).join('')
}
