/** @type {import('next').NextConfig} */
export default {
  poweredByHeader: false,
  reactStrictMode: false,
  turbopack: { root: import.meta.dirname },
  async headers() {
    const base = [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Referrer-Policy', value: 'no-referrer' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      { key: 'Content-Security-Policy', value: `default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data: blob:; connect-src 'self' https://vercel.com https://*.blob.vercel-storage.com blob: data:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'` },
    ]
    const hide = [{ key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' }]
    return [{ source: '/:path*', headers: base }, ...['/p/:path*', '/desk', '/api/:path*'].map(source => ({ source, headers: hide })), { source: '/pdfjs/:path*', headers: [{ key: 'Cache-Control', value: 'public, max-age=86400' }] },
      // What the apps check for updates. Always fresh, readable from the apps, kept out of search
      { source: '/update/:path*', headers: [{ key: 'Cache-Control', value: 'no-cache' }, { key: 'Access-Control-Allow-Origin', value: '*' }, ...hide] }]
  },
}
