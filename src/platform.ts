// One small interface over the Windows shell, the Android shell and a plain browser.
export type OutFile = { name: string; bytes: Uint8Array }
export type Voice = { id: string; name: string; lang: string }
export type LinkTo = { origin: string; path: string; key: string }
export type Sheet = { w: number; h: number; margin: [number, number, number, number] } // points; top right bottom left
type Office = 'word' | 'powerpoint' | 'excel'

interface Desk {
  office(): Promise<Record<Office, boolean>>
  convert(bytes: Uint8Array, name: string, to: 'pdf' | 'docx'): Promise<Uint8Array>
  html(src: { html?: string; url?: string }, sheet: Sheet): Promise<Uint8Array>
  save(name: string, bytes: Uint8Array): Promise<string | null>
  saveAll(files: OutFile[]): Promise<string | null>
  reveal(path: string): void
  openPath(path: string): void
  theme(dark: boolean): void
  print(bytes: Uint8Array): Promise<void>
  onFiles(cb: (f: (OutFile & { path?: string })[]) => void): void
  opened(f: File): string
  reopen(path: string): Promise<OutFile & { path: string }>
  forget(): Promise<void>
  folder(): Promise<{ id: string; path: string } | null>
  folderList(id: string, deep: boolean): Promise<{ rel: string; size: number }[]>
  folderRead(id: string, rel: string): Promise<Uint8Array>
  folderOut(id: string, label: string): Promise<string>
  folderWrite(id: string, sub: string, name: string, bytes: Uint8Array): Promise<void>
  lan(): Promise<{ name: string; address: string }[]>
  linkStart(address: string): Promise<{ origin: string; path: string }>
  linkOffer(list: Uint8Array, files: { id: string; bytes: Uint8Array }[]): Promise<void>
  linkStop(): void
  onLink(file: (b: Uint8Array) => void, seen: () => void): () => void
  feed(): Promise<{ status: number; text: string }>
  update(url: string, sha256: string, size: number): Promise<string>
  onUpdateProgress(cb: (n: number) => void): () => void
}
interface Droid {
  begin(name: string): string
  chunk(id: string, b64: string): void
  finish(id: string, mode: 'save' | 'share' | 'open' | 'print' | 'temp'): string
  shareMany(ids: string): void
  openSaved(uri: string): void
  htmlToPdf(id: string, url: string, wPt: number, hPt: number, css: string, cb: string): void
  incoming(): string
  setDark(dark: boolean): void
  link(): string
  http(id: string, url: string, cb: string): void
  voices(cb: string): void
  say(text: string, voice: string, lang: string, rate: number, cb: string): void
  hush(): void
  visit(url: string): void
  shareText(text: string): void
  camera(cb: string): void
  appSettings(): void
  update(url: string, sha256: string, size: number, cb: string): void
}
declare global { interface Window { quireDesk?: Desk; QuireDroid?: Droid; quireIncoming?: () => void; quireBack?: () => boolean; quireLink?: () => void; quireCb?: Record<string, (ok: string, err: string) => void>; quireUpdateProgress?: (n: number) => void } }

const desk = window.quireDesk
const droid = window.QuireDroid
export { desk }
export const kind: 'windows' | 'android' | 'browser' = desk ? 'windows' : droid ? 'android' : 'browser'

export let office: Record<Office, boolean> = { word: false, powerpoint: false, excel: false }
export const ready = desk ? desk.office().then(o => { office = o }) : Promise.resolve()

const MIME: Record<string, string> = {
  pdf: 'application/pdf', jpg: 'image/jpeg', png: 'image/png', zip: 'application/zip', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}
export const mime = (name: string) => MIME[name.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream'

function b64(u: Uint8Array) {
  let s = ''
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000))
  return btoa(s)
}
async function push(f: OutFile) {
  const id = droid!.begin(f.name)
  const step = 3 * 256 * 1024
  for (let i = 0; i < f.bytes.length; i += step) {
    droid!.chunk(id, b64(f.bytes.subarray(i, i + step)))
    if (i % (step * 8) === 0) await new Promise(r => setTimeout(r))
  }
  return id
}
const check = (r: string) => { if (r.startsWith('!')) throw new Error(r.slice(1)); return r }

/** Saves and returns where it went, or null if the person cancelled. */
export async function save(files: OutFile[]): Promise<{ label: string; path: string } | null> {
  if (desk) {
    const p = files.length === 1 ? await desk.save(files[0].name, files[0].bytes) : await desk.saveAll(files)
    return p ? { label: p, path: p } : null
  }
  if (droid) {
    let uri = ''
    for (const f of files) uri = check(droid.finish(await push(f), 'save'))
    return { label: files.length === 1 ? 'Downloads/Quire/' + files[0].name : `${files.length} files in Downloads/Quire`, path: uri }
  }
  for (const f of files) {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([f.bytes as BlobPart], { type: mime(f.name) }))
    a.download = f.name
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 60000)
    await new Promise(r => setTimeout(r, 120))
  }
  return { label: 'your downloads', path: '' }
}
export const canShare = !!droid
export async function share(files: OutFile[]) {
  const ids = []
  for (const f of files) { const id = await push(f); check(droid!.finish(id, 'temp')); ids.push(id) }
  droid!.shareMany(ids.join(','))
}
/** Opens a web address in the person's own browser. */
export function visit(url: string) { if (droid) droid.visit(url); else window.open(url, '_blank', 'noopener') }
/** Asks the phone for the camera. Elsewhere the browser asks by itself. */
export const mayUseCamera = async () => !droid || (await ask(cb => droid.camera(cb), 600000)) === 'yes'
export const appSettings = () => droid?.appSettings()
export const shareText = (text: string) => droid?.shareText(text)
export function openSaved(path: string) { if (desk) desk.openPath(path); else droid?.openSaved(path) }
export function reveal(path: string) { desk?.reveal(path) }
export const canPrint = !!(desk || droid)
export async function print(f: OutFile) {
  if (desk) return desk.print(f.bytes)
  if (droid) check(droid.finish(await push(f), 'print'))
}

export const canOfficePdf = (ext: string) =>
  /^(docx?|rtf|odt)$/.test(ext) ? office.word : /^(pptx?|odp)$/.test(ext) ? office.powerpoint : /^(xlsx?|xlsm|ods)$/.test(ext) ? office.excel : false
export const officeConvert = (bytes: Uint8Array, name: string, to: 'pdf' | 'docx') => desk!.convert(bytes, name, to)

/** Lay out HTML (or a live page) with the system browser engine and print it to a vector PDF. */
export async function htmlToPdf(src: { html?: string; url?: string }, sheet: Sheet): Promise<Uint8Array> {
  if (desk) return desk.html(src, sheet)
  if (!droid) throw new Error('This conversion needs the Quire app for Windows or Android.')
  // Android's print engine can hang on margins set through its API, so they go in as CSS instead
  const css = `@page{margin:${sheet.margin.map(m => m + 'pt').join(' ')}}`
  const id = src.html ? await push({ name: 'page.html', bytes: new TextEncoder().encode(src.html.replace(/<head[^>]*>|<meta charset="utf-8">|$/i, m => `${m}<style>${css}</style>`)) }) : ''
  if (id) check(droid.finish(id, 'temp'))
  const url = await new Promise<string>((ok, no) => {
    const cb = 'c' + Math.random().toString(36).slice(2)
    window.quireCb = window.quireCb ?? {}
    const late = setTimeout(() => { delete window.quireCb![cb]; no(new Error('The conversion took too long. Try again, or split the document first.')) }, 90000)
    window.quireCb[cb] = (u, err) => { clearTimeout(late); delete window.quireCb![cb]; err ? no(new Error(err)) : ok(u) }
    droid.htmlToPdf(id, src.url ?? '', sheet.w, sheet.h, css, cb)
  })
  return new Uint8Array(await (await fetch(url)).arrayBuffer())
}

const paths = new WeakMap<File, string>()
const withPath = (f: File, p?: string) => { if (p) paths.set(f, p); return f }
/** Where a file lives on the laptop, when that is known. Phones never say. */
export const pathOf = (f: File) => paths.get(f) ?? (desk?.opened(f) || undefined)
export async function reopen(path: string) { const f = await desk!.reopen(path); return withPath(new File([f.bytes as BlobPart], f.name), f.path) }
export const forget = () => desk?.forget()

/** Calls the Android shell and waits for its answer. */
function ask(start: (cb: string) => void, limit = 0): Promise<string> {
  return new Promise((ok, no) => {
    const cb = 'c' + Math.random().toString(36).slice(2)
    window.quireCb = window.quireCb ?? {}
    const late = limit ? setTimeout(() => { delete window.quireCb![cb]; no(new Error('The other device stopped answering. Check that both are on the same Wi-Fi.')) }, limit) : undefined
    window.quireCb[cb] = (u, err) => { clearTimeout(late); delete window.quireCb![cb]; err ? no(new Error(err)) : ok(u) }
    start(cb)
  })
}

// ---- phone side of the Wi-Fi link ----
export async function linkGet(url: string): Promise<Uint8Array> { return new Uint8Array(await (await fetch(await ask(cb => droid!.http('', url, cb), 600000))).arrayBuffer()) }
export async function linkPost(url: string, bytes: Uint8Array) { const id = await push({ name: 'up.bin', bytes }); await ask(cb => droid!.http(id, url, cb), 600000) }
export function onLinkTo(cb: (l: LinkTo) => void) {
  if (!droid) return
  const take = () => { const s = droid.link(); if (s) cb(JSON.parse(s)) }
  window.quireLink = take
  take()
}

// ---- reading aloud, with the voices already on the device ----
export async function voices(): Promise<Voice[]> {
  if (droid) return JSON.parse(await ask(cb => droid.voices(cb), 15000))
  if (!('speechSynthesis' in window)) return []
  const get = () => speechSynthesis.getVoices().map(v => ({ id: v.voiceURI, name: v.name.replace(/^Microsoft | - .*$/g, ''), lang: v.lang }))
  if (!get().length) await new Promise<void>(ok => { speechSynthesis.addEventListener('voiceschanged', () => ok(), { once: true }); setTimeout(ok, 2000) })
  return get()
}
/** Resolves when the words have been spoken, or as soon as hush() is called. */
export function say(text: string, v: Voice, rate: number): Promise<unknown> {
  if (droid) return ask(cb => droid.say(text.slice(0, 3900), v.id, v.lang, rate, cb))
  return new Promise<void>((ok, no) => {
    const u = new SpeechSynthesisUtterance(text)
    u.voice = speechSynthesis.getVoices().find(x => x.voiceURI === v.id) ?? null
    u.lang = v.lang; u.rate = rate
    u.onend = () => ok()
    u.onerror = e => (/interrupted|canceled/.test(e.error) ? ok() : no(new Error('This voice stopped working. Choose another one.')))
    speechSynthesis.speak(u)
  })
}
export const hush = () => { if (droid) droid.hush(); else if ('speechSynthesis' in window) speechSynthesis.cancel() }

/** Files handed to Quire by the system: "Open with", share sheet, command line. */
export function onIncoming(cb: (f: File[]) => void) {
  desk?.onFiles(l => cb(l.map(f => withPath(new File([f.bytes as BlobPart], f.name), f.path))))
  if (droid) {
    const take = async () => {
      const list = JSON.parse(droid.incoming()) as { name: string; url: string }[]
      if (list.length) cb(await Promise.all(list.map(async i => new File([await (await fetch(i.url)).blob()], i.name))))
    }
    window.quireIncoming = take
    void take()
  }
}
export const setDark = (d: boolean) => { desk?.theme(d); droid?.setDark(d) }

// ---- updates ----
/** Reads the published update file. On Windows the shell reads it, so the checks can stand in for the website. */
export const getFeed: typeof fetch = desk ? async () => { const r = await desk.feed(); return new Response(r.text, { status: r.status }) } : (u, o) => fetch(u, o)
/** Only the apps can install a new version; a plain browser never offers one. */
export const canUpdate = !!(desk || droid)
/** Downloads the installer, checks its SHA-256 and opens it. Rejects with 'checksum' when the file isn't the published one. */
export async function installUpdate(r: { url: string; sha256: string; size: number }, progress: (n: number) => void) {
  if (desk) {
    const off = desk.onUpdateProgress(progress)
    try { await desk.update(r.url, r.sha256, r.size) } catch (e) { throw new Error(/checksum|too large/.test((e as Error).message) ? 'checksum' : 'network') } finally { off() }
    return
  }
  if (!droid) throw new Error('network')
  window.quireUpdateProgress = progress
  try { await ask(cb => droid.update(r.url, r.sha256, r.size, cb)) } catch (e) { throw new Error((e as Error).message === 'checksum' ? 'checksum' : 'network') } finally { delete window.quireUpdateProgress }
}
