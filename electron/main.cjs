const { app, BrowserWindow, ipcMain, dialog, shell, protocol, net, session } = require('electron')
const path = require('node:path')
const fs = require('node:fs/promises')
const os = require('node:os')
const { execFile, spawn } = require('node:child_process')
const { pathToFileURL } = require('node:url')
const link = require('./link.cjs')
const update = require('./update.cjs')

const ROOT = path.join(__dirname, '..', 'dist')
const EXT = /\.(pdf|docx?|pptx?|xlsx?|jpe?g|png|webp|epub|xps|cbz|svg)$/i
let win, uiReady = false
const pending = []

if (process.env.QUIRE_TEST) app.setPath('userData', path.join(os.tmpdir(), 'quire-test-' + process.pid)) // tests never touch the real profile
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }])
if (!process.env.QUIRE_TEST && !app.requestSingleInstanceLock()) app.quit()

// Files the person opened before. Only these can be reopened by path.
const memo = () => path.join(app.getPath('userData'), 'opened.json')
let opened = null
async function allowed() { if (!opened) try { opened = JSON.parse(await fs.readFile(memo(), 'utf8')) } catch { opened = [] } return opened }
async function allow(p) { const l = (await allowed()).filter(x => x !== p); opened = [p, ...l].slice(0, 60); await fs.writeFile(memo(), JSON.stringify(opened)).catch(() => {}) }

async function deliver(paths) {
  const files = []
  for (const p of paths) try { files.push({ name: path.basename(p), path: p, bytes: await fs.readFile(p) }); await allow(p) } catch { /* moved or deleted */ }
  if (!files.length) return
  if (uiReady) win.webContents.send('files', files)
  else pending.push(...files)
}
const fromArgs = a => a.slice(1).filter(x => EXT.test(x) && path.isAbsolute(x))
app.on('second-instance', (_e, argv) => { if (win) { if (win.isMinimized()) win.restore(); win.focus() } deliver(fromArgs(argv)) })

app.whenReady().then(() => {
  protocol.handle('app', req => {
    const rel = decodeURIComponent(new URL(req.url).pathname)
    const file = path.normalize(path.join(ROOT, rel === '/' ? 'index.html' : rel))
    if (!file.startsWith(ROOT + path.sep)) return new Response('', { status: 403 })
    return net.fetch(pathToFileURL(file).toString())
  })
  win = new BrowserWindow({
    width: 1320, height: 860, minWidth: 380, minHeight: 560, title: 'Quire', autoHideMenuBar: true, backgroundColor: '#0E5A4A',
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: '#10261f', height: 47 },
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  })
  win.setMenu(null)
  win.webContents.on('will-navigate', e => e.preventDefault())
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' } })
  win.webContents.on('before-input-event', (_e, i) => { if (i.key === 'F12' && i.type === 'keyDown' && !app.isPackaged) win.webContents.toggleDevTools() })
  win.webContents.session.setPermissionRequestHandler((_w, perm, cb) => cb(perm === 'media'))
  win.loadURL('app://quire/')
  deliver(fromArgs(process.argv))
})
app.on('window-all-closed', () => { link.stop(); app.quit() })
ipcMain.on('theme', (_e, dark) => win.setTitleBarOverlay({ color: '#00000000', symbolColor: dark ? '#e8f0ec' : '#10261f', height: 47 }))
ipcMain.on('ready', () => { uiReady = true; if (pending.length) win.webContents.send('files', pending.splice(0)) })

const handle = (ch, fn) => ipcMain.handle(ch, async (_e, ...a) => {
  try { return { value: await fn(...a) } } catch (e) { return { error: e.message || String(e) } }
})
const tempDir = () => fs.mkdtemp(path.join(os.tmpdir(), 'quire-'))
const safe = n => path.basename(n).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')

ipcMain.handle('office', () => new Promise(ok => {
  const has = k => new Promise(r => execFile('reg', ['query', `HKCR\\${k}\\CLSID`], { windowsHide: true }, e => r(!e)))
  Promise.all(['Word.Application', 'PowerPoint.Application', 'Excel.Application'].map(has)).then(([word, powerpoint, excel]) => ok({ word, powerpoint, excel }))
}))

/** Process ids of Office apps started by automation, never ones the user opened. */
const automated = image => new Promise(ok => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Get-CimInstance Win32_Process -Filter "Name='${image}.EXE'" | Where-Object CommandLine -match 'automation|embedding' | ForEach-Object ProcessId`],
  { windowsHide: true, timeout: 15000 }, (_e, out) => ok((out || '').split(/\s+/).filter(Boolean).map(Number))))

const APPS = [['word', /\.(docx?|rtf|odt|pdf)$/i], ['powerpoint', /\.(pptx?|odp)$/i], ['excel', /\.(xlsx?|xlsm|ods)$/i]]
handle('convert', async (bytes, name, to) => {
  const kind = APPS.find(([, re]) => re.test(name))?.[0]
  if (!kind || !['pdf', 'docx'].includes(to)) throw new Error('Office can\'t open this kind of file.')
  const dir = await tempDir()
  try {
    const input = path.join(dir, 'in' + path.extname(safe(name))), out = path.join(dir, 'out.' + to)
    await fs.writeFile(input, bytes)
    const script = path.join(__dirname, 'office.ps1').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep)
    const image = { word: 'WINWORD', powerpoint: 'POWERPNT', excel: 'EXCEL' }[kind]
    const before = await automated(image)
    // Word asks before opening a PDF, so leave time to answer. Nobody there? Give up and let Quire convert it.
    const limit = to === 'docx' ? 90000 : 180000
    await new Promise((ok, no) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-App', kind, '-In', input, '-Out', out, '-To', to],
      { windowsHide: true, timeout: limit }, async (e, _o, err) => {
        if (e?.killed) for (const pid of await automated(image)) if (!before.includes(pid)) try { process.kill(pid) } catch { /* already gone */ }
        e ? no(new Error(e.killed ? 'Office took too long. Close any open Office dialogs and try again.' : 'Office couldn\'t convert this file. ' + (err || '').trim())) : ok()
      }))
    return await fs.readFile(out)
  } finally { await fs.rm(dir, { recursive: true, force: true }).catch(() => {}) }
})

handle('html', async (src, sheet) => {
  const local = !src.url
  if (!local && !/^https?:\/\//i.test(src.url)) throw new Error('Enter a full web address starting with https://')
  const dir = await tempDir()
  const part = 'print-' + path.basename(dir)
  const ses = session.fromPartition(part)
  // Converted documents never reach the network
  if (local) ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: /^(https?|wss?|ftp):/i.test(d.url) }))
  ses.setPermissionRequestHandler((_w, _p, cb) => cb(false))
  const w = new BrowserWindow({ show: false, width: Math.round(sheet.w * 4 / 3), height: 1100, webPreferences: { partition: part, javascript: !local, sandbox: true, contextIsolation: true } })
  try {
    if (local) { const f = path.join(dir, 'page.html'); await fs.writeFile(f, src.html); await w.loadFile(f) }
    else { await w.loadURL(src.url).catch(() => { throw new Error('That page didn\'t load. Check the address and your connection.') }); await new Promise(r => setTimeout(r, 1500)) }
    const [top, right, bottom, left] = sheet.margin.map(x => x / 72)
    return await w.webContents.printToPDF({ printBackground: true, pageSize: { width: sheet.w / 72, height: sheet.h / 72 }, margins: { top, right, bottom, left }, preferCSSPageSize: false, generateTaggedPDF: true })
  } finally { w.destroy(); await fs.rm(dir, { recursive: true, force: true }).catch(() => {}) }
})

/** Never overwrites something already in the folder. */
async function writeNew(dir, file, bytes) {
  const { name, ext } = path.parse(safe(file))
  for (let i = 0; ; i++) try { return await fs.writeFile(path.join(dir, name + (i ? ` (${i})` : '') + ext), bytes, { flag: 'wx' }) } catch (e) { if (e.code !== 'EEXIST') throw e }
}
handle('save', async (name, bytes) => {
  const ext = path.extname(name).slice(1)
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('downloads'), safe(name)), filters: [{ name: ext.toUpperCase(), extensions: [ext] }] })
  if (r.canceled) return null
  await fs.writeFile(r.filePath, bytes)
  return r.filePath
})
handle('saveAll', async files => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose a folder', defaultPath: app.getPath('downloads'), properties: ['openDirectory', 'createDirectory'], buttonLabel: 'Save here' })
  if (r.canceled) return null
  for (const f of files) await writeNew(r.filePaths[0], f.name, f.bytes)
  return r.filePaths[0]
})
// ---- recent files ----
ipcMain.on('opened', (_e, p) => { if (typeof p === 'string' && path.isAbsolute(p) && EXT.test(p)) allow(p) })
handle('reopen', async p => {
  if (!(await allowed()).includes(p)) throw new Error('Open this file once more from its folder.')
  try { return { name: path.basename(p), path: p, bytes: await fs.readFile(p) } } catch { throw new Error(`${path.basename(p)} isn't where it was. It may have been moved, renamed or deleted.`) }
})
handle('forget', async () => { opened = []; await fs.rm(memo(), { force: true }) })

// ---- folder batch: reads only inside folders picked in the dialog, writes only into a new folder it makes there ----
const folders = new Map()
const inside = (dir, rel) => { const f = path.resolve(dir, rel); if (!f.startsWith(path.resolve(dir) + path.sep) && path.resolve(dir) !== path.dirname(f)) throw new Error('That file is outside the folder.'); return f }
async function listPdfs(dir, deep) {
  const out = []
  const walk = async (d, depth) => {
    for (const e of await fs.readdir(d, { withFileTypes: true }).catch(() => [])) {
      if (out.length >= 5000) return
      const f = path.join(d, e.name)
      if (e.isDirectory()) { if (deep && depth < 8 && !e.name.startsWith('.') && !e.name.startsWith('Quire ')) await walk(f, depth + 1) }
      else if (e.isFile() && /\.pdf$/i.test(e.name)) out.push({ rel: path.relative(dir, f), size: (await fs.stat(f)).size })
    }
  }
  await walk(dir, 0)
  return out.sort((a, b) => a.rel.localeCompare(b.rel, undefined, { numeric: true }))
}
handle('folder', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose a folder of PDFs', properties: ['openDirectory'], buttonLabel: 'Use this folder' })
  if (r.canceled) return null
  const id = 'f' + (folders.size + 1)
  folders.set(id, { dir: r.filePaths[0] })
  return { id, path: r.filePaths[0] }
})
const picked = id => { const f = folders.get(id); if (!f) throw new Error('Choose the folder again.'); return f }
handle('folderList', (id, deep) => listPdfs(picked(id).dir, !!deep))
handle('folderRead', (id, rel) => fs.readFile(inside(picked(id).dir, rel)))
handle('folderOut', async (id, label) => {
  const f = picked(id), base = path.join(f.dir, 'Quire ' + safe(label))
  for (let i = 1; ; i++) try { f.out = i > 1 ? `${base} ${i}` : base; await fs.mkdir(f.out); return f.out } catch (e) { if (e.code !== 'EEXIST') throw e }
})
handle('folderWrite', async (id, sub, name, bytes) => {
  const f = picked(id)
  if (!f.out) throw new Error('There is no results folder yet.')
  const dir = sub ? inside(f.out, sub) : f.out
  await fs.mkdir(dir, { recursive: true })
  await writeNew(dir, name, bytes)
})

// ---- Wi-Fi link ----
handle('lan', () => link.addresses())
handle('linkStart', address => link.start(address, ROOT, b => win.webContents.send('linkFile', b), () => win.webContents.send('linkSeen')))
handle('linkOffer', (list, files) => link.offer(list, files))
ipcMain.on('linkStop', () => link.stop())

const known = p => typeof p === 'string' && path.isAbsolute(p) && !/\.(exe|bat|cmd|ps1|lnk|vbs|js|msi|scr|com)$/i.test(p)
ipcMain.on('reveal', (_e, p) => known(p) && shell.showItemInFolder(p))
ipcMain.on('openPath', (_e, p) => known(p) && shell.openPath(p))
handle('print', async bytes => {
  // Chromium's own PDF viewer prints vectors at full printer resolution
  const f = path.join(await tempDir(), 'print.pdf')
  await fs.writeFile(f, bytes)
  const w = new BrowserWindow({ width: 900, height: 1000, title: 'Print', autoHideMenuBar: true, webPreferences: { plugins: true, sandbox: true } })
  await w.loadURL(pathToFileURL(f).toString())
  w.on('closed', () => fs.rm(path.dirname(f), { recursive: true, force: true }).catch(() => {}))
})

// ---- updates: only an installer whose SHA-256 matches the published one is ever started ----
// The update file is read here rather than in the page, so the checks can serve their own: QUIRE_UPDATE_FEED is a local
// address, and without it test runs never ask the live site unless QUIRE_LIVE_UPDATE is set
const FEED = 'https://quire-pdf.vercel.app/update/windows.json'
handle('feed', async () => {
  const local = process.env.QUIRE_TEST && process.env.QUIRE_UPDATE_FEED
  if (process.env.QUIRE_TEST && !local && !process.env.QUIRE_LIVE_UPDATE) return { status: 404, text: '' }
  const r = await net.fetch(local ? local + '/update/windows.json' : FEED, { cache: 'no-store', signal: AbortSignal.timeout(12000) })
  return { status: r.status, text: await r.text() }
})
handle('update', async (url, sha256, size) => {
  const u = new URL(url)
  if (u.protocol !== 'https:' || !/\.exe$/i.test(u.pathname)) throw new Error('That isn\'t a Quire installer.')
  const dir = path.join(app.getPath('temp'), 'quire-update')
  await fs.rm(dir, { recursive: true, force: true })
  await fs.mkdir(dir, { recursive: true })
  const dest = await update.download({ url, sha256, size, dest: path.join(dir, 'Quire-Setup.exe'), get: (a, o) => net.fetch(a, o), progress: n => win.webContents.send('updateProgress', n) })
  if (process.env.QUIRE_TEST) return dest // the checks look at the file instead of installing it
  spawn(dest, [], { detached: true, stdio: 'ignore', windowsHide: false }).unref()
  setTimeout(() => app.quit(), 500) // the installer replaces Quire's files, so Quire steps aside
  return dest
})
