// Turns the lines of a page into sentences to read aloud, each knowing where it sits on the page.
import type { Rect } from 'mupdf'
import type { Line } from './engine/core'
import type { Voice } from './platform'

export type Sentence = { text: string; rects: Rect[] }
export function sentencesOf(lines: Line[]): Sentence[] {
  const out: Sentence[] = [], list = lines.filter(l => l.horizontal)
  const cut = new Intl.Segmenter(undefined, { granularity: 'sentence' })
  let text = '', at: [number, number][] = []
  const flush = () => {
    for (const s of cut.segment(text)) {
      const spoken = s.segment.replace(/\s+/g, ' ').trim()
      if (!/[\p{L}\p{N}]/u.test(spoken)) continue
      const by = new Map<number, [number, number]>()
      for (let i = s.index; i < s.index + s.segment.length; i++) { const p = at[i]; if (p[0] < 0) continue; const e = by.get(p[0]); if (e) e[1] = p[1]; else by.set(p[0], [p[1], p[1]]) }
      out.push({ text: spoken, rects: [...by].map(([l, [a, b]]) => [list[l].xs[a] ?? list[l].x0, list[l].y0, list[l].xs[b + 1] ?? list[l].x1, list[l].y1]) })
    }
    text = ''; at = []
  }
  list.forEach((l, n) => {
    const prev = list[n - 1]
    if (prev && (prev.block !== l.block || Math.abs(prev.size - l.size) > 1)) flush()
    // Join words split across lines with a hyphen
    if (/\p{L}-\s*$/u.test(text) && /^\p{Ll}/u.test(l.text.trimStart())) { const k = text.lastIndexOf('-'); text = text.slice(0, k); at = at.slice(0, k) }
    else if (text) { text += ' '; at.push([-1, 0]) }
    for (let i = 0; i < l.text.length; i++) { text += l.text[i]; at.push([n, i]) }
  })
  flush()
  return out
}

const SCRIPTS: [RegExp, string, string][] = [[/[\u0900-\u097f]/, 'hi', 'Hindi'], [/[\u0980-\u09ff]/, 'bn', 'Bengali'], [/[\u0a00-\u0a7f]/, 'pa', 'Punjabi'], [/[\u0a80-\u0aff]/, 'gu', 'Gujarati'], [/[\u0b80-\u0bff]/, 'ta', 'Tamil'], [/[\u0c00-\u0c7f]/, 'te', 'Telugu'], [/[\u0c80-\u0cff]/, 'kn', 'Kannada'], [/[\u0600-\u06ff]/, 'ur', 'Urdu']]
/** The chosen voice, unless the sentence is in a script that voice can't read. */
export function voiceFor(text: string, all: Voice[], chosen: Voice): { voice: Voice } | { missing: string } {
  const s = SCRIPTS.find(([re]) => (text.match(new RegExp(re, 'g')) ?? []).length > text.length * 0.3)
  if (!s || chosen.lang.startsWith(s[1]) || (s[1] === 'hi' && chosen.lang.startsWith('mr'))) return { voice: chosen }
  const v = all.find(v => v.lang.toLowerCase().startsWith(s[1]))
  return v ? { voice: v } : { missing: s[2] }
}
