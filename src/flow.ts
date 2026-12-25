// Workflows: a saved chain of tools. One runner serves workflows and the folder batch.
import { engine } from './engine/client'
import { getKv, setKv } from './shelf'
import { type Doc, type Out, load, stem } from './store'
import { TOOLS, type Tool, type Vals, defaults, toPdf } from './tools'

export type Step = { key: string; tool: string; v: Vals }
export type Flow = { id: string; name: string; steps: Step[] }

/** Tools that need no hand on the page can go in a chain. */
export const LINKS = TOOLS.filter(t => t.run && t.accept === 'pdf' && (!t.space || t.space === 'preview') && t.id !== 'meta')
export const toolOf = (id: string) => TOOLS.find(t => t.id === id)!
/** These give something other than a PDF, so nothing can follow them. */
export const ends = (t: Tool) => t.group === 'Get out of PDF'
export const newStep = (tool: string, v: Vals = {}): Step => ({ key: Math.random().toString(36).slice(2), tool, v: { ...defaults(toolOf(tool)), ...v } })
export const newFlow = (name = 'New workflow'): Flow => ({ id: Math.random().toString(36).slice(2), name, steps: [] })

const starter = (): Flow[] => [{ id: 'starter', name: 'Merge, shrink and number', steps: [newStep('merge'), newStep('compress', { level: 'balanced' }), newStep('numbers')] }]
export const flows = async (): Promise<Flow[]> => {
  const l = await getKv<Flow[]>('flows')
  // Drop steps whose tool no longer exists
  return l ? l.map(f => ({ ...f, steps: f.steps.filter(s => LINKS.some(t => t.id === s.tool)).map(s => ({ ...s, v: { ...defaults(toolOf(s.tool)), ...s.v } })) })) : starter()
}
/** Passwords are asked for each time, never stored. */
export const saveFlows = (l: Flow[]) => setKv('flows', l.map(f => ({ ...f, steps: f.steps.map(s => ({ ...s, v: Object.fromEntries(Object.entries(s.v).filter(([k]) => !['password', 'cert'].includes(toolOf(s.tool).opts?.find(o => o.key === k)?.type ?? ''))) })) })))

export async function runSteps(docs: Doc[], steps: Pick<Step, 'tool' | 'v'>[], label: string, step: (n: number) => void): Promise<Out[]> {
  if (!steps.length) throw new Error('Add at least one step first.')
  const mine: string[] = [], from = docs.reduce((n, d) => n + d.bytes.length, 0)
  const own = async (o: Out, name: string, password?: string) => { const d = await load(name, o.bytes, o.password ?? password); mine.push(d.id); return d }
  try {
    let cur: Doc[] = []
    for (const d of docs) cur.push(d.kind === 'pdf' ? d : await own({ name: '', bytes: (await toPdf(d)).bytes }, stem(d.name) + '.pdf'))
    let outs: Out[] = []
    for (const [i, s] of steps.entries()) {
      const t = toolOf(s.tool), at = (n: number) => step((i + n) / steps.length)
      const last = i === steps.length - 1
      if (t.id === 'merge' && cur.length < 2) outs = cur.map(d => ({ name: d.name, bytes: d.bytes, password: d.password }))
      else try { outs = await t.run!({ docs: cur, v: s.v, step: at, items: [], picked: [] }) } catch (e) { throw new Error(steps.length > 1 ? `Step ${i + 1}, ${t.name}: ${(e as Error).message}` : (e as Error).message) }
      at(1)
      const paired = outs.length === cur.length && t.id !== 'split'
      if (last) {
        // Name the result after the original and the workflow, not after every step on the way
        if (paired || t.id === 'merge') outs = outs.map((o, k) => ({ ...o, name: `${stem(cur[k].name)}${steps.length > 1 ? ' ' + label : o.name.slice(stem(cur[k].name).length).replace(/\.[^.]+$/, '')}${o.name.match(/\.[^.]+$/)?.[0] ?? ''}` }))
        return outs.map(o => ({ ...o, note: steps.length > 1 ? undefined : o.note, from: outs.length === 1 && /\.pdf$/.test(o.name) ? from : o.from }))
      }
      const next: Doc[] = []
      for (const [k, o] of outs.entries()) next.push(await own(o, paired ? cur[k].name : t.id === 'merge' ? cur[0].name : o.name, cur[0].password))
      cur = next
    }
    return outs
  } finally { mine.forEach(id => void engine.close(id)) }
}
