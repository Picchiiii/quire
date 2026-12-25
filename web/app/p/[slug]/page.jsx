import Reader from '@/components/Reader'
import 'pdfjs-dist/legacy/web/pdf_viewer.css'
import '../../reader.css'

export const metadata = { title: 'Shared PDF', description: 'A PDF shared with Quire', robots: { index: false, follow: false }, openGraph: { title: 'Shared PDF', description: 'Open it in your browser' } }
export default async function Page({ params }) { return <Reader slug={(await params).slug} /> }
