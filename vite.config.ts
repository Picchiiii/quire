import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'

const csp: Plugin = {
  name: 'csp', apply: 'build',
  transformIndexHtml: () => [{ tag: 'meta', injectTo: 'head-prepend', attrs: { 'http-equiv': 'Content-Security-Policy', content: "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data: blob:; connect-src 'self' data: blob: https://quire-pdf.vercel.app https://vercel.com https://*.blob.vercel-storage.com" } }],
}
export default defineConfig({
  base: './',
  define: { __QUIRE_VERSION__: JSON.stringify(JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version) },
  plugins: [react(), csp],
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['mupdf'] },
  build: { rolldownOptions: { input: ['index.html', 'send.html'] }, target: 'esnext', chunkSizeWarningLimit: 4000 },
})
