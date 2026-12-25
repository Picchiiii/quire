// Draws the app icon and packs it as .png and .ico (PNG-in-ICO).
import { chromium } from 'playwright-core'
import { writeFileSync } from 'node:fs'
const svg = s => `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 64 64"><rect width="64" height="64" rx="13" fill="#0e5a4a"/><path d="M23 11 57 16 51 58 17 53Z" fill="#7fb3a4"/><path d="M13 13H36L49 26V54H13Z" fill="#fff"/><path d="M36 13 49 26H36Z" fill="#ffcb2e"/></svg>`
const b = await chromium.launch({ channel: 'msedge' }), p = await b.newPage()
const shot = async s => { await p.setViewportSize({ width: s, height: s }); await p.setContent(`<style>*{margin:0}svg{display:block}</style>${svg(s)}`); return p.screenshot({ omitBackground: true }) }
const sizes = [16, 24, 32, 48, 64, 128, 256], pngs = []
for (const s of sizes) pngs.push(await shot(s))
const head = Buffer.alloc(6 + 16 * sizes.length)
head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4)
let at = head.length
sizes.forEach((s, i) => { const o = 6 + i * 16; head[o] = head[o + 1] = s % 256; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(pngs[i].length, o + 8); head.writeUInt32LE(at, o + 12); at += pngs[i].length })
writeFileSync('electron/icon.ico', Buffer.concat([head, ...pngs])); writeFileSync('electron/icon.png', pngs.at(-1))
await b.close()
