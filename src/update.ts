// What the website says is the newest Quire, and whether this copy is older. No imports, so the checks can run it in plain Node.
export type Release = { versionName: string; versionCode: number; size: number; url: string; sha256: string; notes: string }

/** 1.10.0 is newer than 1.9.2. Anything that isn't a plain dotted version counts as not newer. */
export function newer(published: string, mine: string): boolean {
  const ok = (v: string) => /^\d{1,6}(\.\d{1,6}){0,3}$/.test(v)
  if (!ok(published) || !ok(mine)) return false
  const a = published.split('.').map(Number), b = mine.split('.').map(Number)
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0)
  return false
}

/** Reads the published file, or returns null if anything about it is off. */
export function parseRelease(text: string, kind: 'windows' | 'android'): Release | null {
  let j: unknown
  try { j = JSON.parse(text) } catch { return null }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return null
  const r = j as Record<string, unknown>
  const { versionName, versionCode, size, url, sha256, notes } = r
  if (typeof versionName !== 'string' || !/^\d{1,6}(\.\d{1,6}){0,3}$/.test(versionName)) return null
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size <= 0) return null
  if (typeof sha256 !== 'string' || !/^[0-9a-fA-F]{64}$/.test(sha256)) return null
  if (typeof url !== 'string') return null
  let u: URL
  try { u = new URL(url) } catch { return null }
  if (u.protocol !== 'https:' || !(kind === 'android' ? /\.apk$/i : /\.exe$/i).test(u.pathname)) return null
  if (versionCode !== undefined && (typeof versionCode !== 'number' || !Number.isSafeInteger(versionCode) || versionCode < 0)) return null
  if (notes !== undefined && typeof notes !== 'string') return null
  return { versionName, versionCode: (versionCode as number | undefined) ?? 0, size, url: u.href, sha256: sha256.toLowerCase(), notes: ((notes as string | undefined) ?? '').slice(0, 2000) }
}

/** A newer release for this device, null when this copy is current, or an error when the check itself failed. */
export async function findUpdate(feed: string, kind: 'windows' | 'android', mine: string, get: typeof fetch = fetch): Promise<Release | null> {
  const r = await get(feed, { cache: 'no-store', signal: AbortSignal.timeout(12000) })
  if (!r.ok) throw new Error('status ' + r.status)
  const rel = parseRelease(await r.text(), kind)
  if (!rel) throw new Error('unreadable')
  return newer(rel.versionName, mine) ? rel : null
}
