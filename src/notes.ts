// A summary of everything marked while reading.
import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx'
import type { Note } from './engine/extra'

const pages = (l: Note[]) => [...new Set(l.map(n => n.page))].map(p => [p, l.filter(n => n.page === p)] as const)
export function summaryText(title: string, l: Note[]) {
  const line = (n: Note) => (n.text ? `- “${n.text}”` + (n.comment.trim() ? `\n  ${n.comment.trim().replace(/\n/g, '\n  ')}` : '') : `- ${n.comment.trim().replace(/\n/g, '\n  ') || '(empty note)'}`)
  return new TextEncoder().encode(`# Notes on ${title}\n\n` + pages(l).map(([p, x]) => `## Page ${p + 1}\n\n${x.map(line).join('\n')}`).join('\n\n') + '\n')
}
export async function summaryDocx(title: string, l: Note[]) {
  const hex = (c: readonly number[]) => c.map(x => Math.round(x * 255).toString(16).padStart(2, '0')).join('')
  const body = pages(l).flatMap(([p, x]) => [
    new Paragraph({ text: `Page ${p + 1}`, heading: HeadingLevel.HEADING_2, spacing: { before: 280, after: 80 } }),
    ...x.flatMap(n => [
      ...(n.text ? [new Paragraph({ children: [new TextRun({ text: n.text, ...(n.kind === 'highlight' ? { shading: { type: 'clear' as const, fill: hex(n.color.map(c => 0.45 + c * 0.55)), color: 'auto' } } : { underline: {} }) })], spacing: { after: 60 } })] : []),
      ...(n.comment.trim() ? n.comment.trim().split('\n').map(t => new Paragraph({ children: [new TextRun({ text: t, italics: !!n.text })], indent: { left: n.text ? 360 : 0 }, spacing: { after: 60 } })) : []),
    ]),
  ])
  const d = new Document({ styles: { default: { document: { run: { font: 'Arial', size: 22 } } } }, sections: [{ children: [new Paragraph({ text: `Notes on ${title}`, heading: HeadingLevel.HEADING_1 }), ...body] }] })
  return new Uint8Array(await (await Packer.toBlob(d)).arrayBuffer())
}
