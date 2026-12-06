/**
 * The readiness check before an organisation goes live (platform plan, identity B4; blueprint 14.10): a page of
 * warnings, not a gate. Read from its grants as they are:
 *
 *   - every site has an Accountable Owner (the role marked accountable, at the site or, inherited, the organisation;
 *     blueprint 14.6: the nearest one above), an employee, and only one at each scope;
 *   - every site has someone who can approve and sign (T2) and two who can give the second signature (T3), counting
 *     the organisation's people and the staff of vendors it engages (with "signing needs a qualification" on, only
 *     those with a verified one valid for the tier; off, who couldn't sign once it is switched on: identity C4);
 *   - more than one administrator; members without a role.
 *
 *   GET /v1/orgs/:orgId/readiness    (manage access or administer there)
 */
import { Router } from 'express';
import { AccessError, can, permissionsFor, ownerOf } from '../access';
import { current } from '../identity/permissions';
import { Doc, Store } from './store';
import { handler } from './http';
import { qualificationFor } from './qualifications';

const live = (x: any) => current({ start: x.start, end: x.end, status: x.status || 'active' });

export interface Check { id: string; status: 'ok' | 'warning' | 'info'; label: string; detail?: string; items?: string[]; }

export async function readiness(store: Store, uid: string, orgId: string) {
  const org = typeof orgId === 'string' && orgId ? await store.records.get('organisations', orgId) : null;
  if (!org) { throw new AccessError(404, 'Organisation not found'); }
  if (!(await can(uid, 'manage-access', { orgId })) && !(await can(uid, 'administer', { orgId }))) {
    throw new AccessError(403, 'Only people who manage access see its readiness');
  }
  const [roles, grantsAll, memberships, sitesAll, engagements] = await Promise.all([
    store.records.list('functional_roles', { orgId }), store.records.list('role_grants', { orgId }), store.records.list('memberships', { orgId }),
    store.records.list('sites', { ownerOrg: orgId }), store.records.list('engagements', { enterprise: orgId }),
  ]);
  const roleOf = new Map<string, Doc>(roles.map(r => [r.id, r]));
  const grants = grantsAll.filter(live);
  const members = memberships.filter(live);
  const memberOf = new Map<string, Doc>(members.map(m => [m.uid, m]));
  const names = new Map<string, string>();
  const nameOf = async (u: string) => {
    if (!names.has(u)) { const p = await store.records.get('users', u); names.set(u, p?.displayName || p?.email || u); }
    return names.get(u)!;
  };
  const sites = sitesAll.filter(s => ownerOf(s) === orgId && !s.deleted).sort((a, b) => String(a.name).localeCompare(b.name));

  // who might sign: the organisation's people with grants, and all the staff of vendors it engages
  const candidates = new Set<string>(grants.map(g => g.uid));
  for (const e of engagements.filter(e => live(e) && e.allStaff)) {
    (await store.records.list('memberships', { orgId: e.vendor })).filter(m => live(m) && m.type !== 'guest').forEach(m => candidates.add(m.uid));
  }

  const accountable = (scope: { kind: string; id: string }) => grants.filter(g => g.scope?.kind === scope.kind && g.scope?.id === scope.id && roleOf.get(g.roleId)?.accountable);
  const atOrg = accountable({ kind: 'org', id: orgId });
  const rows: any[] = [];
  const unqualified = new Set<string>();
  for (const s of sites) {
    const own = accountable({ kind: 'site', id: s.id });
    const ao = own.length ? own : atOrg;
    const signers: string[] = [], critical: string[] = [];
    for (const u of Array.from(candidates)) {
      const p = await permissionsFor(u, { site: s });
      // with "signing needs a qualification" on, only those with one valid for the tier count (C4)
      for (const [perm, tier, into] of [['approve', 'T2', signers], ['approve-critical', 'T3', critical]] as [string, 'T2' | 'T3', string[]][]) {
        if (!p.includes(perm as any)) { continue; }
        if (await qualificationFor(store, u, tier, null)) { into.push(u); continue; }
        unqualified.add(u);
        if (!(await require('./qualifications').qualificationEnforced(store, org))) { into.push(u); }
      }
    }
    rows.push({
      siteId: s.id, siteName: s.name || s.id,
      accountable: await Promise.all(ao.map(async g => ({ uid: g.uid, name: await nameOf(g.uid), role: roleOf.get(g.roleId)?.name,
                                                           inherited: !own.length, type: memberOf.get(g.uid)?.type || null }))),
      signers: signers.length, secondSigners: critical.length,
    });
  }

  const checks: Check[] = [];
  const vacant = rows.filter(r => !r.accountable.length).map(r => r.siteName);
  checks.push(vacant.length
    ? { id: 'accountable', status: 'warning', label: `No Accountable Owner at ${vacant.length} of ${rows.length} ${rows.length === 1 ? 'site' : 'sites'}`,
        detail: 'Give someone the accountable role at the site, or at the organisation (sites without their own take it from there).', items: vacant }
    : { id: 'accountable', status: rows.length ? 'ok' : 'info', label: rows.length ? 'Every site has an Accountable Owner' : 'No sites yet: the organisation\'s Accountable Owner covers its assets',
        detail: atOrg.length ? undefined : (rows.length ? undefined : 'Nobody holds the accountable role for the whole organisation either.') });
  const notEmployee = rows.flatMap(r => r.accountable.filter((a: any) => a.type !== 'employee').map((a: any) => `${a.name} (${r.siteName})`));
  if (notEmployee.length) {
    checks.push({ id: 'accountable-employee', status: 'warning', label: 'Accountable Owners who aren\'t employees', items: Array.from(new Set(notEmployee)),
                  detail: 'Accountability stays with the organisation\'s own employees; contractors only where the organisation allows it, vendor staff never.' });
  }
  const crowded = rows.filter(r => r.accountable.length > 1).map(r => r.siteName);
  if (crowded.length) {
    checks.push({ id: 'accountable-one', status: 'warning', label: 'More than one Accountable Owner', items: crowded,
                  detail: 'One person is accountable at each scope (deputies come later); end the others\' grants.' });
  }
  const noSigner = rows.filter(r => !r.signers).map(r => r.siteName);
  checks.push(noSigner.length
    ? { id: 'signers', status: 'warning', label: `${noSigner.length} ${noSigner.length === 1 ? 'site has' : 'sites have'} nobody who can approve and sign`, items: noSigner }
    : { id: 'signers', status: rows.length ? 'ok' : 'info', label: 'Every site has someone who can approve and sign' });
  const fewCritical = rows.filter(r => r.secondSigners < 2).map(r => `${r.siteName} (${r.secondSigners})`);
  checks.push(fewCritical.length
    ? { id: 'second-signers', status: 'warning', label: `${fewCritical.length} ${fewCritical.length === 1 ? 'site has' : 'sites have'} fewer than two people for critical items`,
        detail: 'Safety and regulatory items need two different signers with the second-signature permission.', items: fewCritical }
    : { id: 'second-signers', status: rows.length ? 'ok' : 'info', label: 'Every site has two people for critical items' });
  const without = await Promise.all(Array.from(unqualified).map(nameOf));
  checks.push((await require('./qualifications').qualificationEnforced(store, org))
    ? { id: 'qualifications', status: without.length ? 'warning' : 'ok',
        label: without.length ? `${without.length} ${without.length === 1 ? 'person' : 'people'} with approve rights can't sign: no verified qualification` : 'Signers\' qualifications are checked',
        ...(without.length ? { items: without, detail: 'Signing needs a verified qualification valid today; they add theirs and someone who manages access verifies it.' } : {}) }
    : { id: 'qualifications', status: 'info', label: 'Signing doesn\'t need a qualification yet',
        detail: without.length ? 'Once switched on, these people couldn\'t sign until a verified qualification is recorded.' : 'Everyone with approve rights has a verified qualification: it can be switched on.',
        ...(without.length ? { items: without } : {}) });
  const admins = new Set(grants.filter(g => roleOf.get(g.roleId)?.key === 'org-admin' && g.scope?.kind === 'org').map(g => g.uid));
  checks.push(admins.size > 1
    ? { id: 'admins', status: 'ok', label: `${admins.size} administrators` }
    : { id: 'admins', status: 'warning', label: admins.size ? 'Only one administrator' : 'No administrator',
        detail: 'If they leave, nobody can manage the organisation\'s people and settings: invite a second.' });
  const roleless = members.filter(m => m.type !== 'guest' && !grants.some(g => g.uid === m.uid));
  if (roleless.length) {
    checks.push({ id: 'roleless', status: 'info', label: `${roleless.length} ${roleless.length === 1 ? 'member has' : 'members have'} no role`,
                  items: await Promise.all(roleless.map(m => nameOf(m.uid))) });
  }
  return { ready: !checks.some(c => c.status === 'warning'), checks, sites: rows };
}

export function readinessRoutes(store: Store) {
  const orgs = Router();
  orgs.get('/:orgId/readiness', handler(async (req, res) => { res.json(await readiness(store, res.locals.uid, req.params.orgId)); }));
  return { orgs };
}
