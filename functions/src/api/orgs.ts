/**
 * Organisations, their members and invitations, and adding people to an inspection (organisations.ts describes the
 * records). Written against the store; the platform API serves them.
 *
 *   POST   /v1/orgs                               { name, deploymentMode?, industryPreset? }   create (caller: owner)
 *   POST   /v1/orgs/:orgId/invites                { email, role }   an invitation (invitations.ts) with the roles the name
 *                                                 stands for (admin, engineer, viewer: identity/teams.ts ORG_ROLE)
 *   PUT    /v1/orgs/:orgId/members/:uid           { role }   their organisation-wide roles, as that name stands for
 *   DELETE /v1/orgs/:orgId/members/:uid           (oneself: leave)
 *   POST   /v1/inspections/:projectId/people      { userId, role?, readonly?, dailyReport? }
 *
 * Membership changes only here (the security rules don't let users write it). Each change reads the records it
 * changes in a transaction, so two at once can't undo each other.
 */
import { packsOf } from '../packs';
import { Router } from 'express';
import { AccessError, isManagerOf, can } from '../access';
import { endMembership, ORG_ROLE, setOrgRole, setTeamRole } from '../identity/teams';
import { invite } from './invitations';
import { isOperator } from './operator';
import { Store } from './store';
import { handler } from './http';

export type OrgRole = 'owner' | 'admin' | 'engineer' | 'viewer' | 'client';
const ROLES: OrgRole[] = ['owner', 'admin', 'engineer', 'viewer', 'client'];
export const DEPLOYMENT_MODES = ['asset-owner', 'service-provider'];
/** Limits for a new organisation until the platform admin sets its plan. */
export const DEFAULT_PLAN = { projects: 5, assets: 5, storage: 5, invitedUsers: 5 };
const K = (k: string) => k as any;

/** Who is calling: their uid and, from their verified token, email and name. */
export interface Caller { uid: string; email?: string; email_verified?: boolean; name?: string; }

const fail = (status: number, message: string) => new AccessError(status, message);

function cleanText(value: any, field: string, max = 120): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > max) { throw fail(400, `${field} is required (up to ${max} characters)`); }
  return text;
}

function cleanRole(value: any): OrgRole {
  if (!ROLES.includes(value)) { throw fail(400, 'Unknown role'); }
  return value;
}

export function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'org';
}

async function loadOrg(store: Store, orgId: any) {
  if (typeof orgId !== 'string' || !orgId) { throw fail(400, 'orgId is required'); }
  const org = await store.records.get('organisations', orgId);
  if (!org) { throw fail(404, 'Organisation not found'); }
  return org;
}

async function requireManager(org: any, uid: string) {
  if (!(await can(uid, 'manage-access', { orgId: org.id }))) { throw fail(403, 'Only an owner or admin can do this'); }
}

/** Create an organisation (on grants, as every organisation is made now); the caller becomes its first administrator
 *  and it becomes their home organisation. */
export async function createOrg(store: Store, caller: Caller, body: any): Promise<{ orgId: string }> {
  // an installation with operators (identity B1): they set organisations up, not whoever signs in
  if ((await store.records.list('operators')).length && !(await isOperator(store, caller.uid))) {
    throw fail(403, 'Organisations are set up by this installation\'s operators: ask them, or accept an invitation');
  }
  const name = cleanText(body.name, 'Name');
  const deploymentMode = DEPLOYMENT_MODES.includes(body.deploymentMode) ? body.deploymentMode : 'asset-owner';
  const industryPreset = typeof body.industryPreset === 'string' ? body.industryPreset.slice(0, 40) : 'generic';
  if ((await store.records.get('users', caller.uid))?.domain) { throw fail(409, 'You already belong to an organisation'); }
  const { newGrantOrg, firstAdministrator } = require('./operator');
  // (newGrantOrg checks there is room for one more organisation on this edition: features.ts)
  const orgId: string = await newGrantOrg(store, name, deploymentMode === 'service-provider' ? 'vendor' : 'enterprise', caller.uid);
  await store.records.update('organisations', orgId, () => ({ deploymentMode, industryPreset, industryPresets: [industryPreset] }));
  await firstAdministrator(store, orgId, caller.uid, 'welcome');
  // its industry's packs, as first-run setup sets them (their role names and words)
  const packs = packsOf({ industryPreset });
  if (packs.some(p => p !== 'generic')) { await require('./packs').setPacks(store, caller.uid, orgId, { packs }); }
  await store.records.update('users', caller.uid, () => ({ isDomainOwner: true, isExternalUser: false }));
  return { orgId };
}

/** Invite someone by email. Clients get read access to the listed clients' sites, assets and inspections. */
export async function inviteToOrg(store: Store, caller: Caller, orgId: string, body: any): Promise<{ inviteId: string }> {
  const org = await loadOrg(store, orgId);
  await requireManager(org, caller.uid);
  const email = cleanText(body.email, 'Email', 254).toLowerCase();
  if (!/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(email)) { throw fail(400, 'Enter a valid email address'); }
  const role = cleanRole(body.role);
  // an invitation with the organisation-wide roles that name stands for (invitations.ts)
  const keys = ORG_ROLE[role];
  if (!keys) { throw fail(409, 'An organisation\'s clients are organisations of their own: invite their people there'); }
  const roles = await store.records.list('functional_roles', { orgId: org.id });
  const grants = keys.map(k => ({ roleId: roles.find(r => r.key === k)?.id, scope: { kind: 'org', id: org.id } }));
  return { inviteId: (await invite(store, caller as any, org.id, { email, grants })).id };
}

/** Change a member's role (and, for clients, which clients they see). */
export async function setRole(store: Store, caller: Caller, orgId: string, uid: string, body: any): Promise<void> {
  const org = await loadOrg(store, orgId);
  await requireManager(org, caller.uid);
  const role = cleanRole(body.role);
  await setOrgRole(store, caller.uid, org.id, uid, role);
}

/** Remove a member (or leave). They also lose any per-item access they were given to this organisation's assets,
 *  clients, campaigns, sites and inspections. */
export async function removeMember(store: Store, caller: Caller, orgId: string, uid: string): Promise<void> {
  const org = await loadOrg(store, orgId);
  if (uid !== caller.uid) { await requireManager(org, caller.uid); }
  // the membership ends, and every grant resting on it (their per-item access included)
  await endMembership(store, caller.uid, org.id, uid);
  // nor a standards reviewer any more
  await store.records.update('organisations', org.id, cur => (cur.standardsReviewers || []).includes(uid)
    ? { standardsReviewers: cur.standardsReviewers.filter((x: string) => x !== uid) } : null);
  await require('./accountability').sync(store, org.id, caller.uid);     // what they were accountable for is vacant
  await store.records.update('users', uid, cur => cur.domain === org.id ? { domain: null, isDomainOwner: false } : null);
  await require('./handover').afterExit(store, org.id, uid, caller.uid);  // T3 signatures, deputy slots, sessions (D3)
}

/** Add someone to an inspection's team: its owners, editors and managers add anyone;
 *  someone accepting an invitation adds only themselves, with the role they were invited with. */
export async function addInspectionPerson(store: Store, caller: Caller, projectId: string, body: any): Promise<void> {
  const db = store.records;
  const project = await db.get('projects', String(projectId || '-'));
  if (!project) { throw fail(404, 'Not found'); }
  let { userId, role, readonly, dailyReport } = body || {};
  const manages = await can(caller.uid, 'manage-access', { project });
  if (!manages) {
    const invite = (await db.list(K('prospective_members'), { projectId: project.id }))
      .find(d => (d.email || '').toLowerCase() === (caller.email || '').toLowerCase());
    if (!invite || userId !== caller.uid) { throw fail(403, 'You can not add people to this inspection'); }
    role = invite.role; readonly = !!invite.readonly; dailyReport = !!invite.dailyReport;
  }
  if (typeof userId !== 'string' || !userId) { throw fail(400, 'Say who to add (userId)'); }
  if (role === 'owner' && project.people?.[caller.uid]?.role !== 'owner' && !(await isManagerOf(project, caller.uid))) {
    throw fail(403, 'Only an owner can add another owner');
  }
  // a grant on the inspection (an invitation being accepted was checked when it was sent)
  if (project.people?.[userId]) { return; }
  await setTeamRole(store, caller.uid, project, userId, role || 'editor', { system: !manages, extra: { readonly: !!readonly, dailyReport: !!dailyReport } });
}

export function orgsRoutes(store: Store): { orgs: Router, people: Router } {
  const caller = (res: any): Caller => res.locals.caller || { uid: res.locals.uid };
  const orgs = Router(), people = Router();
  orgs.post('/', handler(async (req, res) => { res.status(201).json(await createOrg(store, caller(res), req.body || {})); }));
  orgs.post('/:orgId/invites', handler(async (req, res) => { res.status(201).json(await inviteToOrg(store, caller(res), req.params.orgId, req.body || {})); }));
  orgs.put('/:orgId/members/:uid', handler(async (req, res) => { await setRole(store, caller(res), req.params.orgId, req.params.uid, req.body || {}); res.json({ ok: true }); }));
  orgs.delete('/:orgId/members/:uid', handler(async (req, res) => { await removeMember(store, caller(res), req.params.orgId, req.params.uid); res.json({ ok: true }); }));
  people.post('/:projectId/people', handler(async (req, res) => { await addInspectionPerson(store, caller(res), req.params.projectId, req.body || {}); res.json({ ok: true }); }));
  return { orgs, people };
}
