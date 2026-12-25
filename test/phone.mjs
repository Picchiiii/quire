// Phone-sized screenshots of the shipped build.
import { app, w, step, shot, add, tool, clear, go } from './app.mjs'
await app.evaluate(({ BrowserWindow }) => { const b = BrowserWindow.getAllWindows()[0]; b.setMinimumSize(300, 400); b.setContentSize(412, 860) })
await w.waitForTimeout(300); await shot('m1-empty'); await add('doc.pdf', 'table.pdf'); await w.waitForTimeout(500); await shot('m2-files')
await clear(); await add('doc.pdf')
for (const [n, t] of [['m3-organise', 'Organise'], ['m4-edit', 'Edit PDF'], ['m5-watermark', 'Watermark'], ['m6-compress', 'Compress']]) await step(n, async () => { await tool(t); await w.waitForTimeout(500); await shot(n) })
await step('m7-done', async () => { await go(); await w.waitForTimeout(400); await shot('m7-done') })
await app.close()
