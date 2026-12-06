/**
 * Engagements (platform plan, identity C1; blueprint 14.4): an enterprise brings in a vendor for some of its assets.
 * The enterprise makes the engagement (the vendor, the assets in scope, the most it lets the vendor's staff do, the
 * dates, whether it approves the vendor's staff list, and what of the assets' history they see: 14.12); the vendor's
 * own administrators then name their staff on it, each with one of the enterprise's roles at a scope inside it; when
 * the enterprise approves staff lists, a name counts only once approved. Ending the engagement ends every vendor
 * user's access through it; a person leaving the vendor loses it with their membership.
 *
 * (An engagement of all a vendor's staff, allStaff: what the move and a vendor's new clients make; this is the one
 * that names people.)
 *
 *   POST /v1/orgs/:orgId/engagements          { vendor, scopes, ceiling, start?, end?, rosterApproval?, history?, historyN?,
 *                                              blindFirstPass?, name? }   the enterprise's (manage access there)
 *   GET  /v1/orgs/:orgId/engagements          as the enterprise or as the vendor (manage access there), with the staff
 *                                              named and, for the vendor, the enterprise's roles it may give
 *   POST /v1/engagements/:id/staff            { uid, roleId, scope }   the vendor names one of its people
 *   POST /v1/engagements/:id/staff/:grantId/approve | reject   the enterprise
 *   DELETE /v1/engagements/:id/staff/:grantId  either side takes someone off
 *   PATCH /v1/engagements/:id                 { history?, historyN?, blindFirstPass?, name?, end? }   the enterprise
 *   POST /v1/engagements/:id/end              the enterprise
 *   GET  /v1/vendors                           the vendor organisations to engage (names only)
 *   GET  /v1/inspections/:id/blind / POST /v1/inspections/:id/reveal-history   the blind first pass (the caller's)
 *   GET  /v1/orgs/:orgId/history-views        who of its engaged vendors' staff looked at which inspection's history,
 *                                              when (blueprint 14.12; manage access there), newest first
 */
import { Router } from 'express';
import { AccessError, blindNow, can, forget, resolve } from '../access';
import { projectFor } from './guards';
import { current, Permission, ScopeRef, time } from '../identity/permissions';
import { Doc, Store } from './store';
import { handler } from './http';
import { targetOf } from './identity';

export const bad = (m: string) => new AccessError(400, m);
export const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/') && !v.includes('..');
export const live = (x: any) => current({ start: x.start, end: x.end, status: x.status || 'active' });
export const HISTORY = ['none', 'approved_last_n', 'approved_full'] as const;
const scopeKey = (s: ScopeRef) => `${s.kind}:${s.id}`;

export async function manages(uid: string, orgId: string): Promise<boolean> {
  return can(uid, 'manage-access', { orgId });
}

export async function engagementFor(store: Store, id: string): Promise<Doc> {
  const e = okId(id) ? await store.records.get('engagements', id) : null;
  if (!e) { throw new AccessError(404, 'Engagement not found'); }
  return e;
}


export async function listEngagements(store: Store, uid: string, orgId: string) {
  if (!okId(orgId)) { throw bad('Which organisation'); }
  if (!(await manages(uid, orgId))) { throw new AccessError(403, 'Only people who manage access see its engagements'); }
  const [asEnterprise, asVendor] = await Promise.all([store.records.list('engagements', { enterprise: orgId }), store.records.list('engagements', { vendor: orgId })]);
  const out: any[] = [];
  for (const e of [...asEnterprise, ...asVendor]) {
    const side = e.enterprise === orgId ? 'enterprise' : 'vendor';
    const [grants, roles, other] = await Promise.all([store.records.list('role_grants', { orgId: e.enterprise }), store.records.list('functional_roles', { orgId: e.enterprise }),
                                                     store.records.get('organisations', side === 'enterprise' ? e.vendor : e.enterprise)]);
    const roleName = new Map(roles.map(r => [r.id, r.name]));
    const staff: any[] = [];
    for (const g of grants.filter(g => g.engagementId === e.id && current({ start: g.start, end: g.end }))) {
      const p = await store.records.get('users', g.uid);
      staff.push({ grantId: g.id, uid: g.uid, name: p?.displayName || p?.email || g.uid, email: p?.email || '', roleId: g.roleId, roleName: roleName.get(g.roleId) || '',
                   scope: g.scope, pending: !!g.pending, proposedBy: g.grantedBy || null });
    }
    const scopeNames: string[] = [];
    for (const sc of e.scopes || []) {
      if (sc.kind === 'org') { scopeNames.push('All its assets'); continue; }
      const r = await store.records.get(sc.kind === 'site' ? 'sites' : sc.kind === 'asset' ? 'assets' : 'projects', sc.id);
      scopeNames.push(`${sc.kind === 'site' ? 'Site' : sc.kind === 'asset' ? 'Asset' : 'Inspection'}: ${r?.name || r?.assetName || sc.id}`);
    }
    const enterpriseOrg = side === 'vendor' ? other : await store.records.get('organisations', e.enterprise);
    out.push({ ...e, side, managed: enterpriseOrg?.managedBy === e.vendor, otherName: other?.name || (side === 'enterprise' ? e.vendor : e.enterprise), current: live(e), staff, scopeNames,
               // the vendor names its people with the enterprise's roles that do something within the ceiling
               roles: side === 'vendor' ? roles.filter(r => !r.retired && (r.permissions || []).some((p: Permission) => (e.ceiling || []).includes(p)))
                 .map(r => ({ id: r.id, name: r.name, permissions: (r.permissions || []).filter((p: Permission) => (e.ceiling || []).includes(p)) })) : undefined });
  }
  return { engagements: out };
}

/** Whether a scope is the engagement's or inside one of its scopes. */
export async function inside(store: Store, e: Doc, scope: ScopeRef): Promise<boolean> {
  const t = await targetOf(store, e.enterprise, scope);
  const { chain } = await resolve('-', t);
  const keys = chain.map(scopeKey);
  return (e.scopes || []).some((s: ScopeRef) => keys.includes(scopeKey(s)));
}


async function staffGrant(store: Store, e: Doc, grantId: string): Promise<Doc> {
  const g = okId(grantId) ? await store.records.get('role_grants', grantId) : null;
  if (!g || g.engagementId !== e.id) { throw new AccessError(404, 'Not on this engagement'); }
  return g;
}

export async function decideStaff(store: Store, uid: string, id: string, grantId: string, approve: boolean) {
  const e = await engagementFor(store, id);
  if (!(await manages(uid, e.enterprise))) { throw new AccessError(403, 'The enterprise approves the vendor\'s staff'); }
  const g = await staffGrant(store, e, grantId);
  if (!g.pending || !current({ start: g.start, end: g.end })) { throw new AccessError(409, 'Not waiting for approval'); }
  await store.records.update('role_grants', g.id, () => approve ? { pending: false, approvedBy: uid, approvedAt: new Date() }
                                                           : { pending: false, end: new Date(), endedBy: uid, rejected: true });
  forget(`grants:${g.uid}`);
  return { ok: true };
}

export async function removeStaff(store: Store, uid: string, id: string, grantId: string) {
  const e = await engagementFor(store, id);
  if (!(await manages(uid, e.vendor)) && !(await manages(uid, e.enterprise))) { throw new AccessError(403, 'Either side\'s people who manage access'); }
  const g = await staffGrant(store, e, grantId);
  if (current({ start: g.start, end: g.end })) { await store.records.update('role_grants', g.id, () => ({ end: new Date(), endedBy: uid })); }
  forget(`grants:${g.uid}`);
  return { ok: true };
}


/** Forget what was read about an engagement and its staff's grants (each grant carries a copy of the engagement's
 *  dates for 5 s): after a change, the next check sees it at once. */
export async function forgetEngagement(store: Store, e: any) {
  const staff = await store.records.list('role_grants', { engagementId: e.id }).catch(() => [] as any[]);
  forget(`engagements:${e.enterprise}`, `engagement:${e.id}`, ...staff.map((g: any) => `grants:${g.uid}`));
}

export async function endEngagement(store: Store, uid: string, id: string) {
  const e = await engagementFor(store, id);
  if (!(await manages(uid, e.enterprise))) { throw new AccessError(403, 'The enterprise ends its engagements'); }
  if (live(e)) { await store.records.update('engagements', e.id, () => ({ status: 'ended', end: new Date(), endedBy: uid })); }
  await forgetEngagement(store, e);
  return { ok: true };
}

/** The vendor organisations an enterprise may engage: names only (on grants, kind vendor). */
export async function vendors(store: Store, uid: string) {
  return { vendors: (await store.records.list('organisations', { kind: 'vendor' })).filter(o => !o.deleted)
    .map(o => ({ id: o.id, name: o.name || o.id })).sort((a, b) => a.name.localeCompare(b.name)) };
}

export async function historyViews(store: Store, uid: string, orgId: string) {
  if (!okId(orgId)) { throw bad('Which organisation'); }
  if (!(await manages(uid, orgId))) { throw new AccessError(403, 'Only people who manage access see who looked at its history'); }
  const views = (await store.records.list('history_views', { orgId })).sort((a, b) => (time(b.at) || 0) - (time(a.at) || 0)).slice(0, 500);
  const out: any[] = [];
  for (const v of views) {
    const [p, pr] = await Promise.all([store.records.get('users', v.uid), store.records.get('projects', v.projectId)]);
    out.push({ ...v, name: p?.displayName || p?.email || v.uid, inspectionName: pr?.name || v.projectId });
  }
  return { views: out };
}

/** The blind first pass on an inspection: whether the caller works blind on it, and revealing history for the
 *  comparison step (earlier inspections then show; findings from then on aren't made blind). */
export async function blindStatus(store: Store, uid: string, id: string) {
  const project = await projectFor(store, id, uid, false);
  const reveal = (await store.records.list('history_reveals', { uid })).find(r => r.projectId === id) || null;
  return { blind: await blindNow(uid, project), revealedAt: reveal?.at || null };
}

export async function revealHistory(store: Store, uid: string, id: string) {
  const project = await projectFor(store, id, uid, true);
  if (!(await store.records.list('history_reveals', { uid })).some(r => r.projectId === id)) {
    await store.records.add('history_reveals', { uid, projectId: id, assetId: project.assetId || null, orgId: project.ownerOrg || project.domain || null, at: new Date() });
  }
  forget(`reveals:${uid}`);
  return { ok: true };
}

export function engagementRoutes(store: Store) {
  const orgs = Router(), engagements = Router();
  const uid = (res: any): string => res.locals.uid;
  // making, staffing and changing an engagement (Enterprise): the commercial module's (commercial/enterprise.ts)
  orgs.get('/:orgId/history-views', handler(async (req, res) => { res.json(await historyViews(store, uid(res), req.params.orgId)); }));
  orgs.get('/:orgId/engagements', handler(async (req, res) => { res.json(await listEngagements(store, uid(res), req.params.orgId)); }));
  engagements.post('/:id/staff/:grantId/approve', handler(async (req, res) => { res.json(await decideStaff(store, uid(res), req.params.id, req.params.grantId, true)); }));
  engagements.post('/:id/staff/:grantId/reject', handler(async (req, res) => { res.json(await decideStaff(store, uid(res), req.params.id, req.params.grantId, false)); }));
  engagements.delete('/:id/staff/:grantId', handler(async (req, res) => { res.json(await removeStaff(store, uid(res), req.params.id, req.params.grantId)); }));
  engagements.post('/:id/end', handler(async (req, res) => { res.json(await endEngagement(store, uid(res), req.params.id)); }));
  const inspections = Router(), vendorList = Router();
  vendorList.get('/', handler(async (req, res) => { res.json(await vendors(store, uid(res))); }));
  inspections.get('/:id/blind', handler(async (req, res) => { res.json(await blindStatus(store, uid(res), req.params.id)); }));
  inspections.post('/:id/reveal-history', handler(async (req, res) => { res.json(await revealHistory(store, uid(res), req.params.id)); }));
  return { orgs, engagements, inspections, vendorList };
}
