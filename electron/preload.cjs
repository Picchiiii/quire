const { contextBridge, webUtils, ipcRenderer: ipc } = require('electron')
contextBridge.exposeInMainWorld('quireDesk', {
  office: () => ipc.invoke('office'),
  convert: (bytes, name, to) => ipc.invoke('convert', bytes, name, to).then(unwrap),
  html: (src, sheet) => ipc.invoke('html', src, sheet).then(unwrap),
  save: (name, bytes) => ipc.invoke('save', name, bytes).then(unwrap),
  saveAll: files => ipc.invoke('saveAll', files).then(unwrap),
  reveal: p => ipc.send('reveal', p),
  openPath: p => ipc.send('openPath', p),
  theme: dark => ipc.send('theme', !!dark),
  print: bytes => ipc.invoke('print', bytes).then(unwrap),
  opened: file => { const p = webUtils.getPathForFile(file); if (p) ipc.send('opened', p); return p },
  reopen: p => ipc.invoke('reopen', p).then(unwrap),
  forget: () => ipc.invoke('forget').then(unwrap),
  folder: () => ipc.invoke('folder').then(unwrap),
  folderList: (id, deep) => ipc.invoke('folderList', id, deep).then(unwrap),
  folderRead: (id, rel) => ipc.invoke('folderRead', id, rel).then(unwrap),
  folderOut: (id, label) => ipc.invoke('folderOut', id, label).then(unwrap),
  folderWrite: (id, sub, name, bytes) => ipc.invoke('folderWrite', id, sub, name, bytes).then(unwrap),
  lan: () => ipc.invoke('lan').then(unwrap),
  linkStart: address => ipc.invoke('linkStart', address).then(unwrap),
  linkOffer: (list, files) => ipc.invoke('linkOffer', list, files).then(unwrap),
  linkStop: () => ipc.send('linkStop'),
  onLink: (file, seen) => { const f = (_e, b) => file(b), s = () => seen(); ipc.on('linkFile', f); ipc.on('linkSeen', s); return () => { ipc.off('linkFile', f); ipc.off('linkSeen', s) } },
  onFiles: cb => { ipc.on('files', (_e, f) => cb(f)); ipc.send('ready') },
})
// Plain messages instead of Electron's "Error invoking remote method" wrapper
function unwrap(r) { if (r && r.error) throw new Error(r.error); return r.value }
