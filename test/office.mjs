// Office conversions through the real app, plus the built-in fallbacks the phone uses.
import { app, w, step, add, tool, clear, go, save, errors } from './app.mjs'
for (const [f, t] of [['w.docx', 'Word to PDF'], ['p.pptx', 'PowerPoint to PDF'], ['x.xlsx', 'Excel to PDF']]) { await clear(); await add(f); await step(t, async () => { await tool(t); await go(90000); return save() }) }
await clear(); await add('table.pdf')
await step('PDF to Word with Word', async () => { await tool('PDF to Word'); await go(90000); return save() })
console.log('console errors:', errors.length ? errors : 'none'); await app.close()
