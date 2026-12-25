import { useMemo } from 'react'
import QRCode from 'qrcode'

export const Qr = ({ text, label = 'QR code for your phone' }: { text: string; label?: string }) => {
  const d = useMemo(() => { const m = QRCode.create(text, { errorCorrectionLevel: 'M' }).modules; let p = ''; for (let y = 0; y < m.size; y++) for (let x = 0; x < m.size; x++) if (m.get(x, y)) p += `M${x} ${y}h1v1h-1z`; return { p, n: m.size } }, [text])
  return <svg className="qr" viewBox={`-3 -3 ${d.n + 6} ${d.n + 6}`} role="img" aria-label={label} data-url={text}><path d={d.p} fill="#0a2a22" shapeRendering="crispEdges" /></svg>
}
