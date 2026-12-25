// The Wi-Fi link. Serves one unguessable address on one network card while the link screen is open.
// Everything that passes through is already encrypted by the page; the key is only ever in the QR code.
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const fs = require('node:fs')
const { randomBytes } = require('node:crypto')

const LIMIT = 600 * 1048576
const VIRTUAL = /vethernet|virtual|vmware|vbox|hyper-v|wsl|docker|vpn|tap|tun|wireguard|tailscale|zerotier|loopback|bluetooth/i
const priv = a => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a)
let server = null, state = null

/** Addresses a phone on the same Wi-Fi could reach, likeliest first. */
function addresses() {
  const out = []
  for (const [name, list] of Object.entries(os.networkInterfaces())) for (const i of list) if (i.family === 'IPv4' && !i.internal && priv(i.address)) out.push({ name, address: i.address, score: (VIRTUAL.test(name) ? 0 : 2) + (/wi-?fi|wlan|wireless/i.test(name) ? 2 : 0) + (i.address.startsWith('192.168.') ? 1 : 0) })
  return out.sort((a, b) => b.score - a.score).map(({ name, address }) => ({ name, address }))
}
function stop() { if (server) { server.close(); server.closeAllConnections() } server = null; state = null }

function start(address, root, onUpload, onSeen) {
  stop()
  if (!addresses().some(a => a.address === address)) throw new Error('This laptop isn\'t on that network any more. Check the Wi-Fi and try again.')
  const token = randomBytes(18).toString('base64url')
  const me = (state = { files: new Map(), list: Buffer.alloc(0), active: 0 })
  const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' }
  const s = (server = http.createServer((q, r) => {
    const end = (code, body = '', type = 'text/plain') => { r.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' }); r.end(body) }
    const u = q.url.split('?')[0]
    if (state !== me || !u.startsWith(`/${token}/`)) return end(404)
    const p = u.slice(token.length + 2)
    if (q.method === 'GET') {
      if (p === '') { onSeen(); return end(200, fs.readFileSync(path.join(root, 'send.html')), 'text/html; charset=utf-8') }
      if (/^assets\/[\w.-]+$/.test(p)) { const f = path.join(root, p), t = TYPES[path.extname(f)]; return t && fs.existsSync(f) ? end(200, fs.readFileSync(f), t) : end(404) }
      if (p === 'list') { onSeen(); return end(200, me.list, 'application/octet-stream') }
      if (p.startsWith('f/')) { const b = me.files.get(p.slice(2)); return b ? end(200, b, 'application/octet-stream') : end(404) }
      return end(404)
    }
    if (q.method !== 'POST' || p !== 'up') return end(405)
    if (+q.headers['content-length'] > LIMIT || me.active > 3) { end(413); return q.destroy() }
    const parts = []
    let n = 0
    me.active++
    q.on('data', b => { n += b.length; if (n > LIMIT) q.destroy(); else parts.push(b) })
    q.on('close', () => { me.active-- })
    q.on('end', () => { onUpload(Buffer.concat(parts)); end(200, 'ok') })
  }))
  s.requestTimeout = 600000
  return new Promise((ok, no) => { s.once('error', e => no(new Error('The link couldn\'t start. ' + e.message))); s.listen(0, address, () => ok({ origin: `http://${address}:${s.address().port}`, path: `/${token}/` })) })
}
function offer(list, files) { if (state) { state.list = Buffer.from(list); state.files = new Map(files.map(f => [f.id, Buffer.from(f.bytes)])) } }
module.exports = { addresses, start, stop, offer }
