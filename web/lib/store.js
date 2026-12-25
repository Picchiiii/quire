// Private storage. On Vercel this is a private Blob store; without a token it is the .data folder, for development and tests.
import { del, get, head, list, put } from '@vercel/blob'
import { generateClientTokenFromReadWriteToken } from '@vercel/blob/client'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'

export const local = !process.env.BLOB_READ_WRITE_TOKEN && !process.env.VERCEL
const ROOT = path.join(process.cwd(), '.data')
const at = p => { const f = path.join(ROOT, p); if (!f.startsWith(ROOT + path.sep)) throw new Error('Bad path'); return f }
const tag = b => crypto.createHash('md5').update(b).digest('hex')
const P = { access: 'private' }
const stale = () => Object.assign(new Error('Changed meanwhile'), { stale: true })

/** One write at a time per file, so the folder version keeps the same promise as the Blob store's ETags. */
let queue = Promise.resolve()
const alone = fn => { const r = queue.then(fn); queue = r.catch(() => {}); return r }

export async function readJson(p) {
  if (local) { const b = await fs.readFile(at(p)).catch(() => null); return b && { data: JSON.parse(b), etag: tag(b) } }
  const r = await get(p, { ...P, useCache: false })
  // Files over about 1 KB arrive compressed, which adds W/ to the tag. Storage only accepts the plain one back
  return r?.stream ? { data: await new Response(r.stream).json(), etag: r.blob.etag.replace(/^W\//, '') } : null
}
/** Writes only if nobody else has since `etag`. Pass null to create a new file. */
export async function writeJson(p, data, etag) {
  const body = JSON.stringify(data)
  if (local) return alone(async () => {
    const now = await fs.readFile(at(p)).then(tag, () => null)
    if (now !== etag) throw stale()
    await fs.mkdir(path.dirname(at(p)), { recursive: true }); await fs.writeFile(at(p) + '~', body); await fs.rename(at(p) + '~', at(p))
  })
  try { await put(p, body, { ...P, contentType: 'application/json', addRandomSuffix: false, ...(etag ? { ifMatch: etag } : {}) }) } catch (e) {
    if (/precondition|already exists/i.test(`${e.constructor?.name} ${e.message}`)) throw stale()
    throw e
  }
}
export async function names(prefix) {
  if (local) return (await fs.readdir(at(prefix)).catch(() => [])).map(f => prefix + f)
  const out = []
  let cursor
  do { const r = await list({ prefix, cursor, limit: 1000 }); out.push(...r.blobs.map(b => b.pathname)); cursor = r.hasMore ? r.cursor : undefined } while (cursor)
  return out
}
export async function sizeOf(p) {
  try { return local ? (await fs.stat(at(p))).size : (await head(p)).size } catch { return null }
}
export async function stream(p) {
  if (local) return (await sizeOf(p)) === null ? null : Readable.toWeb(createReadStream(at(p)))
  return (await get(p, P))?.stream ?? null
}
export async function remove(paths) {
  const l = paths.filter(Boolean)
  if (!l.length) return
  if (local) for (const p of l) await fs.rm(at(p), { force: true })
  else await del(l)
}
/** A pass to upload one PDF to one path, so big files go straight to storage. */
export async function ticket(p, max, origin) {
  if (local) return { path: p, url: `${origin}/api/owner/dev-upload?path=${encodeURIComponent(p)}` }
  return { path: p, token: await generateClientTokenFromReadWriteToken({ pathname: p, maximumSizeInBytes: max, allowedContentTypes: ['application/pdf'], addRandomSuffix: false, validUntil: Date.now() + 30 * 60e3 }) }
}
export async function devWrite(p, bytes) { await fs.mkdir(path.dirname(at(p)), { recursive: true }); await fs.writeFile(at(p), bytes) }
