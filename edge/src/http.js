/**
 * Calls to a plant's systems (historians' web APIs): node's own http/https, so a site's own certificate authority
 * (settings.caFile, a file on the gateway) or, only where a site insists, no certificate check (settings.insecure)
 * can be used. Basic sign-in from the connector's secrets; a client certificate (the gateway's own calls to the
 * platform, mutual TLS: tls.js). GET and POST only: connectors read.
 */
const fs = require('fs');
const http = require('http');
const https = require('https');

function request(url, { method = 'GET', body, headers = {}, auth, caFile, caPem, key, cert, insecure, timeout = 60000 } = {}) {
  if (!['GET', 'POST'].includes(method)) { throw new Error('connectors only read'); }
  const u = new URL(url);
  const lib = u.protocol === 'https:' ? https : http;
  const data = body === undefined ? undefined : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  const h = { Accept: 'application/json', ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}), ...headers };
  if (auth?.username) { h.Authorization = 'Basic ' + Buffer.from(`${auth.username}:${auth.password || ''}`).toString('base64'); }
  const opts = { method, headers: h, timeout, ...(u.protocol === 'https:' ? { ca: caPem || (caFile ? fs.readFileSync(caFile) : undefined), key, cert, rejectUnauthorized: !insecure } : {}) };
  return new Promise((resolve, reject) => {
    const req = lib.request(u, opts, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null; try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
        if (res.statusCode >= 400) { reject(Object.assign(new Error(`${res.statusCode}${json?.code ? ' ' + json.code : ''} from ${u.host}${json?.Errors ? ': ' + json.Errors.join('; ') : json?.message ? ': ' + json.message : ''}`), { status: res.statusCode, body: json })); return; }
        resolve(json ?? text);
      });
    });
    req.on('timeout', () => req.destroy(new Error(`no answer from ${u.host} within ${timeout / 1000} s`)));
    req.on('error', reject);
    if (data) { req.write(data); }
    req.end();
  });
}
module.exports = { request };
