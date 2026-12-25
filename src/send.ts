// The page a phone's browser opens after scanning the code. No app needed.
import './send.css'
import { type Listed, readKey, seal, unseal } from './wire'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const state = $('state'), ready = $('ready'), offers = $('offers'), sent = $('sent'), files = $<HTMLInputElement>('files')
const base = location.origin + location.pathname, secret = location.hash.slice(1)
const size = (b: number) => (b < 1048576 ? Math.ceil(b / 1024) + ' KB' : (b / 1048576).toFixed(1) + ' MB')
const row = (list: HTMLElement, name: string, note: string) => {
  const li = document.createElement('li'), s = document.createElement('span'), m = document.createElement('small')
  s.textContent = name; m.textContent = note; s.append(m); li.append(s); list.append(li)
  return { li, note: m }
}
const get = async (path: string) => { const r = await fetch(base + path, { cache: 'no-store' }); if (!r.ok) throw new Error(); return new Uint8Array(await r.arrayBuffer()) }

let key: Uint8Array, last = ''
async function refresh() {
  const { head } = unseal<Listed>(key, 'list', await get('list'))
  const now = JSON.stringify(head)
  if (now === last) return
  last = now
  offers.replaceChildren()
  if (!head.length) row(offers, 'Nothing here yet', 'Open a file in Quire on the laptop and it shows up here.')
  for (const f of head) {
    const { li, note } = row(offers, f.name, size(f.size)), b = document.createElement('button')
    b.textContent = 'Get'
    b.onclick = async () => {
      b.disabled = true; note.textContent = 'Getting it…'
      try {
        const { body } = unseal(key, 'down', await get('f/' + f.id)), a = document.createElement('a')
        a.href = URL.createObjectURL(new Blob([body as BlobPart], { type: /\.pdf$/i.test(f.name) ? 'application/pdf' : 'application/octet-stream' }))
        a.download = f.name; a.click()
        setTimeout(() => URL.revokeObjectURL(a.href), 60000)
        note.textContent = 'Saved to your downloads'
      } catch (e) { note.textContent = (e as Error).message || 'That didn\'t arrive. Try again.' }
      b.disabled = false
    }
    li.append(b)
  }
}
$('pick').onclick = () => files.click()
files.onchange = async () => {
  const list = [...(files.files ?? [])]
  files.value = ''
  for (const f of list) {
    const { note } = row(sent, f.name, 'Sending…')
    try {
      const r = await fetch(base + 'up', { method: 'POST', body: seal(key, 'up', { name: f.name }, new Uint8Array(await f.arrayBuffer())) as BodyInit })
      if (!r.ok) throw new Error()
      note.textContent = 'On your laptop'
    } catch { note.textContent = 'Not sent. Keep the link screen open on the laptop and try again.' }
  }
}
const poll = async () => {
  try { await refresh(); state.textContent = 'Connected to your laptop. Files go straight across your Wi-Fi, encrypted.'; ready.hidden = false } catch (e) { state.textContent = (e as Error).message || 'The laptop closed the link. Open “Phone and laptop” there and scan the new code.'; ready.hidden = true }
  setTimeout(poll, 3000)
}
try {
  key = readKey(secret)
  if (/Android/.test(navigator.userAgent)) { const a = $<HTMLAnchorElement>('app'); a.href = `intent://${location.host}${location.pathname}#Intent;scheme=quire;package=app.quire;S.key=${secret};end`; a.hidden = false }
  void poll()
} catch (e) { state.textContent = (e as Error).message }
