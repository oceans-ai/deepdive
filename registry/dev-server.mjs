// The gatekeeper on Node for local checks (no Cloudflare): Node's own fetch, Request and Response; an in-memory KV.
//   node dev-server.mjs   PORT (8099), PUBLIC_URL, UPSTREAM, UPSTREAM_PREFIX, UPSTREAM_USER, UPSTREAM_TOKEN, TOKEN_SECRET, SUPPORT_TO
import http from 'node:http';
import worker from './src/index.js';
const kv = new Map();
// email: kept here (GET /__sent lists what was sent); FAIL_MAIL=1 makes sending fail
const sent = [];
class EmailMessage { constructor(from, to, raw) { Object.assign(this, { from, to, raw }); } }
const env = { PUBLIC_URL: process.env.PUBLIC_URL || 'http://localhost:8099', UPSTREAM: process.env.UPSTREAM, UPSTREAM_PREFIX: process.env.UPSTREAM_PREFIX || '',
  IMAGES: process.env.IMAGES || 'platform', UPSTREAM_USER: process.env.UPSTREAM_USER, UPSTREAM_TOKEN: process.env.UPSTREAM_TOKEN,
  TOKEN_SECRET: process.env.TOKEN_SECRET || 'local-test-secret', GITHUB_REPO: 'oceans-ai/deepdive',
  DEEPDIVE: { get: async k => kv.get(k) ?? null, put: async (k, v) => { kv.set(k, v); } },
  SUPPORT_TO: process.env.SUPPORT_TO || 'support@oceansai.tech', SUPPORT_FROM: 'deepdive-support@deepdive-oceansai.tech', EmailMessage,
  SUPPORT_MAIL: { send: async m => { if (process.env.FAIL_MAIL === '1' || kv.get('fail-mail')) { throw new Error('mail down'); } sent.push(m); } } };
http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) { chunks.push(c); }
  // the checks revoke a licence: POST /__block/<licence id> (this local runner only; the Worker has no such route)
  const blk = req.url.match(/^\/__block\/(.+)$/);
  if (blk && req.method === 'POST') { kv.set(`blocked:${blk[1]}`, '1'); res.writeHead(204); res.end(); return; }
  // the checks read what was emailed (GET /__sent), and make sending fail or work again (POST /__mail/fail | /__mail/ok)
  if (req.url === '/__sent') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(sent.map(m => ({ from: m.from, to: m.to, raw: m.raw })))); return; }
  // the checks read what is kept (GET /__kv?prefix=…: keys and values; this local runner only)
  if (req.url.startsWith('/__kv')) { const pre = new URL(req.url, 'http://x').searchParams.get('prefix') || '';
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify([...kv].filter(([k]) => k.startsWith(pre)))); return; }
  const fm = req.url.match(/^\/__mail\/(fail|ok)$/);
  if (fm && req.method === 'POST') { if (fm[1] === 'fail') { kv.set('fail-mail', 1); } else { kv.delete('fail-mail'); } res.writeHead(204); res.end(); return; }
  const body = Buffer.concat(chunks);
  let r;
  try {
    r = await worker.fetch(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers: req.headers,
      ...(['GET', 'HEAD'].includes(req.method) || !body.length ? {} : { body, duplex: 'half' }) }), env);
  } catch (e) { console.error(e); res.writeHead(500); res.end(); return; }
  res.writeHead(r.status, Object.fromEntries(r.headers));
  if (r.body && req.method !== 'HEAD') { for await (const c of r.body) { res.write(c); } }
  res.end();
}).listen(Number(process.env.PORT || 8099), () => console.log('gatekeeper on', process.env.PORT || 8099));
