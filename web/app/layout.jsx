import '@fontsource-variable/archivo/wdth.css'
import './base.css'

export const metadata = { title: 'Quire', icons: { icon: '/icon.svg' } }
export const viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: [{ media: '(prefers-color-scheme: light)', color: '#f1f5f2' }, { media: '(prefers-color-scheme: dark)', color: '#14201c' }] }
export default function Root({ children }) { return <html lang="en"><body>{children}</body></html> }
