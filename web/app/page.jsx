import { Mark } from '@/components/bits'
import Sheet from '@/components/Sheet'
import groups from '@/lib/tools.json'
import pkg from '@/package.json'
import './site.css'

const about = 'A free PDF app for Windows and Android. Merge, edit, sign, scan, convert and read PDFs on your own device, and share them with links you control.'
export const metadata = { metadataBase: new URL('https://quire-pdf.vercel.app'), title: 'Quire, all your PDF work on one desk', description: about, openGraph: { title: 'Quire', description: about, url: '/', type: 'website' }, twitter: { card: 'summary_large_image' } }
const ASK = 'https://www.linkedin.com/in/priyansh-singh-picchi'
const REPO = 'https://github.com/Picchiiii/quire', GET = `${REPO}/releases/download/v${pkg.version}/`
const WIN = GET + `Quire-Setup-${pkg.version}.exe`, APK = GET + 'Quire.apk'
const total = groups.reduce((n, g) => n + g.tools.length, 0)
const Shot = ({ n, alt, phone, eager }) => <img src={`/shots/${n}.webp`} alt={alt} width={phone ? 780 : 2640} height={phone ? 1688 : 1660} loading={eager ? 'eager' : 'lazy'} decoding="async" />

export default function Page() {
  return <div className="site">
    <header className="hero mat"><nav><a className="logo" href="#top"><Mark />Quire</a><span><a href="#tools">Tools</a><a href="#sharing">Sharing</a><a href="#maker">Who made it</a></span></nav>
      <div className="pitch" id="top"><h1>All your PDF work on one desk</h1><p>Quire is a free app for Windows and Android. It merges, edits, signs, scans, converts and reads PDFs on your own device, without an account, adverts or a page limit.</p><div className="acts"><a className="go" href={WIN}>Download for Windows</a><a className="plain" href={APK}>Android app</a><a className="plain" href="#tools">See all {total} tools</a></div></div>
      <Sheet /></header>
    <main>
      <section className="screens"><div className="say"><h2>The laptop and the phone run the same Quire</h2><p>Lay your files on the mat, pick a tool from the drawer, save the result. The phone has the same tools, except the one for whole folders, and passes files to the laptop over your own Wi-Fi.</p></div>
        <figure><Shot n="desk-home" alt="Quire on Windows with two PDFs open on a green mat and the tools listed beside them" eager /><Shot n="phone-home" phone alt="The same screen on an Android phone" /></figure></section>

      <section className="index" id="tools"><h2>{total} tools, grouped by the job</h2><div className="cols">{groups.map(g => <div key={g.group} data-hue={g.hue}><h3>{g.group}</h3><dl>{g.tools.map(([n, h]) => <div key={n}><dt>{n}</dt><dd>{h}</dd></div>)}</dl></div>)}</div></section>

      <section className="pair" id="scanning"><div><h2>Scan paper with the phone you have</h2><p>Hold the phone over a page. Quire outlines it, takes the picture once you hold still, then straightens it and clears the shadows. On the laptop, drop in photos you already took. Save a PDF you can search, JPGs, or both sides of an ID card on one sheet.</p></div><figure className="duo"><Shot n="desk-scan" alt="A photo of a page on a desk with its edges found and marked" /><Shot n="phone-scan" phone alt="The phone camera outlining a page before taking the picture" /></figure></section>
      <section className="pair flip"><div><h2>Your pages keep their quality</h2><p>Merging, splitting and reordering move the original pages, so text stays text and pictures keep every pixel. When you do want a smaller file, Compress shows the size before and after so you can decide.</p></div><figure><Shot n="desk-pages" alt="Organising the pages of two PDFs by dragging them" /></figure></section>
      <section className="pair"><div><h2>Read, mark up, listen</h2><p>Highlight in four colours, write notes beside the text, and have a document read aloud. Notes save into the PDF as normal comments, or come out as a Word summary to revise from.</p></div><figure><Shot n="desk-read" alt="Reading a PDF with two highlights and a note" /></figure></section>

      <section className="sharing mat" id="sharing"><div className="say"><h2>Send a link instead of an attachment</h2><p>When you choose to share a PDF, Quire uploads that one file and gives you a link. It opens in any browser, on any phone.</p>
        <ul><li><b>You decide who gets in.</b> Add a password, an end date or a view limit, or leave it open for good.</li><li><b>They can answer.</b> Viewers comment on the page, sign it, or fill in the form and send it back.</li><li><b>You stay in charge.</b> See the views, swap the file behind the same link, or turn it off.</li></ul></div>
        <figure><Shot n="shared-desk" alt="A shared PDF in the browser with two comments from viewers" /><Shot n="shared-phone" phone alt="The same shared PDF on a phone" /></figure></section>

      <section className="privacy"><h2>Your files stay with you</h2><p>The tools work offline. Quire has no tracking and never sends your documents anywhere on its own. Two tools need the internet, and only when you use them: turning a web page into a PDF, and making a share link.</p></section>

      <section className="maker" id="maker"><div><h2>Made by Priyansh Singh</h2><p>A civil engineering student and developer at CEPT University, Ahmedabad. Quire began as a script for pulling portfolio sheets out of PDFs, and grew into a full PDF app.</p>
        <p className="links"><a href="https://picchiii-portfolio.vercel.app">Portfolio</a><a href="https://github.com/picchiiii">GitHub</a><a href={ASK}>LinkedIn</a><a href="https://www.instagram.com/picchiii.zzz">Instagram</a><a href="https://peerlist.io/picchiii">Peerlist</a></p></div>
        <dl className="titleblock"><div className="wide"><dt>Project</dt><dd>Quire, a PDF desk</dd></div><div><dt>Drawn by</dt><dd>Priyansh Singh</dd></div><div><dt>Version</dt><dd>{pkg.version}</dd></div><div><dt>Runs on</dt><dd>Windows, Android 8 and later</dd></div><div><dt>Price</dt><dd>Free</dd></div><div className="wide"><dt>Licence</dt><dd>AGPL 3.0. Everyone who gets the app can have its source code.</dd></div></dl></section>
    </main>
    <footer><a className="logo" href="#top"><Mark />Quire</a><p>Quire isn’t in an app store. Get the <a href={WIN}>Windows installer</a> or the <a href={APK}>Android app</a> (Android 8 or later). Windows may warn that it isn’t signed: More info, then Run anyway. The app updates itself. <a href={REPO}>Source code</a></p><a href="/desk">Owner sign-in</a></footer>
  </div>
}
