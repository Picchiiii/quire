import { Oops } from './links'

export const json = (d, status = 200, h = {}) => Response.json(d, { status, headers: { 'Cache-Control': 'no-store', ...h } })
/** Runs a route and turns faults into one plain sentence. */
export const guard = (fn, extra = {}) => async (req, ctx) => {
  let r
  try { r = await fn(req, await ctx.params) } catch (e) {
    if (!(e instanceof Oops)) console.error(e)
    r = json({ error: e instanceof Oops ? e.message : /suspend|limit|quota/i.test(e.message) ? 'Storage is full or over its monthly limit.' : 'Something went wrong here. Try again in a moment.' }, e.status >= 400 ? e.status : 500)
  }
  for (const [k, v] of Object.entries(extra)) r.headers.set(k, v)
  return r
}
export const body = async req => { const t = await req.text(); if (t.length > 1e6) throw new Oops('That’s too much text.', 413); try { return JSON.parse(t) ?? {} } catch { return {} } }
/** Only the reader's own script may load a file, so the browser's PDF viewer and its save button never open it. */
export const byScript = req => { const d = req.headers.get('sec-fetch-dest'), s = req.headers.get('sec-fetch-site'); return (!d || d === 'empty') && (!s || s === 'same-origin') }
export const pdf = (s, size, name) => new Response(s, { headers: { 'Content-Type': 'application/pdf', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', ...(size ? { 'Content-Length': String(size) } : {}), 'Content-Disposition': name ? `attachment; filename*=UTF-8''${encodeURIComponent(name)}` : 'inline' } })
