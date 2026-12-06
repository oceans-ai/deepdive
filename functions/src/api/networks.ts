/**
 * An organisation's allowed networks, and a service account's own (ip-allow.ts; docs/IP-ALLOW-LIST.md).
 *
 *   GET /v1/orgs/:orgId/ip-allow             { ipAllow, yourIp, tier, applied }     administer or manage-access
 *   PUT /v1/orgs/:orgId/ip-allow             { mode: service-accounts | everyone, ranges: [{ cidr, label }] } | { clear: true }
 *        administer; Enterprise. "everyone" must include the address the change comes from (no locking yourself out);
 *        clear: also the installation's operators (an organisation locked out asks them)
 *   PUT /v1/operator/orgs/:orgId/ip-allow     { clear: true }   the installation's operators (reachable from anywhere)
 *   PUT /v1/service-accounts/:id/networks    { ranges: [...] } ([] or null: from anywhere its organisation allows)   manage-access
 */
import { Router } from 'express';
import { AccessError, can } from '../access';
import { clientIp, forgetIpAllow, rangesOf } from '../ip-allow';
import { editionTier } from './install-checks';
import { handler } from './http';
import { Store } from './store';

const fail = (status: number, m: string, code?: string) => Object.assign(new AccessError(status, m), code ? { code } : {});
const okId = (v: any) => typeof v === 'string' && /^[A-Za-z0-9_.:@~-]{1,200}$/.test(v);
const ranges = (v: any) => { try { return rangesOf(v); } catch (e: any) { throw fail(400, e.message); } };

export function networkRoutes(store: Store): Router {
  const r = Router();

  r.get('/v1/orgs/:orgId/ip-allow', handler(async (req: any, res) => {
    const orgId = String(req.params.orgId), uid = res.locals.uid;
    if (!(await can(uid, 'administer', { orgId }, 'organisation')) && !(await can(uid, 'manage-access', { orgId }))) { throw fail(403, 'Its administrators see its networks'); }
    const org = await store.records.get('organisations', orgId);
    if (!org) { throw fail(404, 'Not found'); }
    const tier = await editionTier(store);
    res.json({ ipAllow: org.ipAllow || null, yourIp: clientIp(req), tier, applied: tier === 'enterprise' });
  }));

  r.put('/v1/orgs/:orgId/ip-allow', handler(async (req: any, res) => {
    const orgId = String(req.params.orgId), uid = res.locals.uid, b = req.body || {};
    // the installation's operators may clear it (an organisation that locked itself out asks them)
    const operator = !!b.clear && await require('./operator').isOperator(store, uid);
    if (!operator && !(await can(uid, 'administer', { orgId }, 'organisation'))) { throw fail(403, 'Its administrators set its networks'); }
    if (!(await store.records.get('organisations', orgId))) { throw fail(404, 'Not found'); }
    if (b.clear) {
      await store.records.update('organisations', orgId, () => ({ ipAllow: null }));
      forgetIpAllow(orgId);
      res.json({ ipAllow: null });
      return;
    }
    // setting a list (Enterprise) is the commercial module's (commercial/enterprise.ts setIpAllow); clearing stays here
    const set = require('../extensions').api('setIpAllow');
    if (!set || !(await require('../features').featureAllowed(store, 'allowed-networks'))) { await require('../features').requireFeature(store, 'allowed-networks'); }
    await set(store, req, res, orgId, uid, b);
  }));

  // an operator clears an organisation's list (it locked itself out): operator pages aren't held by the lists
  r.put('/v1/operator/orgs/:orgId/ip-allow', handler(async (req: any, res) => {
    if (!(await require('./operator').isOperator(store, res.locals.uid))) { throw fail(403, 'Operators only'); }
    if (!req.body?.clear) { throw fail(400, 'Operators only clear it: { clear: true }'); }
    if (!(await store.records.get('organisations', String(req.params.orgId)))) { throw fail(404, 'Not found'); }
    await store.records.update('organisations', String(req.params.orgId), () => ({ ipAllow: null }));
    forgetIpAllow(String(req.params.orgId));
    res.json({ ipAllow: null });
  }));

  r.put('/v1/service-accounts/:id/networks', handler(async (req: any, res) => {
    const a = okId(req.params.id) ? await store.records.get('service_accounts', req.params.id) : null;
    if (!a) { throw fail(404, 'Not found'); }
    if (!(await can(res.locals.uid, 'manage-access', { orgId: a.orgId }))) { throw fail(403, 'Only people who manage the organisation\'s access manage its service accounts'); }
    if (a.revokedAt) { throw fail(409, 'This service account was revoked'); }
    const list = req.body?.ranges == null ? [] : ranges(req.body.ranges);
    await store.records.update('service_accounts', a.id, () => ({ allowedIps: list.length ? list : null, networksSetAt: new Date(), networksSetBy: res.locals.uid }));
    require('./service-accounts').forgetAccount(a.uid);
    res.json({ id: a.id, allowedIps: list.length ? list : null });
  }));

  return r;
}
