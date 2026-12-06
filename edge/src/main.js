/**
 * deepdive Edge (integrations plan I4; docs/EDGE.md): reads a plant's systems and sends the readings out to deepdive.
 *
 *   outbound only   it calls the platform (HTTPS); nothing calls it. No port is opened on the site
 *   read-only       its connectors only read: none has a way to write to a historian, PLC or control system
 *   store & forward readings go to disk first (buffer.js) and are removed only once the platform has kept them
 *   its own identity  enrolled once with a one-time code (ENROL_CODE, or a file DATA_DIR/enrol-code): it gets its own
 *                   service account (send readings, read its settings, nothing else), kept in DATA_DIR/state.json
 *   settings        what to read (connectors and points) is set on the platform and pulled every minute; the plant's
 *                   own credentials stay here: DATA_DIR/secrets.json { "<connector id>": { "password": "…" } }
 *
 * Environment: DEEPDIVE_URL (the platform's API, for enrolment), ENROL_CODE, DATA_DIR (/data).
 * Its state for people on site: DATA_DIR/status.json and the log.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { SegmentBuffer } = require('./buffer');
const tls = require('./tls');
const { request } = require('./http');

const VERSION = require('../package.json').version;
const DATA = process.env.DATA_DIR || '/data';
const STATE = path.join(DATA, 'state.json');
const CONNECTORS = { simulated: require('./connectors/simulated') };
for (const k of ['pi-web-api', 'ignition', 'canary', 'opcua', 'mqtt']) {
  try { CONNECTORS[k] = require(`./connectors/${k}`); } catch { /* not in this version */ }
}

const log = (...a) => console.log(new Date().toISOString(), ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, v) => { fs.writeFileSync(f + '.tmp', JSON.stringify(v, null, 2), { mode: 0o600 }); fs.renameSync(f + '.tmp', f); };

const started = new Date().toISOString();
let state = readJson(STATE);
let token = null, tokenUntil = 0;
let config = null, stopAll = [];
const health = new Map();                 // connector id → { ok, points, readings, lastRead, error }
const sent = { readings: 0, lastAt: null, lastError: null };
let buffer = null;

// ---------- enrolment

async function enrol() {
  const file = path.join(DATA, 'enrol-code');
  for (;;) {
    const code = (process.env.ENROL_CODE || readJson(file, null) || (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '')).toString().trim();
    const base = (process.env.DEEPDIVE_URL || '').replace(/\/$/, '').replace(/\/v1$/, '');
    if (code && base) {
      try {
        const req = await tls.newRequest();                         // its own key: it never leaves the gateway
        const r = await fetch(`${base}/v1/gateways/enrol`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, csr: req.csrPem }) });
        const b = await r.json().catch(() => ({}));
        if (r.ok) {
          const { certificate, caCertificate, ...rest } = b;
          if (certificate) { tls.save(DATA, { keyPem: req.keyPem, certPem: certificate, caPem: caCertificate }); }
          // the API's address as this gateway reaches it (DEEPDIVE_URL); its mutual-TLS address (DEEPDIVE_MTLS_URL, else the platform's)
          state = { ...rest, apiUrl: base, mtlsUrl: certificate ? ((process.env.DEEPDIVE_MTLS_URL || '').replace(/\/$/, '') || b.mtlsUrl || null) : null, enrolledAt: new Date().toISOString() };
          writeJson(STATE, state);
          try { fs.unlinkSync(file); } catch { /* given by ENROL_CODE */ }
          log(`enrolled as gateway ${b.gatewayId} of ${b.orgId} (${b.name})${state.mtlsUrl ? `; mutual TLS through ${state.mtlsUrl}, certificate until ${b.certificateExpiresAt}` : ''}`);
          return;
        }
        log(`enrolment refused (${r.status}): ${b.message || ''}`);
        if (r.status === 403) { try { fs.renameSync(file, file + '.refused'); } catch { /* env */ } if (process.env.ENROL_CODE) { await sleep(3600e3); } }
      } catch (e) { log(`enrolment: the platform can't be reached (${e.message}); trying again`); }
    } else if (!base) { log('DEEPDIVE_URL is not set'); }
    await sleep(5000);
  }
}

// ---------- calls

async function bearer() {
  if (token && Date.now() < tokenUntil - 30e3) { return token; }
  const r = await fetch(state.tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: state.clientId, client_secret: state.secret }) });
  if (!r.ok) { throw Object.assign(new Error(`token refused (${r.status})`), { status: r.status }); }
  const t = await r.json();
  token = t.access_token; tokenUntil = Date.now() + (t.expires_in || 300) * 1000;
  return token;
}
async function call(method, p, body) {
  const t = tls.load(DATA);
  const viaTls = state.mtlsUrl && t;
  const url = `${viaTls ? state.mtlsUrl : state.apiUrl}/v1${p}`;
  try {
    return await request(url, { method, body, timeout: 60000, headers: { Authorization: `Bearer ${await bearer()}`, 'User-Agent': `deepdive-edge/${VERSION}` },
                                ...(viaTls ? { key: t.key, cert: t.cert, caPem: t.ca } : {}) });
  } catch (e) {
    if (e.status === 401) { token = null; }
    throw e;
  }
}

/** A new key and certificate (the platform asked, or under 30 days left), over the current one; then used at once. */
async function renew() {
  const req = await tls.newRequest();
  const r = await call('POST', `/gateways/${state.gatewayId}/certificate`, { csr: req.csrPem });
  tls.save(DATA, { keyPem: req.keyPem, certPem: r.certificate });
  log(`certificate renewed: a new key, until ${r.expiresAt}`);
}

// ---------- connectors

function secretsOf(id) {
  const all = readJson(path.join(DATA, 'secrets.json'), {}) || {};
  const env = {};
  const pre = `SECRET_${id.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_`;
  for (const [k, v] of Object.entries(process.env)) { if (k.startsWith(pre)) { env[k.slice(pre.length).toLowerCase()] = v; } }
  return { ...(all[id] || {}), ...env };
}
function applyConfig(c) {
  stopAll.forEach(stop => { try { stop(); } catch { /* stopped */ } });
  stopAll = []; health.clear();
  for (const conn of c.connectors || []) {
    const impl = CONNECTORS[conn.kind];
    const h = { ok: false, points: conn.points.length, readings: 0, lastRead: null, error: impl ? null : `no ${conn.kind} connector in this version (${VERSION})` };
    health.set(conn.id, h);
    if (!impl) { log(h.error); continue; }
    const emit = (source, t, v) => { buffer.add(source, t, v); h.readings++; };
    const emitEvent = e => { buffer.addEvent(e); h.events = (h.events || 0) + 1; };
    const report = r => Object.assign(h, r);
    try { stopAll.push(impl.start(conn, secretsOf(conn.id), emit, report, log, { dataDir: DATA, emitEvent })); log(`connector ${conn.id} (${conn.kind}): ${conn.points.length} points`); }
    catch (e) { h.error = e.message; log(`connector ${conn.id}: ${e.message}`); }
  }
  config = c;
}
async function pullConfig() {
  const c = await call('GET', `/gateways/${state.gatewayId}/config`);
  if (!config || c.configVersion !== config.configVersion) { log(`settings ${c.configVersion}`); applyConfig(c); }
  return c;
}

// ---------- sending and reporting

let fails = 0, nextTry = 0;
async function sendSome() {
  if (Date.now() < nextTry) { return; }
  buffer.rotate();
  for (;;) {
    const { files, readings, events } = buffer.take(20000);
    if (!files.length) { return; }
    try {
      // both kept before the segments go (sending one again is harmless: a moment, or an event's id, sent twice is kept once)
      const out = readings.length ? await call('POST', `/orgs/${state.orgId}/readings`, { seq: path.basename(files[0]).replace(/\.ready$/, ''), readings: readings.map(([source, t, v]) => ({ source, t, v })) }) : {};
      const ev = events.length ? await call('POST', `/orgs/${state.orgId}/ot-events`, { events }) : {};
      buffer.done(files);
      sent.events = (sent.events || 0) + (ev.states || 0) + (ev.raised || 0) + (ev.cleared || 0);
      sent.readings += out.accepted || 0; sent.lastAt = new Date().toISOString(); sent.lastError = null; fails = 0; nextTry = 0;
    } catch (e) {
      sent.lastError = e.message;
      if (e.status === 400 || e.status === 409) { buffer.reject(files); log(`a batch refused, kept aside: ${e.message}`); continue; }
      fails++;
      const wait = Math.min(60, 5 * 2 ** (fails - 1));
      nextTry = Date.now() + wait * 1000;
      log(`sending: ${e.message}; ${buffer.state().readings} readings kept here, trying again in ${wait} s`);
      return;
    }
  }
}
function statusNow() {
  return { version: VERSION, host: os.hostname(), startedAt: started, configVersion: config?.configVersion || null, buffer: buffer.state(), sent,
           connectors: [...health.entries()].map(([id, h]) => ({ id, ...h })) };
}
/** Its state on its own disk, for people on site (DATA_DIR/status.json), whether or not the platform can be reached. */
function writeStatus() { writeJson(path.join(DATA, 'status.json'), { ...statusNow(), gatewayId: state.gatewayId, at: new Date().toISOString() }); }
async function heartbeat() {
  const s = statusNow();
  const r = await call('POST', `/gateways/${state.gatewayId}/heartbeat`, s);
  if (r.certificate?.renew) { await renew().catch(e => log(`renewing the certificate: ${e.message}`)); }
  if (config && r.configVersion !== config.configVersion) { await pullConfig(); }
}

function every(seconds, fn, name) {
  let busy = false;
  const run = async () => { if (busy) { return; } busy = true; try { await fn(); } catch (e) { if (name) { log(`${name}: ${e.message}`); } } finally { busy = false; } };
  run();
  return setInterval(run, seconds * 1000);
}

async function main() {
  fs.mkdirSync(DATA, { recursive: true });
  log(`deepdive Edge ${VERSION}: read-only, outbound only`);
  if (!state?.gatewayId) { await enrol(); }
  buffer = new SegmentBuffer(DATA);
  // settings first (retried until the platform answers); readings are buffered meanwhile only once connectors run
  for (;;) {
    try { const c = await pullConfig(); buffer.maxBytes = (c.settings?.bufferMaxMB || 2048) * 1024 * 1024; break; }
    catch (e) { log(`settings: ${e.message}; trying again`); if (e.status === 401 || e.status === 403) { await sleep(30000); } else { await sleep(5000); } }
  }
  const s = config.settings || {};
  every(s.sendEverySeconds || 5, async () => { buffer.trim(); await sendSome(); writeStatus(); }, 'send');
  every(s.heartbeatSeconds || 30, heartbeat, 'heartbeat');
  every(s.configEverySeconds || 60, pullConfig, 'settings');
  const stop = () => { log('stopping: the buffer is on disk'); try { buffer.rotate(); } catch { /* fine */ } process.exit(0); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
}

if (require.main === module) { main().catch(e => { log('could not start:', e); process.exit(1); }); }
module.exports = { VERSION };
