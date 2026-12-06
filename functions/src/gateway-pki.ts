/**
 * The installation's own certificate authority for deepdive Edge gateways (integrations plan I4; docs/EDGE.md,
 * docs/EDGE-SECURITY.md): mutual TLS between each gateway and the platform, with no public CA in between.
 *
 *   the CA          made on first use (ECDSA P-256, 10 years), its private key sealed (secret-box.ts) in records
 *                   installation/gateway-ca; gateways are given its certificate and trust nothing else
 *   gateway certs   a gateway makes its own key (it never leaves the gateway) and sends a certificate request; the CA
 *                   signs a client certificate for 90 days, subject CN = the gateway's id, O = its organisation
 *   the listener    the API's gateway address (GATEWAY_MTLS_PORT, 5443) has a server certificate from the same CA for
 *                   GATEWAY_TLS_HOSTS, and asks every caller for a client certificate from the CA
 *
 * Which certificates of a gateway are good is the platform's to say (gateways.certs: active, superseded until the new
 * one is first used, retired, revoked), so a certificate is refused the moment it is revoked.
 */
import { createHash, webcrypto } from 'crypto';
import type { Store } from './api/store';

const x509 = () => { const m = require('@peculiar/x509'); m.cryptoProvider.set(webcrypto as any); return m; };
const ALG = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' };
export const CLIENT_DAYS = 90, ROTATE_DAYS = 30;

const serial = () => { const b = webcrypto.getRandomValues(new Uint8Array(16)); b[0] &= 0x7f; return Buffer.from(b).toString('hex'); };
const pem = (label: string, der: ArrayBuffer) => `-----BEGIN ${label}-----\n${Buffer.from(der).toString('base64').replace(/(.{64})/g, '$1\n').replace(/\n$/, '')}\n-----END ${label}-----\n`;
const derOf = (p: string) => Buffer.from(p.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''), 'base64');
/** A certificate's SHA-256 fingerprint as Node gives a peer's (AB:CD:…). */
export const fingerprintOf = (certPem: string) => createHash('sha256').update(derOf(certPem)).digest('hex').toUpperCase().match(/../g)!.join(':');

async function importKey(sealed: string) {
  const { open } = require('./secret-box');
  return webcrypto.subtle.importKey('pkcs8', derOf(await open(sealed)), ALG, true, ['sign']);
}
async function sealKey(k: CryptoKey) {
  const { seal } = require('./secret-box');
  return { sealed: await seal(pem('PRIVATE KEY', await webcrypto.subtle.exportKey('pkcs8', k))), pem: pem('PRIVATE KEY', await webcrypto.subtle.exportKey('pkcs8', k)) };
}

let caCache: { certPem: string, key: CryptoKey, cert: any } | null = null;
/** The CA: its certificate (PEM) and signing key, made the first time. */
export async function gatewayCa(store: Store) {
  if (caCache) { return caCache; }
  const X = x509();
  let rec = await store.records.get('installation', 'gateway-ca');
  if (!rec) {
    const keys = await webcrypto.subtle.generateKey(ALG, true, ['sign', 'verify']) as CryptoKeyPair;
    const cert = await X.X509CertificateGenerator.createSelfSigned({
      serialNumber: serial(), name: 'CN=deepdive gateway CA, O=deepdive installation', notBefore: new Date(Date.now() - 60e3), notAfter: new Date(Date.now() + 10 * 365 * 86400e3),
      keys, signingAlgorithm: ALG, extensions: [new X.BasicConstraintsExtension(true, 0, true), new X.KeyUsagesExtension(X.KeyUsageFlags.keyCertSign | X.KeyUsageFlags.cRLSign, true),
        await X.SubjectKeyIdentifierExtension.create(keys.publicKey)],
    });
    const k = await sealKey(keys.privateKey);
    await store.records.create('installation', 'gateway-ca', { certPem: cert.toString('pem'), keySealed: k.sealed, createdAt: new Date().toISOString() }).catch(() => null);
    rec = await store.records.get('installation', 'gateway-ca');            // another process may have made it first
  }
  caCache = { certPem: rec!.certPem, key: await importKey(rec!.keySealed), cert: new X.X509Certificate(rec!.certPem) };
  return caCache;
}

/** A gateway's certificate request signed: { certPem, fingerprint, serial, notAfter }. Its own subject is ignored. */
export async function issueClientCert(store: Store, gatewayId: string, orgId: string, csrPem: string) {
  const X = x509();
  let csr: any;
  try { csr = new X.Pkcs10CertificateRequest(csrPem); } catch { throw new Error('csr: a PEM certificate request (PKCS #10)'); }
  if (!(await csr.verify())) { throw new Error('csr: its signature does not match its key'); }
  const ca = await gatewayCa(store);
  const notAfter = new Date(Date.now() + CLIENT_DAYS * 86400e3), sn = serial();
  const cert = await X.X509CertificateGenerator.create({
    serialNumber: sn, subject: `CN=${gatewayId}, O=${orgId.replace(/[,=+<>#;"\\]/g, '_')}`, issuer: ca.cert.subject, notBefore: new Date(Date.now() - 60e3), notAfter,
    signingKey: ca.key, publicKey: csr.publicKey, signingAlgorithm: ALG,
    extensions: [new X.BasicConstraintsExtension(false, undefined, true), new X.KeyUsagesExtension(X.KeyUsageFlags.digitalSignature, true),
                 new X.ExtendedKeyUsageExtension(['1.3.6.1.5.5.7.3.2'], false), await X.AuthorityKeyIdentifierExtension.create(ca.cert)],
  });
  const certPem = cert.toString('pem');
  return { certPem, fingerprint: fingerprintOf(certPem), serial: sn, notAfter: notAfter.toISOString() };
}

/** The gateway listener's own certificate and key, for its host names (made again when they change or near expiry). */
export async function serverCert(store: Store, hosts: string[]) {
  const X = x509();
  const want = hosts.slice().sort().join(',');
  const rec = await store.records.get('installation', 'gateway-server-cert');
  if (rec && rec.hosts === want && Date.parse(rec.notAfter) > Date.now() + ROTATE_DAYS * 86400e3) {
    const { open } = require('./secret-box');
    return { certPem: rec.certPem, keyPem: await open(rec.keySealed), caPem: (await gatewayCa(store)).certPem };
  }
  const ca = await gatewayCa(store);
  const keys = await webcrypto.subtle.generateKey(ALG, true, ['sign', 'verify']) as CryptoKeyPair;
  const notAfter = new Date(Date.now() + 365 * 86400e3);
  const isIp = (h: string) => /^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(':');
  const cert = await X.X509CertificateGenerator.create({
    serialNumber: serial(), subject: `CN=${hosts[0] || 'localhost'}, O=deepdive gateway listener`, issuer: ca.cert.subject, notBefore: new Date(Date.now() - 60e3), notAfter,
    signingKey: ca.key, publicKey: keys.publicKey, signingAlgorithm: ALG,
    extensions: [new X.BasicConstraintsExtension(false, undefined, true), new X.KeyUsagesExtension(X.KeyUsageFlags.digitalSignature, true),
                 new X.ExtendedKeyUsageExtension(['1.3.6.1.5.5.7.3.1'], false),
                 new X.SubjectAlternativeNameExtension(hosts.map(h => ({ type: isIp(h) ? 'ip' : 'dns', value: h })))],
  });
  const k = await sealKey(keys.privateKey);
  const data = { certPem: cert.toString('pem'), keySealed: k.sealed, hosts: want, notAfter: notAfter.toISOString(), madeAt: new Date().toISOString() };
  await store.records.create('installation', 'gateway-server-cert', data).catch(() => store.records.update('installation', 'gateway-server-cert', () => data));
  return { certPem: data.certPem, keyPem: k.pem, caPem: ca.certPem };
}

/** Whether gateways must call through mutual TLS: GATEWAY_MTLS=required | optional | off (required where the listener runs). */
export function mtlsMode(): 'required' | 'optional' | 'off' {
  const v = String(process.env.GATEWAY_MTLS || '').toLowerCase();
  if (v === 'required' || v === 'optional' || v === 'off') { return v; }
  return process.env.GATEWAY_MTLS_PORT ? 'required' : 'off';
}
