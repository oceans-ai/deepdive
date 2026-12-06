/**
 * The API's rate limits and quotas (rate-limits.ts; docs/API-LIMITS.md): the operator's defaults by edition and an
 * organisation's own (a contract); an organisation's use, for those who manage its service accounts.
 *
 *   GET  /v1/operator/rate-limits                     { limits, defaults, tier, orgs: [{ id, name, apiLimits }] }
 *   PUT  /v1/operator/rate-limits     { limits }      people.perMinute; service.{community|professional|enterprise}.{perMinute, perDay|null}
 *   PUT  /v1/operator/orgs/:orgId/api-limits  { perMinute, perDay|null } | { clear: true }   an organisation's own
 *   GET  /v1/orgs/:orgId/api-usage                    { limits, people, days: [{ day, calls, accounts: [{ id, name, calls }] }] }
 */
import { Router } from 'express';
import { AccessError, can } from '../access';
import { Store } from './store';
import { handler } from './http';
import { requireOperator } from './operator';
import { DEFAULT_LIMITS, checkedLimits, checkedOrgLimits, forgetLimits, installationLimits, serviceLimits, usageOf } from '../rate-limits';

const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/');

export function apiLimitRoutes(store: Store) {
  const r = Router();
  r.get('/v1/operator/rate-limits', handler(async (_req, res) => {
    await requireOperator(store, res.locals.uid);
    forgetLimits();
    const { limits, tier } = await installationLimits(store);
    const orgs = (await store.records.list('organisations')).filter(o => o.apiLimits)
      .map(o => ({ id: o.id, name: o.name || o.id, apiLimits: o.apiLimits }));
    res.json({ limits, defaults: DEFAULT_LIMITS, tier, orgs });
  }));
  r.put('/v1/operator/rate-limits', handler(async (req, res) => {
    await requireOperator(store, res.locals.uid);
    const limits = checkedLimits(req.body?.limits || {});
    await store.records.transaction(async tx => { tx.set('installation', 'rate-limits', { limits, by: res.locals.uid, at: new Date() }); });
    forgetLimits();
    res.json({ limits });
  }));
  r.put('/v1/operator/orgs/:orgId/api-limits', handler(async (req, res) => {
    await requireOperator(store, res.locals.uid);
    const org = okId(req.params.orgId) ? await store.records.get('organisations', req.params.orgId) : null;
    if (!org) { throw new AccessError(404, 'Organisation not found'); }
    let own: any = null;
    try { own = req.body?.clear ? null : checkedOrgLimits(req.body || {}); } catch (e: any) { throw new AccessError(400, e.message); }
    await store.records.update('organisations', org.id, () => ({ apiLimits: own, apiLimitsBy: res.locals.uid, apiLimitsAt: new Date() }));
    forgetLimits(org.id);
    res.json({ apiLimits: own, limits: await serviceLimits(store, org.id) });
  }));
  r.get('/v1/orgs/:orgId/api-usage', handler(async (req, res) => {
    const orgId = req.params.orgId;
    const org = okId(orgId) ? await store.records.get('organisations', orgId) : null;
    if (!org) { throw new AccessError(404, 'Organisation not found'); }
    if (!(await can(res.locals.uid, 'manage-access', { orgId }))) { throw new AccessError(403, 'Those who manage the organisation\'s access see its API use'); }
    const [accounts, days, { limits }] = await Promise.all([store.records.list('service_accounts', { orgId }), usageOf(store, orgId, 7), installationLimits(store)]);
    const names = new Map(accounts.map(a => [a.id, a.name] as [string, string]));
    res.json({
      limits: await serviceLimits(store, orgId), people: limits.people,
      days: days.map(d => ({ day: d.day, calls: d.calls,
                             accounts: Object.entries(d.byAccount).map(([id, calls]) => ({ id, name: names.get(id) || id, calls })).sort((a, b) => b.calls - a.calls) })),
    });
  }));
  return r;
}
