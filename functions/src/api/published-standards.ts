/**
 * Published standards in the standards assistant: switched on or off by the installation's operators (the Operator page,
 * Published standards; docs/STANDARDS-ASSISTANT.md). Off by default. The organisation running the installation decides,
 * with its own legal advisers: to switch it on, an operator accepts the words in ../published-standards-terms.ts, giving
 * their name, role and organisation. The server records who, when, the words and their version, and keeps the history of
 * every change. New words (a higher TERMS_VERSION) switch it off until they are accepted.
 *
 * STANDARDS_ASSISTANT_PUBLISHED=off on the server keeps it off whatever the operators choose (oceans.ai's hosted service,
 * or a customer who wants it locked).
 *
 *   GET  /v1/operator/published-standards   (operators) whether it is on, the words to accept, the record and its history
 *   POST /v1/operator/published-standards   (operators) { on: true, name, role, organisation, version, ticked: [true…] }
 *                                           or { on: false, reason? }
 */
import { Router } from 'express';
import { AccessError } from '../access';
import { requireOperator } from './operator';
import { Store } from './store';
import { handler } from './http';
import { MAKER, TERMS, TERMS_VERSION, termsFor } from '../published-standards-terms';

const fail = (status: number, message: string) => new AccessError(status, message);
const text = (v: any, n: number) => typeof v === 'string' ? v.trim().slice(0, n) : '';
const ID = 'published-standards';
const HISTORY = 50;

export const forcedOff = () => String(process.env.STANDARDS_ASSISTANT_PUBLISHED || '').toLowerCase() === 'off';

const iso = (v: any): string | null => {
  if (!v) { return null; }
  const t = new Date(v?.$time || (typeof v?.toDate === 'function' ? v.toDate() : v));
  return Number.isNaN(t.getTime()) ? null : t.toISOString();
};

async function record(store: Store): Promise<any> {
  return (await store.records.get('installation', ID).catch(() => null)) || null;
}

/** Whether organisations here may upload published standards now; with the switch that allowed it (kept on each upload). */
export async function publishedSwitch(store: Store): Promise<{ on: boolean, by: { uid: string, name: string, organisation: string, at: any, version: number } | null }> {
  if (forcedOff()) { return { on: false, by: null }; }
  const r = await record(store);
  if (!r?.on || r.version !== TERMS_VERSION) { return { on: false, by: null }; }
  return { on: true, by: { uid: r.by?.uid, name: r.by?.name, organisation: r.by?.organisation, at: r.at, version: r.version } };
}

export async function publishedOverview(store: Store, uid: string) {
  await requireOperator(store, uid);
  const r = await record(store);
  const stale = !!r?.on && r.version !== TERMS_VERSION;
  return {
    on: !forcedOff() && !!r?.on && !stale,
    forcedOff: forcedOff(),
    stale,                       // switched on under older words: off until the new ones are accepted
    maker: MAKER,
    terms: { version: TERMS_VERSION, words: TERMS },
    record: r ? { on: !!r.on, at: iso(r.at), by: r.by || null, version: r.version ?? null, words: r.words || null, reason: r.reason || null } : null,
    history: (r?.history || []).map((h: any) => ({ ...h, at: iso(h.at) })),
  };
}

export async function setPublished(store: Store, uid: string, b: any) {
  await requireOperator(store, uid);
  const r = await record(store);
  const user = await store.records.get('users', uid).catch(() => null);
  const email = text(user?.email, 254) || null;
  const now = store.now();
  let next: any;
  if (b?.on === true) {
    if (forcedOff()) { throw fail(409, 'The server keeps published standards off (STANDARDS_ASSISTANT_PUBLISHED=off)'); }
    const name = text(b?.name, 120), role = text(b?.role, 120), organisation = text(b?.organisation, 160);
    if (!name || !role || !organisation) { throw fail(400, 'Your name, your role and the organisation running this installation are needed'); }
    const ticked = Array.isArray(b?.ticked) ? b.ticked : [];
    if (b?.version !== TERMS_VERSION || ticked.length !== TERMS.length || !ticked.every((t: any) => t === true)) {
      throw fail(400, 'Every statement must be accepted (the words may have changed: reload the page)');
    }
    next = { on: true, at: now, version: TERMS_VERSION, words: termsFor(organisation), by: { uid, email, name, role, organisation }, reason: null };
  } else if (b?.on === false) {
    next = { on: false, at: now, version: r?.version ?? null, words: null, by: { uid, email, name: text(b?.name, 120) || text(user?.displayName, 120) || null },
             reason: text(b?.reason, 300) || null };
  } else {
    throw fail(400, 'on: true or false');
  }
  const entry = { on: next.on, at: new Date(),   // a plain time: a stored array can't hold the store's now()
                  version: next.version, by: next.by, reason: next.reason, words: next.words };
  const history = [entry, ...(r?.history || [])].slice(0, HISTORY);
  await store.records.transaction(async tx => { tx.set('installation', ID, { ...next, history }); });
  return publishedOverview(store, uid);
}

export function publishedStandardsRoutes(store: Store): Router {
  const r = Router();
  r.get('/v1/operator/published-standards', handler(async (_req, res) => { res.json(await publishedOverview(store, res.locals.uid)); }));
  r.post('/v1/operator/published-standards', handler(async (req, res) => { res.json(await setPublished(store, res.locals.uid, req.body)); }));
  return r;
}
