import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDown, ArrowUp, FileStack, Plus, Trash2 } from 'lucide-react'
import { type Flow, LINKS, ends, flows, newFlow, newStep, runSteps, saveFlows, toolOf } from '../flow'
import type { Doc } from '../store'
import { HUE, type Tool, type Vals } from '../tools'
import { Options } from './Options'
import type { JobRef } from './job'

/** The settings that differ from the usual ones, in words. */
function gist(t: Tool, v: Vals) {
  const said = (t.opts ?? []).filter(o => (!o.when || o.when(v)) && o.type !== 'password').flatMap(o => {
    const x = v[o.key]
    if (o.type === 'choice') return [o.items.find(i => i[0] === x)?.[1] ?? '']
    if (o.type === 'multi') return [o.items.filter(i => x.includes(i[0])).map(i => i[1]).join(' and ')]
    if (x === o.def || o.type === 'image' || o.type === 'position' || o.type === 'color' || o.type === 'cert') return []
    if (o.type === 'toggle') return x ? [o.label.toLowerCase()] : []
    return [`${o.label.toLowerCase()} ${x}${'unit' in o && o.unit ? (/[%°]/.test(o.unit) ? '' : ' ') + o.unit : ''}`]
  }).filter(Boolean)
  return said.slice(0, 3).join(', ') || t.hint
}
export function FlowSpace({ docs, panel, job, start, saved }: { docs: Doc[]; panel: HTMLElement | null; job: JobRef; start: string | null; saved: (l: Flow[]) => void }) {
  const [all, setAll] = useState<Flow[] | null>(null), [id, setId] = useState(start), [sel, setSel] = useState<string | null>(null), [adding, setAdding] = useState(false)
  const name = useRef<HTMLInputElement>(null)
  useEffect(() => { void flows().then(l => { setAll(l); setId(i => (l.some(f => f.id === i) ? i : l[0]?.id ?? null)) }) }, [])
  const flow = all?.find(f => f.id === id) ?? null, step = flow?.steps.find(s => s.key === sel)
  const put = (l: Flow[]) => { setAll(l); saved(l); void saveFlows(l) }
  const edit = (f: Partial<Flow>) => put(all!.map(x => (x.id === flow!.id ? { ...x, ...f } : x)))
  const last = flow?.steps[flow.steps.length - 1], closed = !!last && ends(toolOf(last.tool))
  const shift = (i: number, d: number) => { const n = [...flow!.steps], [x] = n.splice(i, 1); n.splice(i + d, 0, x); edit({ steps: n }) }
  const stuck = (i: number, d: number) => !flow!.steps[i + d] || ends(toolOf(flow!.steps[i].tool)) || ends(toolOf(flow!.steps[i + d].tool))
  job.current = { run: async at => { if (!flow) throw new Error('Make a workflow first.'); return runSteps(docs, flow.steps, flow.name.trim().toLowerCase() || 'workflow', at) } }
  const secret = flow?.steps.filter(s => toolOf(s.tool).opts?.some(o => o.type === 'password')) ?? []
  return <>
    {panel && createPortal(<>
      <div className="chips" role="group" aria-label="Your workflows">{all?.map(f => <button key={f.id} aria-pressed={f.id === id} onClick={() => { setId(f.id); setSel(null); setAdding(false) }}>{f.name || 'Untitled'}</button>)}<button onClick={() => { const f = newFlow(); put([...(all ?? []), f]); setId(f.id); setAdding(true); setSel(null); setTimeout(() => name.current?.select(), 60) }}><Plus /> New</button></div>
      {flow && !step && !adding && <><div className="opt"><label htmlFor="flow-name">Name</label><input id="flow-name" ref={name} value={flow.name} onChange={e => edit({ name: e.target.value })} /></div>
        <p className="tip">{flow.steps.length ? 'Tap a step to change its settings. Changes are saved as you make them.' : 'Add the first step to get going.'}</p>
        {secret.length > 0 && <p className="tip">Passwords aren't saved. Tap “{toolOf(secret[0].tool).name}” to type one before you run this.</p>}
        <button className="ghost danger" onClick={() => { const l = all!.filter(f => f.id !== flow.id); put(l); setId(l[0]?.id ?? null) }}><Trash2 /> Delete this workflow</button></>}
      {step && <><h2 className="sub">{toolOf(step.tool).name}</h2>{toolOf(step.tool).opts?.length ? <Options opts={toolOf(step.tool).opts!} v={step.v} set={(k, x) => edit({ steps: flow!.steps.map(s => (s.key === step.key ? { ...s, v: { ...s.v, [k]: x } } : s)) })} /> : <p className="tip">This step has no settings.</p>}<button className="ghost" onClick={() => setSel(null)}>Done with this step</button></>}
      {adding && flow && <><h2 className="sub">Add a step</h2><ul className="picklist">{LINKS.map(t => <li key={t.id} data-hue={HUE[t.group]}><button onClick={() => { const s = newStep(t.id); edit({ steps: [...flow.steps, s] }); setAdding(false); setSel(t.opts?.length ? s.key : null) }}><i className="tile"><t.icon /></i><span><b>{t.name}</b><small>{t.hint}</small></span></button></li>)}</ul></>}
    </>, panel)}
    <div className="scroll"><ol className="chain">
      <li className="ends"><FileStack /><span>{docs.length ? docs.length === 1 ? docs[0].name : `${docs.length} files` : 'Your files'}</span></li>
      {flow?.steps.map((s, i) => { const t = toolOf(s.tool); return <li key={s.key} data-hue={HUE[t.group]} className={'link' + (s.key === sel ? ' on' : '')}>
        <button className="link-main" onClick={() => { setSel(s.key === sel ? null : s.key); setAdding(false) }} aria-pressed={s.key === sel}><i className="tile"><t.icon /></i><span><b>{t.name}</b><small>{gist(t, s.v)}</small></span></button>
        <span className="link-acts"><button title="Move up" disabled={stuck(i, -1)} onClick={() => shift(i, -1)}><ArrowUp /></button><button title="Move down" disabled={stuck(i, 1)} onClick={() => shift(i, 1)}><ArrowDown /></button><button title="Remove step" onClick={() => { edit({ steps: flow.steps.filter(x => x.key !== s.key) }); setSel(null) }}><Trash2 /></button></span></li> })}
      {flow && (closed ? <li className="ends"><span>{toolOf(last!.tool).name} finishes the chain</span></li> : <li><button className="link-add" aria-pressed={adding} onClick={() => { setAdding(!adding); setSel(null) }}><Plus /> Add a step</button></li>)}
    </ol></div>
  </>
}
