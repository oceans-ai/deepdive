/**
 * The Accountable Owner (platform plan, identity C3; blueprint 14.5, 14.6, 14.11): the person accountable for a scope
 * of the asset tree (the organisation, a site, an asset), not its legal owner (always the organisation).
 *
 *   - Exactly one per scope at any time; the most specific one wins (an asset without its own falls to its site's, a
 *     site without its own to the organisation's).
 *   - Only the owning organisation's employees; contractors only where its administrator allows it; vendor staff and
 *     guests never (they can be deputies).
 *   - Deputies receive what the Accountable Owner receives (change requests) and prepare items; decisions stay with the
 *     Accountable Owner.
 *   - When one ends other than by being replaced (their grant ended, they left), the scope is VACANT: accountability
 *     falls to the next one up for now, and they and the organisation's administrators are told, with a deadline.
 *   - Kept as history: who was accountable for what, when, and how it ended.
 *
 * The permissions come from the grant of the organisation's accountable role at the scope; an Accountability record
 * (`accountability`, id `acc--<grantId>`) goes with each such grant and carries the rest. Records follow the grants
 * (`sync`): after grants or memberships change, and before they are read.
 *
 *   GET  /v1/orgs/:orgId/accountability?at=ISO        current (or at that time), vacant scopes, history   (view)
 *   PUT  /v1/orgs/:orgId/accountability {scope, uid}  make them its Accountable Owner (the one before is replaced)
 *   PATCH /v1/orgs/:orgId/accountability-settings {contractors}   contractors may be Accountable Owners (administer)
 *   POST /v1/accountability/:id/deputies {uid}        a deputy (the Accountable Owner, or who manages access there)
 *   DELETE /v1/accountability/:id/deputies/:uid
 *
 * Handover (a successor accepting, the handover pack, planned exits held until then): handover.ts (D3).
 */
import { Router } from 'express';
import { AccessError, can, forget, membershipIn } from '../access';
import { current, ScopeRef, time } from '../identity/permissions';
import { Doc, Store } from './store';
import { fromWire, handler } from './http';
import { mayGrant, targetOf } from './identity';

const bad = (m: string) => new AccessError(400, m);
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/') && !v.includes('..');
const SCOPES = ['org', 'site', 'asset'];
const VACANCY_DAYS = 14;
const esc = (s: any) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as any)[c]);
const appUrl = () => (process.env.APP_URL || '').replace(/\/$/, '');
const live = (x: any) => current({ start: x.start, end: x.end, status: x.status || 'active' });
const sameScope = (a: any, b: any) => !!a && !!b && a.kind === b.kind && a.id === b.id;

async function orgFor(store: Store, orgId: any): Promise<Doc> {
  const org = okId(orgId) ? await store.records.get('organisations', orgId) : null;
  if (!org) { throw new AccessError(404, 'Organisation not found'); }
  return org;
}

/** Who may be an organisation's Accountable Owner: its employees; contractors where it allows them. */
export async function whyNotAccountable(store: Store, orgId: string, uid: string): Promise<string | null> {
  const org = await store.records.get('organisations', orgId);
  const m = await membershipIn(orgId, uid);
  if (!m) { return 'Only the organisation\'s own people are Accountable Owners (vendor staff can be deputies)'; }
  const type = m.type || 'employee';
  if (type === 'employee') { return null; }
  if (type === 'contractor' && org?.accountableContractors) { return null; }
  return type === 'contractor' ? 'Contractors are Accountable Owners only where the organisation\'s administrator allows it'
    : 'Guests are never Accountable Owners';
}

/** The organisation's accountable role (the pack's Accountable Owner, under whatever name it has). */
async function accountableRole(store: Store, orgId: string): Promise<Doc | null> {
  const roles = (await store.records.list('functional_roles', { orgId })).filter(r => r.accountable && !r.retired);
  return roles.find(r => r.key === 'accountable-owner') || roles[0] || null;
}

/** The scope one up from this one (where accountability falls when it is vacant). */
async function parentOf(store: Store, orgId: string, scope: ScopeRef): Promise<ScopeRef | null> {
  if (scope.kind === 'asset') {
    const a = await store.records.get('assets', scope.id);
    return a?.siteId ? { kind: 'site', id: a.siteId } : { kind: 'org', id: orgId };
  }
  return scope.kind === 'site' ? { kind: 'org', id: orgId } : null;
}

export const scopeName = async (store: Store, scope: ScopeRef): Promise<string> => {
  if (scope.kind === 'org') { const o = await store.records.get('organisations', scope.id); return o?.name || scope.id; }
  const r = await store.records.get(scope.kind === 'site' ? 'sites' : 'assets', scope.id);
  return r?.name || r?.assetName || scope.id;
};

/**
 * Bring the organisation's Accountability records in line with its grants: a record for each current grant of the
 * accountable role (at the organisation, a site or an asset); each record whose grant or membership has ended, ended
 * (deprovisioned when they left, ended when the grant was ended), its scope vacant unless someone holds it now, and
 * the next Accountable Owner up and the administrators told.
 */
export async function sync(store: Store, orgId: string, by?: string): Promise<void> {
  const roles = (await store.records.list('functional_roles', { orgId })).filter(r => r.accountable);
  if (!roles.length) { return; }
  const roleIds = new Set(roles.map(r => r.id));
  const [grants, records, memberships] = await Promise.all([store.records.list('role_grants', { orgId }), store.records.list('accountability', { orgId }),
                                                            store.records.list('memberships', { orgId })]);
  const ms = new Map(memberships.map(m => [m.id, m]));
  const held = grants.filter(g => roleIds.has(g.roleId) && SCOPES.includes(g.scope?.kind) && !g.pending && live({ start: g.start, end: g.end })
                                  && (!g.membershipId || (ms.get(g.membershipId) && live(ms.get(g.membershipId)!))));
  const byGrant = new Map(records.map(r => [r.grantId, r]));
  for (const g of held) {
    if (!byGrant.has(g.id)) {
      await store.records.create('accountability', `acc--${g.id}`, {
        orgId, uid: g.uid, scope: g.scope, grantId: g.id, roleId: g.roleId, start: g.start || new Date(), end: null, deputies: [], assignedBy: g.grantedBy || by || null,
      }).catch(() => null);
    }
  }
  const heldIds = new Set(held.map(g => g.id));
  for (const r of records.filter(r => !r.end && !heldIds.has(r.grantId))) {
    const g = grants.find(x => x.id === r.grantId);
    const m = g?.membershipId ? ms.get(g.membershipId) : null;
    const left = !!m && !live(m);
    await store.records.update('accountability', r.id, cur => cur.end ? null : ({ end: new Date(), endedBy: left ? 'deprovisioned' : 'ended', endedByUid: by || null }));
    // replaced (someone holds the scope now): nothing is vacant
    if (held.some(x => sameScope(x.scope, r.scope))) { continue; }
    await vacate(store, orgId, r, left);
  }
}

/** The scope it held is vacant: who it falls to for now and the administrators are told, with a deadline. */
async function vacate(store: Store, orgId: string, r: Doc, left: boolean): Promise<void> {
  const deadline = new Date(Date.now() + VACANCY_DAYS * 86400000);
  const up = await nearestAbove(store, orgId, r.scope);
  const roles = await store.records.list('functional_roles', { orgId });
  const adminRole = new Set(roles.filter(x => x.key === 'org-admin').map(x => x.id));
  const admins = (await store.records.list('role_grants', { orgId })).filter(g => adminRole.has(g.roleId) && g.scope?.kind === 'org' && live({ start: g.start, end: g.end })).map(g => g.uid);
  const tell = Array.from(new Set([...(up?.uids || []), ...admins]));
  await store.records.update('accountability', r.id, () => ({ vacated: { at: new Date(), deadline, fallsTo: up?.uids || [], fallsToScope: up?.scope || null, told: tell } }));
  const [where, who] = await Promise.all([scopeName(store, r.scope), store.records.get('users', r.uid)]);
  for (const u of tell) {
    const p = await store.records.get('users', u);
    if (!p?.email) { continue; }
    await store.records.add('mail', { to: [p.email], message: {
      subject: `No Accountable Owner for ${where}`,
      html: `<b>${esc(who?.displayName || who?.email || 'Its Accountable Owner')}</b> ${left ? 'has left' : 'is no longer the Accountable Owner of'} <b>${esc(where)}</b>. `
        + `${up?.uids.includes(u) ? 'Until someone is named, you are accountable for it. ' : ''}Name a new Accountable Owner by `
        + `${deadline.toISOString().slice(0, 10)}.${appUrl() ? `<br><br><a href="${appUrl()}/dashboard/organisation">Name one</a>` : ''}`,
    } });
  }
}

/** The current Accountable Owners of a scope's nearest scope above it that has one. */
async function nearestAbove(store: Store, orgId: string, scope: ScopeRef): Promise<{ scope: ScopeRef; uids: string[] } | null> {
  const records = (await store.records.list('accountability', { orgId })).filter(r => !r.end);
  for (let s = await parentOf(store, orgId, scope); s; s = await parentOf(store, orgId, s)) {
    const uids = records.filter(r => sameScope(r.scope, s)).map(r => r.uid);
    if (uids.length) { return { scope: s, uids }; }
  }
  return null;
}

/** The Accountable Owner (and deputies) of an asset: its own, else its site's, else its organisation's. */
export async function accountableAt(store: Store, orgId: string, assetId?: string | null, siteId?: string | null): Promise<{ uids: string[]; deputies: string[]; scope: ScopeRef | null }> {
  await sync(store, orgId);
  const records = (await store.records.list('accountability', { orgId })).filter(r => !r.end);
  if (assetId && !siteId) { siteId = (await store.records.get('assets', assetId))?.siteId || null; }
  for (const s of [assetId && { kind: 'asset', id: assetId }, siteId && { kind: 'site', id: siteId }, { kind: 'org', id: orgId }].filter(Boolean) as ScopeRef[]) {
    const here = records.filter(r => sameScope(r.scope, s));
    if (here.length) {
      return { scope: s, uids: Array.from(new Set(here.map(r => r.uid))), deputies: Array.from(new Set(here.flatMap(r => (r.deputies || []).map((d: any) => d.uid)))) };
    }
  }
  return { scope: null, uids: [], deputies: [] };
}

const view = async (store: Store, r: Doc) => {
  const [p, ...ds] = await Promise.all([store.records.get('users', r.uid), ...(r.deputies || []).map((d: any) => store.records.get('users', d.uid))]);
  return { id: r.id, uid: r.uid, name: p?.displayName || p?.email || r.uid, email: p?.email || '', scope: r.scope, scopeName: await scopeName(store, r.scope),
           start: r.start, end: r.end || null, endedBy: r.endedBy || null, successor: r.successor || null, vacated: r.vacated || null,
           deputies: (r.deputies || []).map((d: any, i: number) => ({ ...d, name: ds[i]?.displayName || ds[i]?.email || d.uid })) };
};

/** GET /v1/orgs/:orgId/accountability: who is accountable for what now (or at `at`), the vacant scopes, the history. */
export async function list(store: Store, uid: string, orgId: string, q: any) {
  const org = await orgFor(store, orgId);
  if (!(await can(uid, 'view', { orgId })) && !(await can(uid, 'manage-access', { orgId }))) { throw new AccessError(403, 'Only people who see the organisation see who is accountable'); }
  await sync(store, orgId);
  const records = await store.records.list('accountability', { orgId });
  const at = q?.at ? time(q.at) : null;
  if (q?.at && at === null) { throw bad('A time (at)'); }
  const when = (r: Doc) => at === null ? !r.end : (time(r.start) ?? 0) <= at && (!r.end || (time(r.end) ?? 0) > at);
  const now = records.filter(when);
  // vacant: a scope whose last holder ended without a successor, and nobody holds it now
  const vacant = at !== null ? [] : records.filter(r => r.end && r.vacated && !records.some(x => !x.end && sameScope(x.scope, r.scope))
                                                    && !records.some(x => x.id !== r.id && sameScope(x.scope, r.scope) && (time(x.start) ?? 0) > (time(r.end) ?? 0)));
  const sites = (await store.records.list('sites', { domain: orgId }).catch(() => [] as Doc[])).concat(await store.records.list('sites', { ownerOrg: orgId }).catch(() => [] as Doc[]));
  const siteIds = new Set(sites.filter(s => !s.deleted).map(s => s.id));
  const unowned = Array.from(siteIds).filter(id => !now.some(r => sameScope(r.scope, { kind: 'site', id })) && !vacant.some(r => sameScope(r.scope, { kind: 'site', id })));
  return {
    contractorsAllowed: !!org.accountableContractors,
    at: at === null ? null : new Date(at),
    current: await Promise.all(now.map(r => view(store, r))),
    vacant: await Promise.all(vacant.map(async r => ({ ...(await view(store, r)), deadline: r.vacated.deadline, fallsTo: r.vacated.fallsTo }))),
    sitesWithout: await Promise.all(unowned.map(async id => ({ kind: 'site', id, name: await scopeName(store, { kind: 'site', id }) }))),
    history: at !== null ? [] : await Promise.all(records.filter(r => r.end).sort((a, b) => (time(b.end) ?? 0) - (time(a.end) ?? 0)).slice(0, 200).map(r => view(store, r))),
  };
}

/** PUT /v1/orgs/:orgId/accountability: make someone the scope's Accountable Owner; whoever was is replaced. */
export async function assign(store: Store, uid: string, orgId: string, body: any) {
  await orgFor(store, orgId);
  const b = fromWire(body || {});
  const scope: ScopeRef = { kind: b.scope?.kind, id: b.scope?.id };
  if (!SCOPES.includes(scope.kind)) { throw bad('Accountable Owners are for the organisation, a site or an asset'); }
  await targetOf(store, orgId, scope);
  if (!okId(b.uid)) { throw bad('Who (uid)'); }
  const role = await accountableRole(store, orgId);
  if (!role) { throw new AccessError(409, 'The organisation has no Accountable Owner role (add its pack\'s roles first)'); }
  await mayGrant(store, uid, b.uid, role as any, orgId, scope);          // no escalation, as for any grant
  const why = await whyNotAccountable(store, orgId, b.uid);
  if (why) { throw new AccessError(409, why); }
  return transfer(store, uid, orgId, scope, b.uid, 'reassigned');
}

/**
 * Make `to` the scope's Accountable Owner, by `by` (checked by the caller): a grant of the accountable role, the scope's
 * deputies kept, whoever held it ended (`reason`: reassigned, or handover when a successor accepted), the new one told.
 */
export async function transfer(store: Store, by: string, orgId: string, scope: ScopeRef, to: string, reason: 'reassigned' | 'handover') {
  const role = await accountableRole(store, orgId);
  if (!role) { throw new AccessError(409, 'The organisation has no Accountable Owner role (add its pack\'s roles first)'); }
  await sync(store, orgId, by);
  const before = (await store.records.list('accountability', { orgId })).filter(r => !r.end && sameScope(r.scope, scope));
  if (before.length === 1 && before[0].uid === to) { return { id: before[0].id, unchanged: true }; }
  const membership = await membershipIn(orgId, to);
  const grantId = await store.records.add('role_grants', {
    uid: to, orgId, membershipId: membership.id, roleId: role.id, scope, start: new Date(), end: null, grantedBy: by, createdAt: new Date(),
  });
  const id = `acc--${grantId}`;
  // deputies stay with the scope
  const deputies = before.flatMap(r => r.deputies || []).filter((d: any) => d.uid !== to);
  await store.records.create('accountability', id, { orgId, uid: to, scope, grantId, roleId: role.id, start: new Date(), end: null,
                                                     deputies, assignedBy: by, replaces: before.map(r => r.id), ...(reason === 'handover' ? { via: 'handover' } : {}) });
  for (const r of before) {
    await store.records.update('role_grants', r.grantId, cur => cur.end ? null : ({ end: new Date(), endedBy: by }));
    await store.records.update('accountability', r.id, () => ({ end: new Date(), endedBy: reason, endedByUid: by, successor: to }));
    forget(`grants:${r.uid}`);
  }
  forget(`grants:${to}`);
  const { projectOrg } = require('../identity/teams');
  if (scope.kind === 'org') { await projectOrg(store, orgId); }
  // the new one is told
  const [p, where] = await Promise.all([store.records.get('users', to), scopeName(store, scope)]);
  if (p?.email && to !== by && reason !== 'handover') {
    await store.records.add('mail', { to: [p.email], message: { subject: `You are the Accountable Owner of ${where}`,
      html: `You are now the Accountable Owner of <b>${esc(where)}</b> on deepdive: you decide on its change requests and receive its escalations.` } });
  }
  return { id, replaced: before.map(r => r.uid) };
}

/** PATCH /v1/orgs/:orgId/accountability-settings { contractors } */
export async function settings(store: Store, uid: string, orgId: string, body: any) {
  await orgFor(store, orgId);
  if (!(await can(uid, 'administer', { orgId }))) { throw new AccessError(403, 'The organisation\'s administrators decide who may be accountable'); }
  const b = fromWire(body || {});
  await store.records.update('organisations', orgId, () => ({ accountableContractors: !!b.contractors }));
  forget(`org:${orgId}`);
  return { contractorsAllowed: !!b.contractors };
}

async function current_(store: Store, id: string): Promise<Doc> {
  const r = okId(id) ? await store.records.get('accountability', id) : null;
  if (!r) { throw new AccessError(404, 'Not found'); }
  if (r.end) { throw new AccessError(409, 'That accountability has ended'); }
  return r;
}

const mayDeputise = async (store: Store, uid: string, r: Doc) => r.uid === uid || can(uid, 'manage-access', await targetOf(store, r.orgId, r.scope));

/** POST /v1/accountability/:id/deputies { uid }: the organisation's own people, or vendor staff who see the scope. */
export async function addDeputy(store: Store, uid: string, id: string, body: any) {
  const r = await current_(store, id);
  if (!(await mayDeputise(store, uid, r))) { throw new AccessError(403, 'The Accountable Owner, or who manages access there, names deputies'); }
  const b = fromWire(body || {});
  if (!okId(b.uid)) { throw bad('Who (uid)'); }
  if (b.uid === r.uid) { throw bad('The Accountable Owner isn\'t their own deputy'); }
  if ((r.deputies || []).some((d: any) => d.uid === b.uid)) { return { ok: true }; }
  const own = await membershipIn(r.orgId, b.uid);
  const sees = own || await can(b.uid, 'view', await targetOf(store, r.orgId, r.scope));
  if (!sees) { throw new AccessError(409, 'A deputy is one of the organisation\'s people, or vendor staff who work on it'); }
  await store.records.update('accountability', id, cur => ({ deputies: [...(cur.deputies || []), { uid: b.uid, vendor: !own, since: new Date(), by: uid }] }));
  return { ok: true };
}

export async function removeDeputy(store: Store, uid: string, id: string, who: string) {
  const r = await current_(store, id);
  if (who !== uid && !(await mayDeputise(store, uid, r))) { throw new AccessError(403, 'The Accountable Owner, or who manages access there, removes deputies'); }
  await store.records.update('accountability', id, cur => ({ deputies: (cur.deputies || []).filter((d: any) => d.uid !== who) }));
  return { ok: true };
}

export function accountabilityRoutes(store: Store) {
  const orgs = Router(), items = Router();
  const uid = (res: any): string => res.locals.uid;
  orgs.get('/:orgId/accountability', handler(async (req, res) => { res.json(await list(store, uid(res), req.params.orgId, req.query)); }));
  orgs.put('/:orgId/accountability', handler(async (req, res) => { res.json(await assign(store, uid(res), req.params.orgId, req.body)); }));
  orgs.patch('/:orgId/accountability-settings', handler(async (req, res) => { res.json(await settings(store, uid(res), req.params.orgId, req.body)); }));
  items.post('/:id/deputies', handler(async (req, res) => { res.json(await addDeputy(store, uid(res), req.params.id, req.body)); }));
  items.delete('/:id/deputies/:uid', handler(async (req, res) => { res.json(await removeDeputy(store, uid(res), req.params.id, req.params.uid)); }));
  return { orgs, items };
}
