import { ImageResponse } from 'next/og'
export const size = { width: 1200, height: 630 }, contentType = 'image/png', alt = 'Quire, all your PDF work on one desk'
export default function Og() {
  return new ImageResponse(<div style={{ width: '100%', height: '100%', display: 'flex', background: '#0e5a4a', color: '#fff', padding: 72, position: 'relative' }}>
    <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', width: 640 }}><div style={{ fontSize: 44, display: 'flex' }}>Quire</div><div style={{ fontSize: 88, lineHeight: 1, letterSpacing: -3, display: 'flex' }}>All your PDF work on one desk</div><div style={{ fontSize: 28, color: '#cfe6dd', display: 'flex' }}>Free for Windows and Android</div></div>
    <div style={{ position: 'absolute', right: 70, top: 110, width: 330, height: 450, background: '#a9c8bc', transform: 'rotate(11deg)', display: 'flex' }} /><div style={{ position: 'absolute', right: 105, top: 95, width: 330, height: 450, background: '#fff', transform: 'rotate(-4deg)', display: 'flex', flexDirection: 'column', padding: 40 }}>{[200, 250, 230, 250, 160].map((w, i) => <div key={i} style={{ width: w, height: i ? 10 : 22, background: i ? '#b9cbc3' : '#0e5a4a', marginBottom: 26, display: 'flex' }} />)}<div style={{ width: 230, height: 30, background: '#ffcb2e', display: 'flex' }} /></div></div>, size)
}
