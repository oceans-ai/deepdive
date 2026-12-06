/**
 * The gateway's own key and certificate for mutual TLS with the platform (docs/EDGE.md): the key is made here and
 * never leaves the gateway (DATA_DIR/tls/key.pem, readable only by it); the platform's CA signs a certificate request
 * for it at enrolment and at each renewal. A renewal makes a new key: the old one is kept until the new certificate
 * is written, then replaced.
 */
const fs = require('fs');
const path = require('path');
const { webcrypto } = require('crypto');
const x509 = require('@peculiar/x509');
x509.cryptoProvider.set(webcrypto);

const ALG = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' };
const pem = (label, der) => `-----BEGIN ${label}-----\n${Buffer.from(der).toString('base64').replace(/(.{64})/g, '$1\n').replace(/\n$/, '')}\n-----END ${label}-----\n`;

function dirOf(data) { const d = path.join(data, 'tls'); fs.mkdirSync(d, { recursive: true, mode: 0o700 }); return d; }

/** A new key pair and a certificate request for it: { keyPem, csrPem }. */
async function newRequest(name = 'deepdive-edge') {
  const keys = await webcrypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
  const csr = await x509.Pkcs10CertificateRequestGenerator.create({ name: `CN=${name}`, keys, signingAlgorithm: ALG });
  return { keyPem: pem('PRIVATE KEY', await webcrypto.subtle.exportKey('pkcs8', keys.privateKey)), csrPem: csr.toString('pem') };
}

/** The key, certificate and CA kept (null before enrolment). */
function load(data) {
  const d = dirOf(data), f = n => path.join(d, n);
  if (!fs.existsSync(f('cert.pem')) || !fs.existsSync(f('key.pem'))) { return null; }
  return { key: fs.readFileSync(f('key.pem'), 'utf8'), cert: fs.readFileSync(f('cert.pem'), 'utf8'), ca: fs.existsSync(f('ca.pem')) ? fs.readFileSync(f('ca.pem'), 'utf8') : null };
}

/** A key and its certificate written together (the key file first to a side name, then both swapped in). */
function save(data, { keyPem, certPem, caPem }) {
  const d = dirOf(data), f = n => path.join(d, n);
  fs.writeFileSync(f('key.pem.new'), keyPem, { mode: 0o600 });
  fs.writeFileSync(f('cert.pem.new'), certPem, { mode: 0o644 });
  if (caPem) { fs.writeFileSync(f('ca.pem'), caPem, { mode: 0o644 }); }
  fs.renameSync(f('key.pem.new'), f('key.pem'));
  fs.renameSync(f('cert.pem.new'), f('cert.pem'));
}

/** When the certificate expires (ms), from its PEM. */
function expiresAt(certPem) { return new x509.X509Certificate(certPem).notAfter.getTime(); }

module.exports = { newRequest, load, save, expiresAt };
