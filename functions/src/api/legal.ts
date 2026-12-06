/**
 * The installation's terms of use and privacy notice (security review G1, 2026-11-30; the user's decision of 2026-12-02):
 * the operator's own texts, written or pasted by them, with the operator as controller. deepdive offers no templates
 * and no terms of its own for an installation's users: until the operator publishes theirs, the Operator page and the
 * installation check warn that the installation runs without them, at the operator's risk. (The operator accepts
 * Oceans.ai's Community terms at setup: oceans-community-terms.md, operator.ts.) No installation is run by Oceans.ai.
 *
 *   GET  /v1/legal                       anyone, before signing in: { controller, terms, privacy } as published
 *   GET  /v1/operator/legal              operators: the controller's details, the drafts and what is published
 *   PUT  /v1/operator/legal              { controller?, terms?, privacy? }   drafts and the controller's details
 *   POST /v1/operator/legal/publish      { which: 'terms' | 'privacy' | 'both' }    a new version: people accept again
 *   POST /v1/legal/accept { acceptBy }   signed in: the caller accepts the versions published (acceptBy: the date they saw)
 *
 * Accepting is enforced by the API (legal review 2026-12-02): a person who hasn't accepted the versions published is
 * refused everything but the legal pages, accepting and their own /v1/me (termsGate; live.ts the same for live sets but
 * their own). The acceptance is the server's record (users/<uid>.termsAcceptance: the versions, when, from where) and
 * the audit log's (legal.accept); people can't set it themselves (account.ts). Service accounts aren't people: not gated.
 *
 * Kept in installation/legal: { controller: { name, address, email, dpo, processors, transfers, authority,
 * liability, law }, draft: { terms, privacy }, terms: { text, version, date }, privacy: { text, version, date } }.
 * A text may use {{placeholders}}, filled when it is served: the controller's details, the retention settings, its version.
 */
import { Router } from 'express';
import { AccessError } from '../access';
import { Store } from './store';
import { handler } from './http';
import { requireOperator } from './operator';

const KEY = 'legal';
const text = (v: any, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
export type Which = 'terms' | 'privacy';

const DEFAULTS: Record<string, string> = {
  name: 'The operator of this installation',
  address: '(not given yet)',
  email: '(not given yet)',
  dpo: 'none appointed; write to the privacy contact above',
  processors: 'none: this installation runs on its operator\'s own servers',
  transfers: '',
  authority: '',
  liability: 'Nothing in these terms limits liability that the law does not allow to be limited. Beyond that, liability is as agreed between the operator and your organisation.',
  law: 'These terms are governed by the law of the country where the operator is established.',
};
const FIELDS = Object.keys(DEFAULTS);

/** The retention the installation applies (the purge jobs read the same settings: retention.ts). */
export function retentionText() {
  const n = (k: string, d: number) => { const v = Number(process.env[k]); return Number.isFinite(v) && v >= 0 ? v : d; };
  const audit = n('AUDIT_KEEP_DAYS', 0), ip = n('AUDIT_ADDRESS_DAYS', 90);
  return {
    mailDays: String(n('MAIL_KEEP_DAYS', 30)),
    auditDays: `${audit ? `${audit} days` : 'kept as the installation\'s security record'}; the address and browser of each entry are cleared after ${ip} days`,
    purgeDays: String(n('PURGE_AFTER_DAYS', 30)),
    backupDays: String(n('BACKUP_KEEP_DAYS', 30)),
  };
}

/** A text with its placeholders filled. */
export function filled(body: string, controller: any, version: number, date: string | null, extra: Record<string, string> = {}): string {
  const c: Record<string, string> = {};
  FIELDS.forEach(k => { c[k] = text(controller?.[k], 4000) || DEFAULTS[k]; });
  if (c.authority && !c.authority.startsWith(' ') && !c.authority.startsWith('(')) { c.authority = ` (${c.authority})`; }
  const r = retentionText();
  return String(body || '').replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m, k: string) => {
    if (k.startsWith('controller.')) { return c[k.slice(11)] ?? ''; }
    if (k.startsWith('retention.')) { return (r as any)[k.slice(10)] ?? ''; }
    if (k in extra) { return extra[k]; }
    if (k === 'version') { return version ? String(version) : 'draft'; }
    if (k === 'date') { return date ? date.slice(0, 10) : '(not published yet)'; }
    return '';
  }).replace(/\n{3,}/g, '\n\n');
}

async function current(store: Store): Promise<any> {
  return (await store.records.get('installation', KEY).catch(() => null)) || {};
}

/** What everyone reads: the published texts (none until the operator publishes them), filled. */
export async function published(store: Store) {
  const l = await current(store);
  const extra = { 'maps.line': await require('../maps-settings').mapsLine(store) };
  const one = (w: Which) => {
    const p = l[w];
    const date = p?.date ? new Date(p.date).toISOString() : null;
    return { version: p?.version || 0, date, text: p?.text ? filled(p.text, l.controller, p.version || 0, date, extra) : '' };
  };
  const c = l.controller || {};
  return { controller: { name: text(c.name, 300) || null, email: text(c.email, 300) || null }, terms: one('terms'), privacy: one('privacy'),
           // the date people accept against: the newest of the two published versions
           acceptBy: [l.terms?.date, l.privacy?.date].filter(Boolean).map((d: any) => new Date(d).toISOString()).sort().pop() || null };
}

async function forOperator(store: Store) {
  const l = await current(store);
  return { controller: Object.fromEntries(FIELDS.map(k => [k, text(l.controller?.[k], 4000)])), defaults: DEFAULTS,
           draft: { terms: l.draft?.terms ?? l.terms?.text ?? '', privacy: l.draft?.privacy ?? l.privacy?.text ?? '' },
           published: { terms: l.terms ? { version: l.terms.version, date: l.terms.date } : null, privacy: l.privacy ? { version: l.privacy.version, date: l.privacy.date } : null },
           retention: retentionText() };
}

/** Whether the installation says who its controller is and has published both texts (the installation check). */
export async function legalState(store: Store): Promise<{ ok: boolean, missing: string[] }> {
  const l = await current(store);
  const missing: string[] = [];
  if (!text(l.controller?.name, 300)) { missing.push('the controller\'s name'); }
  if (!text(l.controller?.email, 300)) { missing.push('a privacy contact'); }
  if (!l.terms?.version) { missing.push('the terms of use published'); }
  if (!l.privacy?.version) { missing.push('the privacy notice published'); }
  return { ok: !missing.length, missing };
}

/** A new version of the texts published (the drafts, else what is published); the controller's
 *  details first when given (the setup wizard's). Everyone accepts again. */
export async function publishLegal(store: Store, uid: string, which: Which[], controller?: any) {
  const cur = await current(store);
  if (controller) { cur.controller = { ...(cur.controller || {}), ...Object.fromEntries(FIELDS.filter(k => controller[k] !== undefined).map(k => [k, text(controller[k], 4000)])) }; }
  if (!text(cur.controller?.name, 300) || !text(cur.controller?.email, 300)) { throw new AccessError(400, 'Say who the controller is first: its name and a privacy contact'); }
  const now = new Date().toISOString();
  const next: any = { ...cur };
  for (const w of which) {
    const body = String(cur.draft?.[w] ?? cur[w]?.text ?? '');
    if (!body.trim()) { throw new AccessError(400, `Write your ${w === 'terms' ? 'terms of use' : 'privacy notice'} first (or paste your own)`); }
    next[w] = { text: body, version: (cur[w]?.version || 0) + 1, date: now, by: uid };
    if (next.draft) { delete next.draft[w]; }
  }
  await store.records.create('installation', KEY, next).catch(() => store.records.update('installation', KEY, () => next));
  legalCache = null;
}

// ------------------------------------------------------------------------------------- Oceans.ai's own terms

/** Oceans.ai's terms for what it provides (profiles/legal/oceans-<which>-terms.md): the Community terms operators accept
 *  at setup, the licence's (with the access to the official images) and shared training's; and Oceans.ai's
 *  privacy notice for deepdive (oceans-privacy-notice.md). Their version is on their first line. */
export const OCEANS_TERMS = ['community', 'licence', 'shared-training', 'privacy'] as const;
const OCEANS_FILE: Record<string, string> = { privacy: 'oceans-privacy-notice.md' };
export type OceansTerms = typeof OCEANS_TERMS[number];
export function oceansTerms(which: string): { which: string, version: number, date: string | null, title: string, text: string } | null {
  if (!(OCEANS_TERMS as readonly string[]).includes(which)) { return null; }
  const fs = require('fs'), path = require('path');
  const root = process.env.LIBRARY_DIR || path.resolve(__dirname, '..', '..', '..', 'profiles');
  let body = '';
  try { body = fs.readFileSync(path.join(root, 'legal', OCEANS_FILE[which] || `oceans-${which}-terms.md`), 'utf8'); } catch { return null; }
  const m = body.match(/^<!--\s*version:\s*(\d+),\s*(\d{4}-\d{2}-\d{2})[^>]*-->\s*/);
  const rest = m ? body.slice(m[0].length) : body;
  const t = rest.match(/^#\s+(.+)$/m);
  return { which, version: m ? Number(m[1]) : 1, date: m ? m[2] : null, title: t ? t[1].trim() : which, text: rest.replace(/^#\s+.+\n+/, '') };
}

/** That the caller accepted these Oceans.ai terms as they are now: { version } given matches; the record to keep. */
export function acceptedOceans(which: OceansTerms, given: any, uid: string) {
  const t = oceansTerms(which);
  if (!t) { throw new AccessError(500, `The ${which} terms are missing from this installation`); }
  if (Number(given) !== t.version) {
    throw Object.assign(new AccessError(400, `Accept ${t.title} (version ${t.version}) first`), { code: 'oceans-terms-required', which, version: t.version });
  }
  return { which, version: t.version, by: uid, at: new Date().toISOString() };
}

// ---------------------------------------------------------------------------------------------------- accepting

let legalCache: { at: number, v: any } | null = null;
/** What is published (cached for 30 seconds; publishing clears it). */
async function publishedCached(store: Store) {
  if (!legalCache || Date.now() - legalCache.at > 30000) { legalCache = { at: Date.now(), v: await published(store) }; }
  return legalCache.v;
}
const timeOf = (v: any): number | null => {
  const t = v?.$time ? Date.parse(v.$time) : v instanceof Date ? v.getTime() : typeof v === 'string' ? Date.parse(v) : typeof v?.toDate === 'function' ? v.toDate().getTime() : null;
  return Number.isFinite(t) ? t : null;
};
const accepted = new Map<string, number>();       // uid → the acceptBy they accepted (a minute's cache; accepting sets it)

/** What the caller still has to accept (the date of the versions published), or null. */
export async function termsPending(store: Store, uid: string): Promise<string | null> {
  const p = await publishedCached(store);
  const by = p.acceptBy ? Date.parse(p.acceptBy) : null;
  if (!by || !uid) { return null; }
  if ((accepted.get(uid) || 0) >= by) { return null; }
  const u: any = await store.records.get('users', uid).catch(() => null);
  const had = timeOf(u?.termsAccepted);
  if (had !== null && had >= by) { accepted.set(uid, had); setTimeout(() => accepted.delete(uid), 60000).unref?.(); return null; }
  return p.acceptBy;
}

/** The API's own check: people who haven't accepted the versions published get the legal pages, accepting and their
 *  own /v1/me, nothing else (451, terms-required). Service accounts aren't people. */
export function termsGate(store: Store) {
  const open = /^\/v1\/(legal(\/|$)|me(\/|$)|version$)/;
  return (req: any, res: any, next: any) => {
    if (res.locals.service || !res.locals.uid || open.test(req.baseUrl + req.path)) { next(); return; }
    termsPending(store, res.locals.uid).then(by => {
      if (!by) { next(); return; }
      res.status(451).json({ code: 'terms-required', acceptBy: by, message: 'Accept the terms of use and the privacy notice of this installation first' });
    }).catch(e => { console.warn('terms check', e?.message || e); next(); });
  };
}

/** The caller accepts the versions published: the server's record (and the audit log's). */
export async function acceptTerms(store: Store, uid: string, b: any, ip: string | null, ua: string | null) {
  const p = await published(store);
  if (!p.acceptBy) { return { accepted: false, nothing: true }; }
  if (String(b?.acceptBy || '') !== p.acceptBy) {
    throw Object.assign(new AccessError(409, 'The terms changed while you read them: read the new version'), { code: 'terms-changed' });
  }
  const at = new Date().toISOString();
  const by = String(p.acceptBy);
  await store.records.update('users', uid, () => ({ termsAccepted: new Date(by), termsAcceptedCurrentTime: new Date(at),
    termsAcceptance: { termsVersion: p.terms.version, privacyVersion: p.privacy.version, acceptBy: p.acceptBy, at, ip, userAgent: ua } }));
  accepted.set(uid, Date.parse(by));
  return { accepted: true, termsVersion: p.terms.version, privacyVersion: p.privacy.version, at };
}

export function legalRoutes(store: Store): { open: Router, operator: Router, signedIn: Router } {
  const open = Router(), operator = Router(), signedIn = Router();
  signedIn.post('/accept', handler(async (req, res) => {
    res.json(await acceptTerms(store, res.locals.uid, req.body, require('../ip-allow').clientIp(req), String(req.get('user-agent') || '').slice(0, 200) || null));
  }));
  open.get('/', handler(async (_req, res) => { res.json(await published(store)); }));
  // Oceans.ai's own terms (the Community terms, the licence's, shared training's, the privacy notice): readable by anyone, before signing in
  open.get('/oceans/:which', handler(async (req, res) => {
    const t = oceansTerms(req.params.which);
    if (!t) { throw new AccessError(404, 'No such terms'); }
    res.json(t);
  }));

  operator.get('/legal', handler(async (_req, res) => { await requireOperator(store, res.locals.uid); res.json(await forOperator(store)); }));
  operator.put('/legal', handler(async (req, res) => {
    await requireOperator(store, res.locals.uid);
    const b = req.body || {};
    const cur = await current(store);
    const next: any = { ...cur };
    if (b.mode !== undefined && b.mode !== 'own') { throw new AccessError(400, 'An installation\'s terms are its operator\'s own'); }
    delete next.mode; delete next.oceansDate;
    if (b.controller !== undefined) { next.controller = Object.fromEntries(FIELDS.map(k => [k, text(b.controller?.[k] ?? cur.controller?.[k], 4000)])); }
    for (const w of ['terms', 'privacy'] as Which[]) {
      if (b[w] !== undefined) {
        if (typeof b[w] !== 'string' || b[w].length > 60000) { throw new AccessError(400, `${w}: the text, up to 60,000 characters`); }
        next.draft = { ...(next.draft || {}), [w]: b[w] };
      }
    }
    next.updatedBy = res.locals.uid; next.updatedAt = new Date().toISOString();
    await store.records.create('installation', KEY, next).catch(() => store.records.update('installation', KEY, () => next));
    legalCache = null;
    res.json(await forOperator(store));
  }));
  operator.post('/legal/publish', handler(async (req, res) => {
    await requireOperator(store, res.locals.uid);
    const which: Which[] = req.body?.which === 'terms' ? ['terms'] : req.body?.which === 'privacy' ? ['privacy'] : ['terms', 'privacy'];
    await publishLegal(store, res.locals.uid, which);
    res.json(await forOperator(store));
  }));
  // the retention steps now, rather than at night (retention.ts): for testing, and after changing the settings
  operator.post('/retention/run', handler(async (req, res) => {
    await requireOperator(store, res.locals.uid);
    // { only: [ids] }: purge only these deleted inspections or assets (the rest waits for the night)
    const only = Array.isArray(req.body?.only) ? req.body.only.map(String).slice(0, 100) : null;
    res.json(await require('../retention').runRetention(store, only));
  }));
  return { open, operator, signedIn };
}
