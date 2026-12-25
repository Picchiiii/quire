import { useRef } from 'react'
import type { Opt, Vals } from '../tools'
import { CertField } from './Cert'

export function Options({ opts, v, set }: { opts: Opt[]; v: Vals; set: (k: string, x: unknown) => void }) {
  return <>{opts.filter(o => !o.when || o.when(v)).map(o => <Field key={o.key} o={o} x={v[o.key]} set={x => set(o.key, x)} />)}</>
}

const SPOTS: [string, string][] = [['tl', 'Top left'], ['tc', 'Top centre'], ['tr', 'Top right'], ['ml', 'Middle left'], ['mc', 'Middle'], ['mr', 'Middle right'], ['bl', 'Bottom left'], ['bc', 'Bottom centre'], ['br', 'Bottom right']]

export function Field({ o, x, set }: { o: Opt; x: any; set: (x: any) => void }) {
  const pick = useRef<HTMLInputElement>(null)
  const id = 'opt-' + o.key
  const help = o.help && <small id={id + '-h'}>{o.help}</small>
  if (o.type === 'toggle') return <label className="opt switch"><span>{o.label}{help}</span><input type="checkbox" role="switch" checked={!!x} onChange={e => set(e.target.checked)} /></label>
  if (o.type === 'choice') return (
    <fieldset className={'opt ' + (o.look === 'cards' ? 'cards' : 'seg')}>
      <legend>{o.label}</legend>
      <div>{o.items.map(([k, l, hint]) => <label key={k} className={x === k ? 'on' : ''}><input type="radio" name={id} checked={x === k} onChange={() => set(k)} /><span>{l}{hint && <small>{hint}</small>}</span></label>)}</div>
      {help}
    </fieldset>
  )
  if (o.type === 'multi') {
    const on: string[] = Array.isArray(x) ? x : String(x).split('+')
    return <fieldset className="opt"><legend>{o.label}</legend><div className="chips">{o.items.map(([k, l]) => <button type="button" key={k} aria-pressed={on.includes(k)} onClick={() => set(on.includes(k) ? on.filter(i => i !== k) : [...on, k])}>{l}</button>)}</div>{help}</fieldset>
  }
  if (o.type === 'cert') return <CertField x={x} set={set} />
  if (o.type === 'position') return (
    <fieldset className="opt spots"><legend>{o.label}</legend><div>{SPOTS.map(([k, l]) => <button type="button" key={k} aria-label={l} aria-pressed={x === k} onClick={() => set(k)} />)}</div></fieldset>
  )
  if (o.type === 'range') return (
    <div className="opt range"><label htmlFor={id}>{o.label}<output>{x}{o.unit === '%' || o.unit === '°' ? o.unit : ' ' + (o.unit ?? '')}</output></label><input id={id} type="range" min={o.min} max={o.max} step={o.step ?? 1} value={x} onChange={e => set(+e.target.value)} />{help}</div>
  )
  if (o.type === 'number') return (
    <div className="opt"><label htmlFor={id}>{o.label}</label><span className="unit"><input id={id} type="number" min={o.min} max={o.max} step={o.step ?? 1} value={x} onChange={e => set(e.target.value === '' ? '' : +e.target.value)} onBlur={() => set(Math.min(o.max, Math.max(o.min, +x || o.min)))} />{o.unit}</span>{help}</div>
  )
  if (o.type === 'color') return <label className="opt switch"><span>{o.label}</span><input type="color" value={x} onChange={e => set(e.target.value)} /></label>
  if (o.type === 'image') return (
    <div className="opt"><span>{o.label}</span><button type="button" className="ghost" onClick={() => pick.current?.click()}>{x ? 'Change image' : 'Choose image'}</button>
      <input ref={pick} hidden type="file" accept="image/*" onChange={async e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) set(await pngOf(f)) }} />{help}</div>
  )
  return <div className="opt"><label htmlFor={id}>{o.label}</label><input id={id} type={o.type} value={x} placeholder={'placeholder' in o ? o.placeholder : ''} autoComplete="off" spellCheck={false} aria-describedby={o.help ? id + '-h' : undefined} onChange={e => set(e.target.value)} />{help}</div>
}

/** Any image, upright, as PNG bytes with its size. */
export async function pngOf(f: Blob): Promise<{ bytes: Uint8Array; w: number; h: number }> {
  const b = await createImageBitmap(f)
  const k = Math.min(1, 4000 / Math.max(b.width, b.height))
  const c = new OffscreenCanvas(Math.round(b.width * k), Math.round(b.height * k))
  c.getContext('2d')!.drawImage(b, 0, 0, c.width, c.height)
  return { bytes: new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer()), w: c.width, h: c.height }
}
