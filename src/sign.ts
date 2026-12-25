// Certificates and signing. Keys and passwords stay in memory here and are never stored by Quire.
import forge from 'node-forge'
import { engine } from './engine/client'
import type { Doc } from './store'
import type { Mark } from './engine/core'

export type CertFile = { name: string; bytes: Uint8Array; password?: string; owner?: string }
type Key = { key: forge.pki.rsa.PrivateKey; chain: forge.pki.Certificate[]; owner: string }

const bin = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return s }
const raw = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0))

function nameOf(c: forge.pki.Certificate) {
  const f = c.subject.getField('CN') ?? c.subject.getField('O')
  if (!f) return 'Unknown'
  try { return f.valueTagClass === forge.asn1.Type.UTF8 ? forge.util.decodeUtf8(f.value) : String(f.value) } catch { return String(f.value) }
}

export function openCert(f: CertFile, password: string): Key {
  let p12
  try { p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(bin(f.bytes)), password) } catch (e) {
    throw new Error(/password|MAC/i.test((e as Error).message) ? 'That password doesn\'t open the certificate.' : `${f.name} isn't a certificate Quire can read. It should be a .p12 or .pfx file with an RSA key.`)
  }
  const bag = (t: string) => p12.getBags({ bagType: t })[t] ?? []
  const key = [...bag(forge.pki.oids.pkcs8ShroudedKeyBag), ...bag(forge.pki.oids.keyBag)].find(b => b.key)?.key as forge.pki.rsa.PrivateKey | undefined
  const certs = bag(forge.pki.oids.certBag).map(b => b.cert).filter((c): c is forge.pki.Certificate => !!c)
  const own = key && certs.find(c => { const k = c.publicKey as forge.pki.rsa.PublicKey; return k.n && k.n.compareTo(key.n) === 0 })
  if (!key || !own) throw new Error('This certificate file has no RSA key to sign with. Export it again and include the private key.')
  if (own.validity.notAfter < new Date()) throw new Error(`This certificate ran out on ${own.validity.notAfter.toLocaleDateString()}. Use a current one.`)
  return { key, chain: [own, ...certs.filter(c => c !== own)], owner: nameOf(own) }
}

/** A certificate made on this device. It proves the file hasn't changed, but nobody has checked who made it. */
export async function makeCert(owner: string, password: string): Promise<CertFile> {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])
  const key = forge.pki.privateKeyFromAsn1(forge.asn1.fromDer(bin(new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))))) as forge.pki.rsa.PrivateKey
  const c = forge.pki.createCertificate()
  c.publicKey = forge.pki.setRsaPublicKey(key.n, key.e)
  c.serialNumber = '01' + forge.util.bytesToHex(forge.random.getBytesSync(15))
  c.validity.notBefore = new Date(Date.now() - 60000)
  c.validity.notAfter = new Date(new Date().setFullYear(new Date().getFullYear() + 5))
  const who = [{ name: 'commonName', value: owner, valueTagClass: forge.asn1.Type.UTF8 }] as unknown as forge.pki.CertificateField[]
  c.setSubject(who); c.setIssuer(who)
  c.setExtensions([{ name: 'basicConstraints', cA: false, critical: true }, { name: 'keyUsage', digitalSignature: true, nonRepudiation: true, critical: true }, { name: 'subjectKeyIdentifier' }])
  c.sign(key, forge.md.sha256.create())
  const p12 = forge.pkcs12.toPkcs12Asn1(key, [c], password, { algorithm: 'aes256', friendlyName: owner })
  return { name: `${owner} certificate.p12`, bytes: raw(forge.asn1.toDer(p12).getBytes()), password, owner }
}

export async function sign(d: Doc, f: CertFile, password: string, o: { page: number; box: [number, number, number, number] | null; marks: (owner: string) => Mark[]; reason: string }) {
  const { key, chain, owner } = openCert(f, password)
  const size = chain.reduce((n, c) => n + forge.asn1.toDer(forge.pki.certificateToAsn1(c)).length(), 0)
  const h = await engine.signHole(d.id, { page: o.page, box: o.box, marks: o.box ? o.marks(owner) : [], name: owner, reason: o.reason, room: size + 4096 })
  const p7 = forge.pkcs7.createSignedData()
  p7.content = forge.util.createBuffer('')
  chain.forEach(c => p7.addCertificate(c))
  const digest = { type: forge.pki.oids.messageDigest }
  // The engine already hashed the file. Hand that over instead of copying the whole document into forge.
  Object.defineProperty(digest, 'value', { get: () => forge.util.createBuffer(bin(h.digest)), set() {} })
  p7.addSigner({ key, certificate: chain[0], digestAlgorithm: forge.pki.oids.sha256, authenticatedAttributes: [{ type: forge.pki.oids.contentType, value: forge.pki.oids.data }, { type: forge.pki.oids.signingTime, value: new Date() as unknown as string }, digest] })
  p7.sign({ detached: true })
  const cms = p7.toAsn1()
  // forge writes the issuer's name again and garbles anything beyond ASCII, so point at the certificate's own bytes
  const at = (n: forge.asn1.Asn1, ...path: number[]) => path.reduce((x, i) => (x.value as forge.asn1.Asn1[]).at(i)!, n)
  const sid = at(cms, 1, 0, -1, 0, 1)
  ;(sid.value as forge.asn1.Asn1[])[0] = at(forge.pki.certificateToAsn1(chain[0]), 0, 3)
  const hex = forge.asn1.toDer(cms).toHex()
  for (let i = 0; i < hex.length; i++) h.bytes[h.at + i] = hex.charCodeAt(i)
  return { bytes: h.bytes, owner, selfMade: chain[0].isIssuer(chain[0]) }
}
