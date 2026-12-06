/**
 * The platform API: node lib/api/server.js (PORT, default 8090). Its data: Postgres at DATABASE_URL (pg-store.ts);
 * files: the S3 store (files.ts); sign-ins: Keycloak (sign-in.ts).
 */
import '../http-agents';            // first: outgoing calls without Node's 5 s idle limit
import { createApi } from './app';
import { attachLive } from './live';
import { pgStore } from './pg-store';
import { Store } from './store';

async function start() {
  const url = String(process.env.DATABASE_URL);
  const port = Number(process.env.PORT || 8090);
  // answering at once: "Updating your data" until the migrations are done (migrations/; the safe-updates plan, M1)
  const express = require('express');
  const outer = express();
  outer.disable('x-powered-by');
  outer.use(require('cors')({ origin: true, exposedHeaders: ['Retry-After'] }));
  let inner: any = null;
  outer.use(require('../migrations/gate').gate(() => !!inner));
  outer.use((req: any, res: any, next: any) => inner(req, res, next));
  const server = outer.listen(port, () => console.log(`platform API on :${port} (Postgres)`));
  const { runMigrations } = require('../migrations/runner');
  try { await runMigrations(url, require('../migrations/list').MIGRATIONS, 'api'); }
  catch (e: any) { console.error(e?.message || e); return; }      // keeps answering why (the gate) until it is fixed
  const store: Store = await pgStore(url);
  const app = createApi(store);
  inner = app;
  // deepdive Edge gateways' address: mutual TLS, the installation's own CA (gateway-pki.ts; docs/EDGE.md)
  const mtlsPort = Number(process.env.GATEWAY_MTLS_PORT || 0);
  if (mtlsPort) {
    const { serverCert } = require('../gateway-pki');
    const hosts = String(process.env.GATEWAY_TLS_HOSTS || 'localhost,127.0.0.1').split(',').map(h => h.trim()).filter(Boolean);
    const tls = await serverCert(store, hosts);
    const https = require('https');
    const gw = https.createServer({ key: tls.keyPem, cert: tls.certPem, ca: [tls.caPem], requestCert: true, rejectUnauthorized: true, minVersion: 'TLSv1.2' }, outer);
    gw.deepdiveGatewayListener = true;
    gw.listen(mtlsPort, () => console.log(`gateway address on :${mtlsPort} (mutual TLS; ${hosts.join(', ')})`));
  }
  // sign-in's mail server kept the same as the platform's (mail-settings.ts)
  require('../mail-settings').syncSignInMail(store).catch((e: any) => console.warn('mail settings:', e?.message || e));
  // the library that comes with deepdive: published when new or changed (library.ts ensureLibrary)
  require('./library').ensureLibrary(store)
    .then((r: any) => console.log(`library: ${r.profiles} profiles, ${r.ruleSets} thermal rule sets${r.changed.length ? '; published ' + r.changed.join(', ') : ', all up to date'}`))
    .catch((e: any) => console.warn('library not published:', e?.message || e));
  // live updates (live.ts): a WebSocket on the same port
  attachLive(server, store);
  // leaving days come by themselves: handovers under way are settled every 10 minutes (handover.ts)
  const { settleAll } = require('./handover');
  setInterval(() => settleAll(store).catch((e: any) => console.warn('handovers', e?.message || e)), 10 * 60 * 1000).unref();
}
start().catch(e => { console.error('the API could not start', e); process.exit(1); });
