// Same conversions with Office hidden, which is the path Android takes.
import { app, w, step, add, tool, clear, go, save, errors } from './app.mjs'
await app.evaluate(({ ipcMain }) => { ipcMain.removeHandler('office'); ipcMain.handle('office', () => ({ word: false, powerpoint: false, excel: false })) })
await w.reload(); await w.waitForSelector('.tools')
for (const [f, t] of [['w.docx', 'Word to PDF'], ['p.pptx', 'PowerPoint to PDF'], ['x.xlsx', 'Excel to PDF']]) { await clear(); await add(f); await step(t, async () => { await tool(t); await go(60000); return save() }) }
console.log('console errors:', errors.length ? errors : 'none'); await app.close()
