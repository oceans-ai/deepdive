/**
 * The deepdive download gatekeeper (Phase A item 3, 2026-12-02; registry/README.md): a Cloudflare Worker at
 * get.oceansai.tech and registry.oceansai.tech.
 *
 *   GET  /  or /install.sh        the one-line installer (deploy/get.sh of the newest release)
 *   GET  /bundle/<version|latest> the install bundle of a release (a redirect to its GitHub release file)
 *   GET  /sums/<version|latest>   that release's SHA256SUMS (the bundle's and get.sh's checksums)
 *   POST /register { installation, email, version?, edition? }   "Keep me informed" (setup wizard; optional)
 *   POST /support  { installation, edition, version, licence?, contact: { name, email, phone?, organisation? },
 *                    services: [..], note }   a request to Oceans.ai for support (Operator › Installation: Community
 *                                 buys support, Professional asks for more), emailed to SUPPORT_TO with the operator's
 *                                 email as Reply-To; kept 180 days; at most 5 a day per installation, 20 per address
 *   GET  /token                   Docker's sign-in: user = the installation id, password = its licence
 *   GET|HEAD /v2/...              pulls of the official images, passed through to the private registry
 *
 * The licence is the download credential: no token to issue or keep per customer. A licence Oceans.ai signs (and that
 * hasn't expired past its grace, isn't blocked, is for the installation signing in) can pull the official images; the
 * Worker pulls them from the private registry with Oceans.ai's own credential, which customers never see.
 *
 * Settings (wrangler.toml [vars]; secrets with `wrangler secret put`):
 *   PUBLIC_URL      https://registry.oceansai.tech (Docker's sign-in address is PUBLIC_URL/token)
 *   UPSTREAM        https://ghcr.io     UPSTREAM_PREFIX  oceans-ai/deepdive-official/   (deepdive/<image> → that + <image>)
 *   IMAGES          platform            the official images (comma separated); nothing else can be pulled here
 *   GITHUB_REPO     oceans-ai/deepdive  (the installer and bundles: its releases)
 *   secrets: UPSTREAM_USER, UPSTREAM_TOKEN (read:packages), TOKEN_SECRET (signs Docker tokens)
 *   SUPPORT_TO      support@oceansai.tech (where support requests go); SUPPORT_FROM  the sender, on deepdive-oceansai.tech's Email Routing
 *   send_email SUPPORT_MAIL: Cloudflare Email Routing's binding (SUPPORT_TO a verified destination)
 *   KV DEEPDIVE: blocked:<licence id> (revoked), register:<installation>, support:<id>, support-n:<installation|ip>:<day>,
 *                download:<day>:<licence id>:<installation>:<image>:<version> (12 months), salt:<day> (two days)
 *
 * Downloads of the official images are recorded (Oceans.ai's privacy notice, version 2, 2026-12-06): the licence, the
 * installation, the image and its version, by day, with how many times and from how many different places. The network
 * address is never stored: only a one-way code of it under a salt made for that day and dropped two days later, so a
 * code can't be traced back to an address, nor matched across days.
 *
 * No self-serve trials: a trial is an evaluation licence Oceans.ai issues by hand, on request (2026-12-02).
 */

const PREFIX = 'deepdive-licence-1';
// Oceans.ai's licence keys (raw Ed25519, base64): the same as the platform's (functions/src/licence.ts)
const KEYS = {
  'oceans-2026-12': 'LU6mAUOPAENBpD2y+K9lHk4W1vgtdOLIVOc3mju5VFs=',
};
const GRACE_DAYS = 14;
const TOKEN_SECONDS = 3600;

const enc = new TextEncoder();
const b64 = (u8) => btoa(String.fromCharCode(...new Uint8Array(u8)));
const unb64 = (s) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const b64u = (u8) => b64(u8).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => unb64(String(s).replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - String(s).length % 4) % 4));
const today = () => new Date().toISOString().slice(0, 10);
const days = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const dockerError = (status, code, message, headers = {}) => json({ errors: [{ code, message }] }, status, headers);

/** A licence checked: its payload, or why it can't download. */
export async function checkLicence(text, env, installation) {
  const parts = String(text || '').trim().replace(/\s+/g, '').split('.');
  if (parts.length !== 3 || parts[0] !== PREFIX) { return { ok: false, why: 'not a deepdive licence' }; }
  let p;
  try { p = JSON.parse(new TextDecoder().decode(unb64u(parts[1]))); } catch { return { ok: false, why: 'a damaged licence' }; }
  const raw = KEYS[p?.kid];
  if (!raw) { return { ok: false, why: 'signed with a key this service doesn\'t know' }; }
  const key = await crypto.subtle.importKey('raw', unb64(raw), { name: 'Ed25519' }, false, ['verify']);
  if (!(await crypto.subtle.verify('Ed25519', key, unb64u(parts[2]), enc.encode(`${parts[0]}.${parts[1]}`)))) { return { ok: false, why: 'a licence whose signature doesn\'t match' }; }
  if (!['professional', 'enterprise'].includes(p.edition)) { return { ok: false, why: 'a licence for no edition with official images' }; }
  if (days(today(), p.expires) < -GRACE_DAYS) { return { ok: false, why: `a licence that expired on ${p.expires}` }; }
  if (p.installation && installation && p.installation !== installation) { return { ok: false, why: 'a licence for another installation' }; }
  if (env.DEEPDIVE && await env.DEEPDIVE.get(`blocked:${p.id}`)) { return { ok: false, why: 'a licence that has been revoked' }; }
  return { ok: true, payload: p };
}

async function hmac(env, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(env.TOKEN_SECRET || ''), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}
async function makeToken(env, claims) {
  const body = b64u(enc.encode(JSON.stringify(claims)));
  return `${body}.${await hmac(env, body)}`;
}
async function readToken(env, auth) {
  const m = String(auth || '').match(/^Bearer\s+([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/);
  if (!m || !env.TOKEN_SECRET || await hmac(env, m[1]) !== m[2]) { return null; }
  try {
    const c = JSON.parse(new TextDecoder().decode(unb64u(m[1])));
    return c.exp > Date.now() / 1000 ? c : null;
  } catch { return null; }
}

const images = (env) => String(env.IMAGES || 'platform').split(',').map(s => s.trim()).filter(Boolean);
const challenge = (env, scope) => ({ 'www-authenticate': `Bearer realm="${env.PUBLIC_URL}/token",service="deepdive"${scope ? `,scope="${scope}"` : ''}`,
                                     'docker-distribution-api-version': 'registry/2.0' });

/** Docker's sign-in (the token service): Basic <installation>:<licence>, the images asked for (pull only). */
async function token(request, env) {
  const m = String(request.headers.get('authorization') || '').match(/^Basic\s+(.+)$/);
  if (!m) { return dockerError(401, 'UNAUTHORIZED', 'Sign in with your installation id and licence (./deepdive upgrade does it)', challenge(env)); }
  let user = '', pass = '';
  try { const t = atob(m[1]); const i = t.indexOf(':'); user = t.slice(0, i); pass = t.slice(i + 1); } catch { /* below */ }
  const r = await checkLicence(pass, env, user);
  if (!r.ok) { return dockerError(401, 'UNAUTHORIZED', `Not allowed: ${r.why}. Operator › Edition in deepdive says what to do.`, challenge(env)); }
  const url = new URL(request.url);
  const repos = url.searchParams.getAll('scope').map(s => s.match(/^repository:deepdive\/([a-z0-9._-]+):([a-z,*]+)$/)).filter(Boolean)
    .filter(x => images(env).includes(x[1])).map(x => x[1]);
  const t = await makeToken(env, { sub: r.payload.id, inst: user, ed: r.payload.edition, repos, exp: Math.floor(Date.now() / 1000) + TOKEN_SECONDS });
  return json({ token: t, access_token: t, expires_in: TOKEN_SECONDS, issued_at: new Date().toISOString() });
}

let upstreamAuth = new Map();
/** A request to the private registry, signed in with Oceans.ai's credential (a Bearer token fetched when it asks). */
async function upstream(env, path, request) {
  const url = `${env.UPSTREAM}${path}`;
  const headers = new Headers();
  for (const h of ['accept', 'range']) { if (request.headers.get(h)) { headers.set(h, request.headers.get(h)); } }
  const repo = (path.match(/^\/v2\/(.+?)\/(manifests|blobs|tags)\//) || [])[1] || '';
  const go = () => fetch(url, { method: request.method, headers, redirect: 'manual' });
  if (upstreamAuth.get(repo)) { headers.set('authorization', upstreamAuth.get(repo)); }
  let res = await go();
  if (res.status === 401) {
    const ch = res.headers.get('www-authenticate') || '';
    const basic = `Basic ${btoa(`${env.UPSTREAM_USER || ''}:${env.UPSTREAM_TOKEN || ''}`)}`;
    if (/^Bearer/i.test(ch)) {
      const realm = (ch.match(/realm="([^"]+)"/) || [])[1], service = (ch.match(/service="([^"]+)"/) || [])[1];
      const t = await fetch(`${realm}?service=${encodeURIComponent(service || '')}&scope=${encodeURIComponent(`repository:${repo}:pull`)}`, { headers: { authorization: basic } });
      const j = t.ok ? await t.json() : {};
      upstreamAuth.set(repo, `Bearer ${j.token || j.access_token || ''}`);
    } else {
      upstreamAuth.set(repo, basic);
    }
    headers.set('authorization', upstreamAuth.get(repo));
    res = await go();
  }
  return res;
}

/** A pull: the token's, of an official image, passed through (a blob's redirect to the store goes back as it is). */
async function pull(request, env, url, ctx) {
  const m = url.pathname.match(/^\/v2\/deepdive\/([a-z0-9._-]+)\/(manifests|blobs|tags)\/(.+)$/);
  const claims = await readToken(env, request.headers.get('authorization'));
  if (url.pathname === '/v2/' || url.pathname === '/v2') {
    return claims ? json({}, 200, { 'docker-distribution-api-version': 'registry/2.0' }) : dockerError(401, 'UNAUTHORIZED', 'Sign in first', challenge(env));
  }
  if (!m || !images(env).includes(m[1])) { return dockerError(404, 'NAME_UNKNOWN', 'Not an official deepdive image'); }
  if (!['GET', 'HEAD'].includes(request.method)) { return dockerError(405, 'UNSUPPORTED', 'Pull only'); }
  if (!claims || !(claims.repos || []).includes(m[1])) { return dockerError(401, 'UNAUTHORIZED', 'Sign in first', challenge(env, `repository:deepdive/${m[1]}:pull`)); }
  if (env.DEEPDIVE && await env.DEEPDIVE.get(`blocked:${claims.sub}`)) { return dockerError(403, 'DENIED', 'This licence has been revoked'); }
  const res = await upstream(env, `/v2/${env.UPSTREAM_PREFIX}${m[1]}/${m[2]}/${m[3]}`, request);
  const out = new Headers();
  for (const h of ['content-type', 'content-length', 'docker-content-digest', 'location', 'etag', 'accept-ranges', 'content-range']) {
    if (res.headers.get(h)) { out.set(h, res.headers.get(h)); }
  }
  out.set('docker-distribution-api-version', 'registry/2.0');
  if (m[2] === 'manifests' && res.ok && !m[3].startsWith('sha256:')) {        // a version asked for (not a layer or a digest)
    const rec = recordDownload(env, request, claims, m[1], m[3]).catch(() => { /* never stops a download */ });
    if (ctx && ctx.waitUntil) { ctx.waitUntil(rec); } else { await rec; }
  }
  return new Response(request.method === 'HEAD' ? null : res.body, { status: res.status, headers: out });
}

/** A download of an official image, by day (see the top): kept 12 months; the network address only as a one-way code
 *  under the day's salt, to count different places. */
async function recordDownload(env, request, claims, image, version) {
  if (!env.DEEPDIVE) { return; }
  const day = today();
  let salt = await env.DEEPDIVE.get(`salt:${day}`);
  if (!salt) { salt = b64(crypto.getRandomValues(new Uint8Array(16))); await env.DEEPDIVE.put(`salt:${day}`, salt, { expirationTtl: 2 * 86400 }); }
  const ip = request.headers.get('cf-connecting-ip') || '';
  const code = [...new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(`${salt}|${ip}`)))].slice(0, 6).map(b => b.toString(16).padStart(2, '0')).join('');
  const key = `download:${day}:${claims.sub}:${claims.inst}:${image}:${String(version).slice(0, 60)}`;
  let r = {};
  try { r = JSON.parse(await env.DEEPDIVE.get(key) || '{}'); } catch { /* a new record */ }
  const places = Array.isArray(r.places) ? r.places : [];
  if (!places.includes(code) && places.length < 50) { places.push(code); }
  await env.DEEPDIVE.put(key, JSON.stringify({ times: (r.times || 0) + 1, places }), { expirationTtl: 366 * 86400 });
}

/** "Keep me informed": an installation's email for news of updates (optional, the setup wizard asks). */
async function register(request, env) {
  if (!env.DEEPDIVE) { return json({ ok: false }, 503); }
  let b = {};
  try { b = await request.json(); } catch { /* below */ }
  const installation = String(b.installation || ''), email = String(b.email || '').trim().toLowerCase();
  if (!/^inst-[0-9a-f-]{36}$/.test(installation) || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { return json({ message: 'An installation id and an email are needed' }, 400); }
  await env.DEEPDIVE.put(`register:${installation}`, JSON.stringify({ email, version: String(b.version || '').slice(0, 20), edition: String(b.edition || '').slice(0, 20), at: new Date().toISOString() }));
  return json({ ok: true });
}

/** What an operator may ask Oceans.ai for (the platform shows the edition's list: functions/src/api/support-requests.ts). */
export const SUPPORT_SERVICES = {
  'support-plan': 'A support plan', 'setup': 'Help setting up', 'migration': 'Moving data from another system',
  'training-pilot': 'The AI training pilot', 'report-import': 'Importing old reports', 'out-of-hours': 'Support beyond business hours',
  'on-site': 'On-site help', 'extra-hours': 'Extra support hours', 'custom-import': 'A custom import', 'upgrade': 'Upgrading the edition', 'other': 'Something else',
};
const b64utf8 = (t) => b64(enc.encode(t));
const header = (t) => /^[\x20-\x7e]*$/.test(t) ? t : `=?UTF-8?B?${b64utf8(t)}?=`;
const clean = (v, n) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, n);

/** A day's count under a key, at most `max` (KV, kept two days). */
async function within(env, key, max) {
  const n = Number(await env.DEEPDIVE.get(key) || 0);
  if (n >= max) { return false; }
  await env.DEEPDIVE.put(key, String(n + 1), { expirationTtl: 2 * 86400 });
  return true;
}

/** A support request from an installation's operator: checked, kept, emailed to Oceans.ai (SUPPORT_TO). */
async function support(request, env) {
  if (!env.DEEPDIVE || !env.SUPPORT_MAIL || !env.SUPPORT_TO) { return json({ message: 'Support requests are not taken here: email Oceans.ai instead' }, 503); }
  let b = {};
  try { b = await request.json(); } catch { /* below */ }
  const installation = String(b.installation || ''), c = b.contact || {};
  const email = clean(c.email, 200).toLowerCase(), name = clean(c.name, 120);
  const services = (Array.isArray(b.services) ? b.services : []).filter(x => SUPPORT_SERVICES[x]).slice(0, 12);
  const note = String(b.note || '').slice(0, 4000);
  if (!/^inst-[0-9a-f-]{36}$/.test(installation) || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !name) { return json({ message: 'An installation id, your name and your email are needed' }, 400); }
  if (!services.length && !note.trim()) { return json({ message: 'Say what you need: one of the services, or a note' }, 400); }
  const day = today(), ip = request.headers.get('cf-connecting-ip') || 'unknown';
  if (!(await within(env, `support-n:${installation}:${day}`, 5)) || !(await within(env, `support-n:${ip}:${day}`, 20))) {
    return json({ message: 'Too many requests today: email Oceans.ai instead' }, 429);
  }
  const id = `sr-${crypto.randomUUID()}`, at = new Date().toISOString();
  const edition = clean(b.edition, 20), version = clean(b.version, 20), lic = b.licence || {};
  const rec = { id, at, installation, edition, version, licence: lic.id ? { id: clean(lic.id, 80), customer: clean(lic.customer, 200), expires: clean(lic.expires, 10) } : null,
                contact: { name, email, phone: clean(c.phone, 40), organisation: clean(c.organisation, 200) }, services, note };
  await env.DEEPDIVE.put(`support:${id}`, JSON.stringify(rec), { expirationTtl: 180 * 86400 });
  const ask = edition === 'community' ? 'buy support' : 'more support';
  const text = [
    `A ${edition || 'deepdive'} installation asks for ${ask}.`, '',
    `From: ${name} <${email}>${rec.contact.phone ? `, ${rec.contact.phone}` : ''}${rec.contact.organisation ? `, ${rec.contact.organisation}` : ''}`,
    `Installation: ${installation}`, `Edition: ${edition || '?'}   Version: ${version || '?'}`,
    rec.licence ? `Licence: ${rec.licence.id} (${rec.licence.customer || 'no customer'}, until ${rec.licence.expires || '?'})` : 'Licence: none',
    '', 'Asks for:', ...(services.length ? services.map(x => `- ${SUPPORT_SERVICES[x]}`) : ['- (see the note)']),
    '', 'Note:', note.trim() || '(none)', '', `Request ${id}, ${at}. Reply to this email to answer ${name}.`,
  ].join('\r\n');
  const from = env.SUPPORT_FROM || 'deepdive-support@deepdive-oceansai.tech';
  const raw = [
    `From: deepdive <${from}>`, `To: ${env.SUPPORT_TO}`, `Reply-To: ${header(name)} <${email}>`,
    `Subject: ${header(`deepdive ${edition || ''} support request: ${rec.contact.organisation || name}`.replace(/\s+/g, ' '))}`,
    `Date: ${new Date().toUTCString()}`, `Message-ID: <${id}@oceansai.tech>`, 'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64utf8(text).replace(/(.{76})/g, '$1\r\n'),
  ].join('\r\n');
  const EmailMessage = env.EmailMessage || (await import('cloudflare:email')).EmailMessage;
  try { await env.SUPPORT_MAIL.send(new EmailMessage(from, env.SUPPORT_TO, raw)); }
  catch { return json({ message: 'Your request could not be passed on just now: email Oceans.ai instead', id }, 502); }
  return json({ ok: true, id });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/v2')) { return await pull(request, env, url, ctx); }
      if (url.pathname === '/token') { return await token(request, env); }
      if (url.pathname === '/register' && request.method === 'POST') { return await register(request, env); }
      if (url.pathname === '/support' && request.method === 'POST') { return await support(request, env); }
      if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/install.sh')) {
        const r = await fetch(`https://github.com/${env.GITHUB_REPO}/releases/latest/download/get.sh`);
        return new Response(r.ok ? r.body : '#!/bin/sh\necho "The installer is not available just now: try again shortly." >&2; exit 1\n',
                            { status: r.ok ? 200 : 503, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'max-age=300' } });
      }
      // a release's files: the install bundle, and SHA256SUMS (the bundle's and get.sh's checksums, checked by the installer)
      const b = url.pathname.match(/^\/(bundle|sums)\/(latest|v?\d+\.\d+\.\d+)$/);
      if (request.method === 'GET' && b) {
        const where = b[2] === 'latest' ? 'latest/download' : `download/v${b[2].replace(/^v/, '')}`;
        return Response.redirect(`https://github.com/${env.GITHUB_REPO}/releases/${where}/${b[1] === 'sums' ? 'SHA256SUMS' : 'deepdive-install.tar.gz'}`, 302);
      }
      return json({ message: 'Not found' }, 404);
    } catch (e) {
      return json({ message: 'Something went wrong here: try again shortly' }, 500);
    }
  },
};
