/**
 * Inspection teams and organisation members, for organisations on grants (platform plan, identity A3b). Grants are
 * the record; the fields today's screens show (an inspection's `people`, an organisation's `roles` and `memberIds`)
 * are written from them after every change (projectTeam, projectOrg), so those screens, and the code that still
 * reads the fields, carry on.
 */
import { AccessError, forget, ownerOf, resolve } from '../access';
import { Doc, Store } from '../api/store';
import { current, FunctionalRole, Permission, whyNotGrant } from './permissions';
import { PACKS } from './packs';

/** Today's team role names and the roles they are on grants (migrate.ts makes the three carried-over ones). */
export const TEAM_ROLE: Record<string, string> = {
  owner: 'inspection-lead', editor: 'inspection-editor', 'project manager': 'inspection-editor', approver: 'inspection-approver',
  reviewer: 'inspector', viewer: 'viewer', 'project member': 'technician',
};
const TEAM_NAME: Record<string, string> = {
  'inspection-lead': 'owner', 'inspection-editor': 'editor', 'inspection-approver': 'approver', inspector: 'reviewer', viewer: 'viewer', technician: 'project member',
};
/** Today's organisation roles and the roles they are on grants, at the organisation. */
export const ORG_ROLE: Record<string, string[]> = { owner: ['org-admin', 'inspector'], admin: ['org-admin', 'inspector'], engineer: ['inspector'], viewer: ['viewer'] };

const safe = (s: string) => s.replace(/[^A-Za-z0-9._@-]/g, '_').slice(0, 200);
const live = (g: any) => current({ start: g.start, end: g.end });

async function rolesOf(store: Store, orgId: string): Promise<Map<string, Doc>> {
  return new Map((await store.records.list('functional_roles', { orgId })).map(r => [r.id, r]));
}
async function roleByKey(store: Store, orgId: string, key: string): Promise<Doc> {
  const r = Array.from((await rolesOf(store, orgId)).values()).find(x => x.key === key);
  if (!r) { throw new AccessError(409, `The organisation has no "${key}" role`); }
  return r;
}

/**
 * How someone reaches records the organisation `owner` owns, worked on in `workspace`: their membership of the owner;
 * else, the workspace's staff, their membership there and the engagement between the two; else a guest membership
 * of the owner (made here).
 */
export async function reach(store: Store, owner: string, workspace: string, uid: string): Promise<{ membershipId: string; engagementId: string | null }> {
  const mine = (await store.records.list('memberships', { uid })).filter(m => current({ start: m.start, end: m.end, status: m.status || 'active' }));
  const there = mine.find(m => m.orgId === owner);
  if (there) { return { membershipId: there.id, engagementId: null }; }
  const staff = mine.find(m => m.orgId === workspace && m.type !== 'guest');
  if (staff && workspace !== owner) {
    const eng = (await store.records.list('engagements', { enterprise: owner, vendor: workspace }))
      .find(e => current({ start: e.start, end: e.end, status: e.status || 'active' }));
    if (eng) { return { membershipId: staff.id, engagementId: eng.id }; }
  }
  const id = safe(`${owner}--${uid}`);
  const was = await store.records.get('memberships', id);
  if (was) {
    await store.records.update('memberships', id, () => ({ status: 'active', end: null, type: was.type || 'guest' }));
    forget(`membership:${id}`);
  } else {
    await store.records.create('memberships', id, { uid, orgId: owner, type: 'guest', status: 'active', start: new Date(), end: null, createdAt: new Date() });
  }
  forget(`memberships:${uid}`);
  return { membershipId: id, engagementId: null };
}

async function endGrants(store: Store, grants: Doc[], by: string) {
  for (const g of grants) { await store.records.update('role_grants', g.id, () => ({ end: new Date(), endedBy: by })); forget(`grants:${g.uid}`); }
}

/** The current grants on an inspection. */
export async function teamGrants(store: Store, project: Doc): Promise<Doc[]> {
  return (await store.records.list('role_grants', { orgId: ownerOf(project) })).filter(g => g.scope?.kind === 'inspection' && g.scope?.id === project.id && live(g));
}

/**
 * Give someone a team role on an inspection (in place of the one they have). The caller may only give what they
 * could grant (no escalation; `system` skips that, for steps already checked, like an invitation being accepted).
 */
export async function setTeamRole(store: Store, by: string, project: Doc, person: string, teamRole: string, opts: { system?: boolean; extra?: any } = {}) {
  const key = TEAM_ROLE[teamRole];
  if (!key) { throw new AccessError(400, `Which team role (${Object.keys(TEAM_ROLE).join(', ')})`); }
  const owner = ownerOf(project)!;
  const role = await roleByKey(store, owner, key);
  if (!opts.system) {
    const { chain, grants } = await resolve(by, { project });
    const why = whyNotGrant(grants, by, person, role as unknown as FunctionalRole, chain);
    if (why) { throw new AccessError(403, why); }
  }
  const mine = (await teamGrants(store, project)).filter(g => g.uid === person);
  if (mine.length === 1 && mine[0].roleId === role.id) { await projectTeam(store, project.id, opts.extra ? { [person]: opts.extra } : undefined); return; }
  const r = await reach(store, owner, project.domain || owner, person);
  await endGrants(store, mine, by);
  await store.records.add('role_grants', { uid: person, orgId: owner, membershipId: r.membershipId, roleId: role.id, scope: { kind: 'inspection', id: project.id },
                                           engagementId: r.engagementId, start: new Date(), end: null, grantedBy: by, createdAt: new Date() });
  forget(`grants:${person}`);
  await projectTeam(store, project.id, opts.extra ? { [person]: opts.extra } : undefined);
}

/** Take someone off an inspection's team (their grants on it end). */
export async function leaveTeam(store: Store, by: string, project: Doc, person: string) {
  await endGrants(store, (await teamGrants(store, project)).filter(g => g.uid === person), by);
  await projectTeam(store, project.id);
}

/** Write an inspection's `people` from its grants (each person's strongest team role; other fields they had kept). */
export async function projectTeam(store: Store, projectId: string, extra?: Record<string, any>) {
  const project = await store.records.get('projects', projectId);
  if (!project) { return; }
  const roles = await rolesOf(store, ownerOf(project)!);
  const order = ['owner', 'editor', 'approver', 'reviewer', 'project member', 'viewer'];
  const people: Record<string, any> = {};
  for (const g of await teamGrants(store, project)) {
    const r = roles.get(g.roleId);
    const p: string[] = r?.permissions || [];
    const name = TEAM_NAME[r?.key] || (p.includes('manage-access') ? 'editor' : p.includes('approve') ? 'approver' : p.includes('review') ? 'reviewer'
      : p.includes('contribute') ? 'project member' : 'viewer');
    const was = people[g.uid]?.role;
    if (!was || order.indexOf(name) < order.indexOf(was)) {
      people[g.uid] = { readonly: false, dailyReport: false, ...(project.people?.[g.uid] || {}), ...(extra?.[g.uid] || {}), role: name };
    }
  }
  await store.records.update('projects', projectId, () => ({ people }));
}

/** Set a member's organisation-wide roles from today's role names (owner, admin, engineer, viewer). */
export async function setOrgRole(store: Store, by: string, orgId: string, person: string, legacyRole: string) {
  const keys = ORG_ROLE[legacyRole];
  if (!keys) { throw new AccessError(409, 'On grants, an organisation\'s clients are organisations of their own: give their people roles there'); }
  const membership = (await store.records.list('memberships', { uid: person })).find(m => m.orgId === orgId && m.type !== 'guest'
    && current({ start: m.start, end: m.end, status: m.status || 'active' }));
  if (!membership) { throw new AccessError(404, 'Not a member'); }
  const roles = await rolesOf(store, orgId);
  const want = await Promise.all(keys.map(k => roleByKey(store, orgId, k)));
  const { chain, grants } = await resolve(by, { orgId });
  for (const r of want) {
    const why = whyNotGrant(grants, by, person, r as unknown as FunctionalRole, chain);
    if (why) { throw new AccessError(403, why); }
  }
  const atOrg = (await store.records.list('role_grants', { orgId })).filter(g => g.uid === person && g.scope?.kind === 'org' && g.scope?.id === orgId && live(g));
  const isAdmin = (g: Doc) => roles.get(g.roleId)?.key === 'org-admin';
  if (atOrg.some(isAdmin) && !keys.includes('org-admin')) {
    const others = (await store.records.list('role_grants', { orgId })).filter(g => g.uid !== person && g.scope?.kind === 'org' && live(g) && isAdmin(g));
    if (!others.length) { throw new AccessError(409, 'The organisation needs another administrator first'); }
  }
  // the standards role (Standards Admin) stays; the rest of their organisation-wide roles are replaced
  const replaced = atOrg.filter(g => roles.get(g.roleId)?.key !== 'standards-admin' && !want.some(w => w.id === g.roleId));
  await endGrants(store, replaced, by);
  for (const r of want.filter(w => !atOrg.some(g => g.roleId === w.id))) {
    await store.records.add('role_grants', { uid: person, orgId, membershipId: membership.id, roleId: r.id, scope: { kind: 'org', id: orgId },
                                             engagementId: null, start: new Date(), end: null, grantedBy: by, createdAt: new Date() });
  }
  forget(`grants:${person}`);
  await projectOrg(store, orgId, { [person]: legacyRole });
}

/** End someone's membership of the organisation (every grant resting on it stops with it). */
export async function endMembership(store: Store, by: string, orgId: string, person: string) {
  const roles = await rolesOf(store, orgId);
  const admins = (await store.records.list('role_grants', { orgId })).filter(g => g.scope?.kind === 'org' && live(g) && roles.get(g.roleId)?.key === 'org-admin');
  if (admins.some(g => g.uid === person) && !admins.some(g => g.uid !== person)) { throw new AccessError(409, 'The organisation needs another administrator first'); }
  const ms = (await store.records.list('memberships', { uid: person })).filter(m => m.orgId === orgId && current({ start: m.start, end: m.end, status: m.status || 'active' }));
  if (!ms.length) { throw new AccessError(404, 'Not a member'); }
  for (const m of ms) { await store.records.update('memberships', m.id, () => ({ end: new Date(), status: 'ended', endedBy: by })); }
  forget(`memberships:${person}`, `grants:${person}`, ...ms.map(m => `membership:${m.id}`));
  await projectOrg(store, orgId);
}

/** Write an organisation's `memberIds` and `roles` from its memberships and organisation-wide grants (guests left out;
 *  `named`: a role name someone was just given, kept as named: owner and admin are both Organisation Admin). */
export async function projectOrg(store: Store, orgId: string, named?: Record<string, string>) {
  const org = await store.records.get('organisations', orgId);
  if (!org) { return; }
  const roles = await rolesOf(store, orgId);
  const members = (await store.records.list('memberships', { orgId })).filter(m => m.type !== 'guest' && current({ start: m.start, end: m.end, status: m.status || 'active' }));
  const grants = (await store.records.list('role_grants', { orgId })).filter(g => g.scope?.kind === 'org' && g.scope?.id === orgId && live(g));
  const out: Record<string, string> = {};
  for (const m of members) {
    const perms = new Set<string>();
    grants.filter(g => g.uid === m.uid && g.membershipId === m.id).forEach(g => (roles.get(g.roleId)?.administerOnly?.length ? [] : roles.get(g.roleId)?.permissions || []).forEach((p: string) => perms.add(p)));
    const shown = perms.has('administer') ? 'admin' : perms.has('contribute') ? 'engineer' : 'viewer';
    const kept = named?.[m.uid] || org.roles?.[m.uid];
    out[m.uid] = shown === 'admin' && (kept === 'owner' || kept === 'admin') ? kept : shown;
  }
  const people: Record<string, any> = {};
  Object.keys(out).forEach(u => { if (org.people?.[u]) { people[u] = org.people[u]; } });
  await store.records.update('organisations', orgId, () => ({ roles: out, memberIds: Object.keys(out), people }));
}

// ---------- owners and managed enterprises

/** Roles added to an organisation's own for today's team roles (the default pack has no exact match for them). */
export const CARRIED_OVER: FunctionalRole[] = [
  { key: 'inspection-lead', name: 'Inspection Lead', permissions: ['view', 'contribute', 'review', 'approve', 'manage-access'], qualificationsFor: ['approve'] },
  { key: 'inspection-editor', name: 'Inspection Editor', permissions: ['view', 'contribute', 'review', 'manage-access'] },
  { key: 'inspection-approver', name: 'Inspection Approver', permissions: ['view', 'contribute', 'review', 'approve'], qualificationsFor: ['approve'] },
];
/** What a vendor's staff may do in an enterprise that engages all of them (its ceiling). */
export const STAFF_CEILING: Permission[] = ['view', 'contribute', 'review', 'approve', 'manage-access'];
export const roleIdOf = (orgId: string, key: string) => safe(`${orgId}--${key}`);
export const engagementIdOf = (enterprise: string, vendor: string) => safe(`${enterprise}--${vendor}`);
export const enterpriseIdOf = (clientId: string) => safe(clientId);
export const allRoles = () => [...PACKS.generic.roles, ...CARRIED_OVER];

/** The organisation a new site, asset or inspection belongs to: a client's enterprise, else the workspace (null
 *  without one). */
export async function ownerFor(store: Store, domain: string | null, clientId?: string | null): Promise<string | null> {
  if (clientId) {
    // only a client of this organisation's own (the security review of 2026-11-30, T3)
    const c = await store.records.get('assets-company', clientId);
    if (!c || c.deleted) { throw new AccessError(400, 'No such client'); }
    if (!domain || c.domain !== domain) { throw new AccessError(403, 'That client is another organisation\'s'); }
    if (c.enterpriseId) { return c.enterpriseId; }
  }
  return domain && (await store.records.get('organisations', domain)) ? domain : null;
}

/** A client of a vendor on grants made an enterprise of its own (as the move makes them): managed by the vendor, with
 *  the roles, and an engagement for all the vendor's staff. */
export async function newManagedEnterprise(store: Store, vendor: string, client: Doc, by: string): Promise<string> {
  const ent = enterpriseIdOf(client.id), now = new Date();
  if (await store.records.get('organisations', ent)) { throw new AccessError(409, `An organisation ${ent} exists already`); }
  await store.records.create('organisations', ent, { name: client.companyName || client.id, kind: 'enterprise', managedBy: vendor, accessModel: 'grants',
                                                     memberIds: [], roles: {}, createdBy: by, createdAt: now });
  for (const r of allRoles()) {
    await store.records.create('functional_roles', roleIdOf(ent, r.key!), { ...r, orgId: ent, version: 1, pack: 'generic', createdAt: now });
  }
  await store.records.create('engagements', engagementIdOf(ent, vendor), { enterprise: ent, vendor, scopes: [{ kind: 'org', id: ent }], ceiling: STAFF_CEILING,
                                                                            allStaff: true, history: 'approved_full', start: now, end: null, status: 'active', rosterApproval: false, createdBy: by, createdAt: now });
  await store.records.update('assets-company', client.id, () => ({ enterpriseId: ent }));
  return ent;
}

/** The vendor through whose engagement someone works on an owner's records (their organisation, engaged by it), or
 *  null: an inspection they make is that vendor's work (performedBy), which its staff always see (blueprint 14.12). */
export async function vendorFor(store: Store, uid: string, owner: string): Promise<string | null> {
  const mine = (await store.records.list('memberships', { uid })).filter(m => m.type !== 'guest' && current({ start: m.start, end: m.end, status: m.status || 'active' }));
  if (mine.some(m => m.orgId === owner)) { return null; }
  for (const m of mine) {
    const e = (await store.records.list('engagements', { enterprise: owner, vendor: m.orgId })).find(x => current({ start: x.start, end: x.end, status: x.status || 'active' }));
    if (e) { return m.orgId; }
  }
  return null;
}
