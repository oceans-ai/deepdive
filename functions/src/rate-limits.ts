/**
 * Rate limits and quotas on the API (integrations plan I1, docs/INTEGRATIONS-PLAN.md; docs/API-LIMITS.md).
 *
 *   per minute   every signed-in caller has a bucket refilled evenly over a minute (bursts up to the limit): people a
 *                generous one (the app is never slowed), service accounts one by the installation's edition
 *   per day      an organisation's service accounts together have a day's quota (UTC days) by edition; counted in
 *                Postgres (api_usage, one record per organisation and day), so all the API's instances and restarts
 *                share it; each instance adds what it counted every few seconds
 *
 * Defaults by edition, changed by the operator (installation record 'rate-limits'); an organisation can be given its
 * own (organisations.apiLimits: a contract). 0 or null per day: no quota.
 *
 * Each answer says where the caller stands (RateLimit-Policy, RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset;
 * for service accounts X-Quota-Limit, X-Quota-Remaining, X-Quota-Reset); over a limit: 429 with Retry-After and
 * { error, code: 'rate-limited' | 'quota-exceeded', retryAfter }.
 */
import { Store } from './api/store';
import { editionTier } from './api/install-checks';

export type Tier = 'community' | 'professional' | 'enterprise';
export interface ServiceLimits { perMinute: number; perDay: number | null; }
export interface RateLimits { people: { perMinute: number }; service: Record<Tier, ServiceLimits>; }

export const DEFAULT_LIMITS: RateLimits = {
  people: { perMinute: 3000 },
  service: {
    community: { perMinute: 60, perDay: 5000 },
    professional: { perMinute: 600, perDay: 200000 },
    enterprise: { perMinute: 3000, perDay: null },
  },
};

/** Calls that cost more than one (big batches, files, exports). */
const WEIGHTS: [RegExp, string | null, number][] = [
  [/^\/v1\/assets\/[^/]+\/sensors\/(csv|bulk)$/, 'POST', 5],
  [/^\/v1\/inspections\/[^/]+\/findings-export$/, 'POST', 5],
  [/^\/v1\/orgs\/[^/]+\/(export|events)/, 'GET', 2],
];
export function weightOf(method: string, path: string): number {
  const w = WEIGHTS.find(([re, m]) => (!m || m === method) && re.test(path));
  return w ? w[2] : 1;
}

const num = (v: any, min: number, max: number): number | null => {
  const n = Number(v);
  return v === null || v === undefined || v === '' || !Number.isFinite(n) ? null : Math.max(min, Math.min(max, Math.round(n)));
};

/** Limits as given (the operator's or an organisation's): checked, defaults where missing. */
export function checkedLimits(b: any, base: RateLimits = DEFAULT_LIMITS): RateLimits {
  const out: RateLimits = JSON.parse(JSON.stringify(base));
  const pm = num(b?.people?.perMinute, 60, 100000);
  if (pm) { out.people.perMinute = pm; }
  (['community', 'professional', 'enterprise'] as Tier[]).forEach(t => {
    const s = b?.service?.[t];
    if (!s) { return; }
    const m = num(s.perMinute, 1, 100000);
    if (m) { out.service[t].perMinute = m; }
    if ('perDay' in s) { const d = num(s.perDay, 0, 100000000); out.service[t].perDay = d ? d : null; }
  });
  return out;
}
export function checkedOrgLimits(b: any): ServiceLimits | null {
  if (!b) { return null; }
  const m = num(b.perMinute, 1, 100000);
  if (!m) { throw Object.assign(new Error('perMinute: a number of calls (1–100,000)'), { status: 400 }); }
  const d = num(b.perDay, 0, 100000000);
  return { perMinute: m, perDay: d ? d : null };
}

// ---- settings, remembered for a minute (an operator's change reaches every instance within it)

const MINUTE = 60000;
let cached: { at: number, limits: RateLimits, tier: Tier } | null = null;
const orgCache = new Map<string, { at: number, limits: ServiceLimits | null }>();
const accountCache = new Map<string, { at: number, account: any }>();

export async function installationLimits(store: Store): Promise<{ limits: RateLimits, tier: Tier }> {
  if (cached && Date.now() - cached.at < MINUTE) { return cached; }
  const [doc, tier] = await Promise.all([store.records.get('installation', 'rate-limits').catch(() => null), editionTier(store).catch(() => 'community' as Tier)]);
  cached = { at: Date.now(), limits: checkedLimits(doc?.limits), tier: tier as Tier };
  return cached;
}
export function forgetLimits(orgId?: string) { cached = null; if (orgId) { orgCache.delete(orgId); } else { orgCache.clear(); } }

async function orgLimits(store: Store, orgId: string): Promise<ServiceLimits | null> {
  const c = orgCache.get(orgId);
  if (c && Date.now() - c.at < MINUTE) { return c.limits; }
  const org = await store.records.get('organisations', orgId).catch(() => null);
  let limits: ServiceLimits | null = null;
  try { limits = org?.apiLimits ? checkedOrgLimits(org.apiLimits) : null; } catch { limits = null; }
  orgCache.set(orgId, { at: Date.now(), limits });
  return limits;
}

/** A service account's limits: its organisation's own, else the edition's. */
export async function serviceLimits(store: Store, orgId: string): Promise<ServiceLimits & { from: 'organisation' | Tier }> {
  const { limits, tier } = await installationLimits(store);
  const own = orgId ? await orgLimits(store, orgId) : null;
  return own ? { ...own, from: 'organisation' } : { ...limits.service[tier], from: tier };
}

/** The service account behind a token (its organisation), remembered for a minute. */
async function accountOf(store: Store, uid: string): Promise<any> {
  const c = accountCache.get(uid);
  if (c && Date.now() - c.at < MINUTE) { return c.account; }
  const account = (await store.records.list('service_accounts', { uid }))[0] || null;
  accountCache.set(uid, { at: Date.now(), account });
  return account;
}

// ---- per minute: token buckets (per instance)

interface Bucket { tokens: number; at: number; }
const buckets = new Map<string, Bucket>();

/** Takes `cost` from the caller's bucket; what is left and when it is full again. */
export function take(key: string, perMinute: number, cost: number, now = Date.now()): { ok: boolean, remaining: number, resetSec: number, retrySec: number } {
  const rate = perMinute / MINUTE;     // tokens per ms
  const b = buckets.get(key) || { tokens: perMinute, at: now };
  b.tokens = Math.min(perMinute, b.tokens + (now - b.at) * rate);
  b.at = now;
  const ok = b.tokens >= cost;
  if (ok) { b.tokens -= cost; }
  buckets.set(key, b);
  return { ok, remaining: Math.floor(b.tokens), resetSec: Math.ceil((perMinute - b.tokens) / rate / 1000), retrySec: ok ? 0 : Math.max(1, Math.ceil((cost - b.tokens) / rate / 1000)) };
}
// idle buckets go (they would be full anyway)
setInterval(() => { const old = Date.now() - 5 * MINUTE; buckets.forEach((b, k) => { if (b.at < old) { buckets.delete(k); } }); }, MINUTE).unref?.();

// ---- per day: counted here, added to the organisation's day record every few seconds

export const dayOf = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);
const usageId = (orgId: string, day: string) => `${orgId}~${day}`;
/** Counted here, not yet stored: orgId~day → { calls, byAccount } */
const pending = new Map<string, { calls: number, byAccount: Record<string, number> }>();
/** The stored count as last read (orgId~day → calls), plus what was counted here since. */
const stored = new Map<string, number>();

function counted(orgId: string, day: string): number {
  const id = usageId(orgId, day);
  return (stored.get(id) || 0) + (pending.get(id)?.calls || 0);
}
function count(orgId: string, day: string, accountId: string, n: number) {
  const id = usageId(orgId, day);
  const p = pending.get(id) || { calls: 0, byAccount: {} };
  p.calls += n; p.byAccount[accountId] = (p.byAccount[accountId] || 0) + n;
  pending.set(id, p);
}

/** Adds what was counted here to the stored day records, and reads them back (what the other instances added). */
export async function flushUsage(store: Store): Promise<void> {
  const todo = Array.from(pending.entries());
  pending.clear();
  for (const [id, p] of todo) {
    const [orgId, day] = id.split('~');
    try {
      await store.records.transaction(async tx => {
        const cur = await tx.get('api_usage', id);
        const byAccount = { ...(cur?.byAccount || {}) };
        Object.entries(p.byAccount).forEach(([a, n]) => byAccount[a] = (byAccount[a] || 0) + n);
        const calls = (cur?.calls || 0) + p.calls;
        tx.set('api_usage', id, { orgId, day, calls, byAccount, updatedAt: new Date() });
        stored.set(id, calls);
      });
    } catch (e: any) {
      // kept for the next round
      const back = pending.get(id) || { calls: 0, byAccount: {} };
      back.calls += p.calls; Object.entries(p.byAccount).forEach(([a, n]) => back.byAccount[a] = (back.byAccount[a] || 0) + n);
      pending.set(id, back);
      console.warn('api usage not stored', id, e?.message);
    }
  }
  // the days being watched, read again
  for (const id of Array.from(stored.keys())) {
    if (!id.endsWith(dayOf())) { stored.delete(id); continue; }
    if (todo.some(([t]) => t === id)) { continue; }
    const cur = await store.records.get('api_usage', id).catch(() => null);
    if (cur) { stored.set(id, cur.calls || 0); }
  }
}
async function watch(store: Store, orgId: string, day: string) {
  const id = usageId(orgId, day);
  if (stored.has(id)) { return; }
  const cur = await store.records.get('api_usage', id).catch(() => null);
  stored.set(id, cur?.calls || 0);
}

/** Seconds to the next UTC midnight. */
const toMidnight = (now = Date.now()) => Math.ceil((Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate() + 1) - now) / 1000);

/**
 * The limits as express middleware, after the caller is known (res.locals.caller; res.locals.service for a service
 * account). RATE_LIMITS=off turns them off (tests that measure something else).
 */
export function rateLimiter(store: Store) {
  const timer = setInterval(() => { flushUsage(store).catch(e => console.warn('api usage', e?.message)); }, 5000);
  timer.unref?.();
  return (req: any, res: any, next: any) => {
    if (process.env.RATE_LIMITS === 'off') { next(); return; }
    (async () => {
      const caller = res.locals.caller || {};
      const uid = String(caller.uid || res.locals.uid || '');
      if (!uid) { next(); return; }
      const cost = weightOf(req.method, req.path);
      const isService = String(caller.azp || '').startsWith('svc-');
      if (!isService) {
        const { limits } = await installationLimits(store);
        const t = take(`p:${uid}`, limits.people.perMinute, cost);
        headers(res, limits.people.perMinute, t);
        if (!t.ok) { refuse(res, 'rate-limited', t.retrySec, `Too many requests: at most ${limits.people.perMinute} a minute. Try again in ${t.retrySec} s.`); return; }
        next(); return;
      }
      const account = res.locals.service || await accountOf(store, uid);
      const orgId = String(account?.orgId || '');
      const lim = await serviceLimits(store, orgId);
      const t = take(`s:${uid}`, lim.perMinute, cost);
      headers(res, lim.perMinute, t);
      if (!t.ok) {
        refuse(res, 'rate-limited', t.retrySec, `Too many requests for this service account: at most ${lim.perMinute} a minute. Try again in ${t.retrySec} s.`); return;
      }
      if (orgId && lim.perDay) {
        const day = dayOf();
        await watch(store, orgId, day);
        const used = counted(orgId, day);
        const reset = toMidnight();
        res.setHeader('X-Quota-Limit', String(lim.perDay));
        res.setHeader('X-Quota-Reset', String(reset));
        if (used + cost > lim.perDay) {
          res.setHeader('X-Quota-Remaining', '0');
          refuse(res, 'quota-exceeded', reset, `The organisation's service accounts have used today's ${lim.perDay.toLocaleString('en')} calls. It starts again at midnight UTC.`);
          return;
        }
        res.setHeader('X-Quota-Remaining', String(Math.max(0, lim.perDay - used - cost)));
      }
      if (orgId) { count(orgId, dayOf(), String(account?.id || uid), cost); }
      next();
    })().catch(e => { console.warn('rate limits', e?.message); next(); });   // a fault here never stops the API
  };
}

function headers(res: any, limit: number, t: { remaining: number, resetSec: number }) {
  res.setHeader('RateLimit-Policy', `${limit};w=60`);
  res.setHeader('RateLimit-Limit', String(limit));
  res.setHeader('RateLimit-Remaining', String(t.remaining));
  res.setHeader('RateLimit-Reset', String(t.resetSec));
}
function refuse(res: any, code: 'rate-limited' | 'quota-exceeded', retrySec: number, message: string) {
  res.setHeader('Retry-After', String(retrySec));
  res.status(429).json({ error: message, message, code, retryAfter: retrySec });
}

/** An organisation's API use (today and the days before), for its administrators. */
export async function usageOf(store: Store, orgId: string, days = 7): Promise<{ day: string, calls: number, byAccount: Record<string, number> }[]> {
  const out: { day: string, calls: number, byAccount: Record<string, number> }[] = [];
  for (let i = 0; i < days; i++) {
    const day = dayOf(Date.now() - i * 86400000);
    const cur = await store.records.get('api_usage', usageId(orgId, day)).catch(() => null);
    const p = pending.get(usageId(orgId, day));
    const byAccount = { ...(cur?.byAccount || {}) };
    if (p) { Object.entries(p.byAccount).forEach(([a, n]) => byAccount[a] = (byAccount[a] || 0) + n); }
    out.push({ day, calls: (cur?.calls || 0) + (p?.calls || 0), byAccount });
  }
  return out;
}
