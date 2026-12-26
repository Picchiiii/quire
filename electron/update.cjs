// Downloads a new installer and keeps it only if its SHA-256 matches the published one.
const crypto = require('node:crypto')
const fs = require('node:fs/promises')

const hex = /^[0-9a-f]{64}$/

/** One try. Writes the file to dest and returns dest, or throws. A wrong checksum leaves nothing behind. */
async function once({ url, sha256, size, dest, get = fetch, progress = () => {} }) {
  if (!hex.test(String(sha256).toLowerCase())) throw new Error('bad checksum')
  if (!Number.isSafeInteger(size) || size <= 0) throw new Error('bad size')
  const r = await get(url, { redirect: 'follow' })
  if (!r.ok || !r.body) throw new Error('status ' + r.status)
  const hash = crypto.createHash('sha256'), out = await fs.open(dest, 'w')
  let got = 0, last = 0
  try {
    for await (const chunk of r.body) {
      got += chunk.length
      if (got > size) throw new Error('too large')
      hash.update(chunk)
      await out.write(chunk)
      if (got - last > size / 100) { last = got; progress(got / size) }
    }
  } catch (e) { await out.close(); await fs.rm(dest, { force: true }); throw e }
  await out.close()
  if (got < size) { await fs.rm(dest, { force: true }); throw new Error('dropped') } // the connection ended early
  if (got !== size || hash.digest('hex') !== sha256.toLowerCase()) { await fs.rm(dest, { force: true }); throw new Error('checksum') }
  progress(1)
  return dest
}
/** A dropped connection is tried once more by itself. A wrong size or checksum is never retried: that file is not the published one. */
async function download(o) {
  try { return await once(o) } catch (e) { if (/checksum|too large|bad /.test(e.message)) throw e; return once(o) }
}
module.exports = { download }
