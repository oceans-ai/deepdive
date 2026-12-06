/**
 * Roles and grants (platform plan, identity A1–A2; blueprint section 14). The permissions are fixed
 * (identity/permissions.ts); an organisation's functional roles bundle them; a grant gives a member a role at a scope
 * of the asset tree (the organisation, a site, an asset, an inspection; areas, units and FLOCs with the plant's tag tree).
 *
 *   GET    /v1/me/permissions?org=|site=|asset=|inspection=   what the caller may do there
 *                                                        { permissions: [...], administerOnly: [areas administered in part] }
 *   GET    /v1/orgs/:orgId/roles                         the organisation's roles (its members)
 *   GET    /v1/orgs/:orgId/roles                         (also: retired ones; what each permission lets people do)
 *   POST   /v1/orgs/:orgId/roles/pack   { pack, rename? } an industry's pack (default, solar, offshore): its names for the
 *                                                        roles the organisation has, the roles it lacks (administer: roles)
 *   POST   /v1/orgs/:orgId/roles        { name, permissions, description?, qualificationsFor?, administerOnly? }  its own
 *   PATCH  /v1/roles/:id                { ...the same, why? }   a new version (the old kept); nobody adds to a role they
 *                                                        hold; the Organisation Admin role keeps administer + manage access
 *   POST   /v1/roles/:id/retire                          once nobody holds it (kept, for the record)
 *   GET    /v1/roles/:id/versions
 *   GET    /v1/orgs/:orgId/grants                        its grants, current and past (manage-access there)
 *   POST   /v1/orgs/:orgId/grants  { uid, roleId, scope: { kind, id }, start?, end? }   { id }
 *   DELETE /v1/grants/:id                                ends the grant now (kept, so who had access when stays known)
 *
 * Granting and ending follow "no escalation": an Organisation Admin may grant any of the organisation's roles in it,
 * but not to themselves; anyone else only what they hold themselves, where they manage access (whyNotGrant). Only
 * every organisation (all on grants since migration 0006).
 */
import { Router } from 'express';
import { AccessError, adminAreasFor, can, forget, membershipIn, ownerOf, permissionsFor, resolve, Target } from '../access';
import { current, FunctionalRole, Permission, PERMISSION_INFO, PERMISSIONS, ScopeRef, time, whyNotGrant } from '../identity/permissions';
import { PACKS } from '../identity/packs';
import { projectOrg, projectTeam } from '../identity/teams';
import { Doc, Store } from './store';
import { fromWire, handler } from './http';

const bad = (m: string) => new AccessError(400, m);
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/') && !v.includes('..');
const GRANTABLE: ScopeRef['kind'][] = ['org', 'site', 'asset', 'inspection'];   // areas, units, FLOCs: with the plant's tag tree

async function orgFor(store: Store, orgId: any): Promise<Doc> {
  const org = okId(orgId) ? await store.records.get('organisations', orgId) : null;
  if (!org) { throw new AccessError(404, 'Organisation not found'); }
  return org;
}

/** What a scope is, as a check's target, when it is in the organisation. */
export async function targetOf(store: Store, orgId: string, scope: any): Promise<Target> {
  if (!scope || !GRANTABLE.includes(scope.kind) || !okId(scope.id)) { throw bad(`A scope: { kind: ${GRANTABLE.join(' | ')}, id }`); }
  if (scope.kind === 'org') {
    if (scope.id !== orgId) { throw bad('That scope is another organisation'); }
    return { orgId };
  }
  const kind = scope.kind === 'site' ? 'sites' : scope.kind === 'asset' ? 'assets' : 'projects';
  const rec = await store.records.get(kind, scope.id);
  if (!rec || ownerOf(rec) !== orgId) { throw new AccessError(404, `No such ${scope.kind} in the organisation`); }   // its owner's
  return scope.kind === 'site' ? { site: rec } : scope.kind === 'asset' ? { asset: rec } : { project: rec };
}

/** GET /v1/me/permissions */
export async function myPermissions(store: Store, uid: string, q: any) {
  let t: Target;
  if (q.site) {
    const st = okId(q.site) ? await store.records.get('sites', q.site) : null;
    if (!st) { throw new AccessError(404, 'Not found'); }
    t = { site: st };
  } else if (q.inspection) {
    const p = okId(q.inspection) ? await store.records.get('projects', q.inspection) : null;
    if (!p) { throw new AccessError(404, 'Not found'); }
    t = { project: p };
  } else if (q.asset) {
    const a = okId(q.asset) ? await store.records.get('assets', q.asset) : null;
    if (!a) { throw new AccessError(404, 'Not found'); }
    t = { asset: a };
  } else if (q.org) {
    if (!okId(q.org)) { throw bad('Which organisation'); }
    t = { orgId: q.org };
  } else {
    throw bad('Ask about an org, site, asset or inspection');
  }
  return { permissions: (await permissionsFor(uid, t)).sort((a, b) => PERMISSIONS.indexOf(a) - PERMISSIONS.indexOf(b)),
           administerOnly: await adminAreasFor(uid, t) };
}

export async function listRoles(store: Store, uid: string, orgId: string) {
  await orgFor(store, orgId);
  if (!(await membershipIn(orgId, uid)) && !(await can(uid, 'view', { orgId }))) { throw new AccessError(403, 'Only its members see its roles'); }
  const all = (await store.records.list('functional_roles', { orgId })).sort((a, b) => String(a.name).localeCompare(b.name));
  return { roles: all.filter(r => !r.retired), retired: all.filter(r => r.retired), permissions: PERMISSION_INFO };
}

export async function addPack(store: Store, uid: string, orgId: string, b: any) {
  await orgFor(store, orgId);
  const pack = PACKS[String(b?.pack || '')];
  if (!pack) { throw bad(`Which pack (${Object.keys(PACKS).join(', ')})`); }
  if (!(await can(uid, 'administer', { orgId }, 'roles'))) { throw new AccessError(403, 'Only its administrators change its roles'); }
  const have = await store.records.list('functional_roles', { orgId });
  const added: string[] = [];
  let renamed = 0;
  for (const r of pack.roles) {
    const same = have.find(x => x.key === r.key && !x.retired);
    if (!same) {
      added.push(await store.records.add('functional_roles', { ...r, orgId, version: 1, pack: b.pack, createdBy: uid, createdAt: new Date() }));
    } else if (b.rename !== false && same.name !== r.name) {
      // the industry's name for the same role (its permissions as the organisation has them)
      await newVersion(store, same, { name: r.name, pack: b.pack }, uid, `named as in the ${pack.name} pack`);
      renamed++;
    }
  }
  await store.records.update('organisations', orgId, () => ({ rolePack: b.pack }));
  return { added: added.length, renamed };
}

// ---------- the organisation's own roles

const ROLE_FIELDS = ['name', 'description', 'permissions', 'qualificationsFor', 'administerOnly'];

function cleanRole(b: any, partial: boolean) {
  const out: any = {};
  if (!partial || b?.name !== undefined) {
    const name = String(b?.name || '').trim().slice(0, 80);
    if (!name) { throw bad('A role has a name'); }
    out.name = name;
  }
  if (b?.description !== undefined) { out.description = String(b.description || '').slice(0, 500); }
  if (!partial || b?.permissions !== undefined) {
    const p = Array.isArray(b?.permissions) ? Array.from(new Set(b.permissions)) : [];
    if (!p.length || p.some((x: any) => !PERMISSIONS.includes(x))) { throw bad(`What it can do: some of ${PERMISSIONS.join(', ')}`); }
    out.permissions = PERMISSIONS.filter(x => p.includes(x));
  }
  if (b?.qualificationsFor !== undefined) {
    const q = Array.isArray(b.qualificationsFor) ? b.qualificationsFor : [];
    if (q.some((x: any) => x !== 'approve' && x !== 'approve-critical')) { throw bad('Qualifications are for approving'); }
    out.qualificationsFor = q;
  }
  if (b?.administerOnly !== undefined) {
    const a = Array.isArray(b.administerOnly) ? b.administerOnly : [];
    if (a.some((x: any) => !['standards', 'roles', 'organisation', 'sso'].includes(x))) { throw bad('Administer: which parts'); }
    out.administerOnly = a;
  }
  return out;
}

/** A role changed as a new version (the one before kept in role_versions). */
async function newVersion(store: Store, role: Doc, changes: any, by: string, why: string) {
  const version = (role.version || 1) + 1;
  await store.records.add('role_versions', { roleId: role.id, orgId: role.orgId, version: role.version || 1,
    snapshot: Object.fromEntries(ROLE_FIELDS.concat(['key', 'accountable']).map(k => [k, role[k] ?? null])), replacedBy: by, replacedAt: new Date(), why });
  await store.records.update('functional_roles', role.id, () => ({ ...changes, version, updatedBy: by, updatedAt: new Date() }));
  forget(`role:${role.id}`);
}

async function mayChangeRoles(store: Store, uid: string, orgId: string) {
  await orgFor(store, orgId);
  if (!(await can(uid, 'administer', { orgId }, 'roles'))) { throw new AccessError(403, 'Only its administrators change its roles'); }
}

/** Whether someone holds the role now (a grant of it, current). */
async function holds(store: Store, uid: string, role: Doc): Promise<boolean> {
  return (await store.records.list('role_grants', { orgId: role.orgId, uid })).some(g => g.roleId === role.id && current({ start: g.start, end: g.end }));
}

/** Whether someone administers what a role would: the whole organisation (no areas), else each of its areas. */
async function administersAll(uid: string, orgId: string, areas: string[]): Promise<boolean> {
  if (await can(uid, 'administer', { orgId })) { return true; }
  if (!areas.length) { return false; }
  return (await Promise.all(areas.map(a => can(uid, 'administer', { orgId }, a as any)))).every(Boolean);
}

export async function createRole(store: Store, uid: string, orgId: string, b: any) {
  await mayChangeRoles(store, uid, orgId);
  const r = cleanRole(b, false);
  // administer in full only from someone who administers in full (a roles administrator can't make an Organisation Admin)
  if (r.permissions.includes('administer') && !(await administersAll(uid, orgId, r.administerOnly || []))) {
    throw new AccessError(403, 'Only administrators of the whole organisation make a role that administers it');
  }
  const taken = (await store.records.list('functional_roles', { orgId })).some(x => !x.retired && x.name.toLowerCase() === r.name.toLowerCase());
  if (taken) { throw new AccessError(409, 'The organisation has a role of that name'); }
  const key = `custom-${r.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)}-${Math.random().toString(36).slice(2, 6)}`;
  return { id: await store.records.add('functional_roles', { ...r, key, orgId, custom: true, version: 1, createdBy: uid, createdAt: new Date() }) };
}

export async function updateRole(store: Store, uid: string, id: string, b: any) {
  const role = okId(id) ? await store.records.get('functional_roles', id) : null;
  if (!role || role.retired) { throw new AccessError(404, 'No such role'); }
  await mayChangeRoles(store, uid, role.orgId);
  const r = cleanRole(b, true);
  if (!Object.keys(r).length) { throw bad('Nothing to change'); }
  const before: string[] = role.permissions || [], after: string[] = r.permissions || before;
  const more = after.filter(p => !before.includes(p));
  // Widening is more permissions, administering more of the organisation (an area added, or the limit cleared), or
  // fewer qualifications asked of its approvers.
  const onlyBefore: string[] = role.administerOnly || [], onlyAfter: string[] = r.administerOnly ?? onlyBefore;
  const administersMore = after.includes('administer') && !more.includes('administer') && onlyBefore.length > 0
    && (!onlyAfter.length || onlyAfter.some(a => !onlyBefore.includes(a)));
  const fewerQualifications = (role.qualificationsFor || []).some((q: string) => !(r.qualificationsFor ?? role.qualificationsFor).includes(q));
  // no escalation: nobody widens a role they hold themselves; administering more only from those who administer in full
  if ((more.length || administersMore || fewerQualifications) && await holds(store, uid, role)) {
    throw new AccessError(403, 'You hold this role: someone else widens what it can do');
  }
  if ((more.includes('administer') || administersMore) && !(await administersAll(uid, role.orgId, onlyAfter))) {
    throw new AccessError(403, 'Only administrators of the whole organisation make a role administer more of it');
  }
  if (role.key === 'org-admin' && !(['administer', 'manage-access'] as Permission[]).every(p => after.includes(p))) {
    throw new AccessError(409, 'The Organisation Admin role keeps administering and managing access (the organisation needs them)');
  }
  if (r.name && r.name.toLowerCase() !== String(role.name).toLowerCase()
      && (await store.records.list('functional_roles', { orgId: role.orgId })).some(x => x.id !== role.id && !x.retired && x.name.toLowerCase() === r.name.toLowerCase())) {
    throw new AccessError(409, 'The organisation has a role of that name');
  }
  await newVersion(store, role, r, uid, String(b?.why || '').slice(0, 300) || 'changed');
  return { id, version: (role.version || 1) + 1 };
}

export async function retireRole(store: Store, uid: string, id: string) {
  const role = okId(id) ? await store.records.get('functional_roles', id) : null;
  if (!role || role.retired) { throw new AccessError(404, 'No such role'); }
  await mayChangeRoles(store, uid, role.orgId);
  if (role.key === 'org-admin') { throw new AccessError(409, 'The organisation keeps its Organisation Admin role'); }
  const held = (await store.records.list('role_grants', { orgId: role.orgId })).filter(g => g.roleId === role.id && current({ start: g.start, end: g.end }));
  if (held.length) { throw new AccessError(409, `${held.length} ${held.length === 1 ? 'person holds' : 'people hold'} it: end their grants first`); }
  await newVersion(store, role, { retired: true, retiredAt: new Date() }, uid, 'retired');
  return { ok: true };
}

export async function roleVersions(store: Store, uid: string, id: string) {
  const role = okId(id) ? await store.records.get('functional_roles', id) : null;
  if (!role) { throw new AccessError(404, 'No such role'); }
  await listRoles(store, uid, role.orgId);
  const old = (await store.records.list('role_versions', { roleId: id })).sort((a, b) => b.version - a.version);
  return { current: role, versions: old };
}

export async function listGrants(store: Store, uid: string, orgId: string) {
  await orgFor(store, orgId);
  if (!(await can(uid, 'manage-access', { orgId })) && !(await can(uid, 'administer', { orgId }, 'roles'))) {
    throw new AccessError(403, 'Only people who manage access see its grants');
  }
  const [grants, roles] = await Promise.all([store.records.list('role_grants', { orgId }), store.records.list('functional_roles', { orgId })]);
  const name = new Map(roles.map(r => [r.id, r.name]));
  return { grants: grants.map(g => ({ ...g, roleName: name.get(g.roleId) || null, current: current({ start: g.start, end: g.end }) })) };
}

export async function mayGrant(store: Store, uid: string, toUid: string, role: FunctionalRole, orgId: string, scope: ScopeRef) {
  const t = await targetOf(store, orgId, scope);
  const { chain, grants } = await resolve(uid, t);
  const why = whyNotGrant(grants, uid, toUid, role, chain);
  if (why) { throw new AccessError(403, why); }
}

/** The fields today's screens show, written again after a grant on the organisation or an inspection changes. */
async function reflect(store: Store, orgId: string, scope: ScopeRef) {
  if (scope?.kind === 'org') { await projectOrg(store, orgId); }
  if (scope?.kind === 'inspection') { await projectTeam(store, scope.id); }
}

export async function addGrant(store: Store, uid: string, orgId: string, body: any) {
  await orgFor(store, orgId);
  const b = fromWire(body || {});
  if (!okId(b.uid)) { throw bad('Who (uid)'); }
  const role = okId(b.roleId) ? await store.records.get('functional_roles', b.roleId) : null;
  if (!role || role.orgId !== orgId) { throw new AccessError(404, 'No such role in the organisation'); }
  const membership = await membershipIn(orgId, b.uid);
  if (!membership) { throw new AccessError(409, 'Only the organisation\'s members get its roles (vendor staff: through an engagement)'); }
  const scope: ScopeRef = { kind: b.scope?.kind, id: b.scope?.id };
  await mayGrant(store, uid, b.uid, role as any, orgId, scope);
  if (role.accountable) {
    // the Accountable Owner (accountability.ts): the organisation, a site or an asset; one per scope; its own people
    const acc = require('./accountability');
    if (!['org', 'site', 'asset'].includes(scope.kind)) { throw bad('Accountable Owners are for the organisation, a site or an asset'); }
    const why = await acc.whyNotAccountable(store, orgId, b.uid);
    if (why) { throw new AccessError(409, why); }
    await acc.sync(store, orgId, uid);
    const held = (await store.records.list('accountability', { orgId })).find(r => !r.end && r.scope?.kind === scope.kind && r.scope?.id === scope.id && r.uid !== b.uid);
    if (held) { throw new AccessError(409, 'It has an Accountable Owner already: name the new one under Accountable Owners (they replace the one before)'); }
  }
  const start = b.start ? time(b.start) : null, end = b.end ? time(b.end) : null;
  if ((b.start && start === null) || (b.end && end === null) || (start !== null && end !== null && end <= start)) { throw bad('Start and end dates'); }
  const id = await store.records.add('role_grants', {
    uid: b.uid, orgId, membershipId: membership.id, roleId: role.id, scope, start: start ? new Date(start) : new Date(), end: end ? new Date(end) : null,
    grantedBy: uid, createdAt: new Date(),
  });
  forget(`grants:${b.uid}`);
  await reflect(store, orgId, scope);
  if (role.accountable) { await require('./accountability').sync(store, orgId, uid); }
  return { id };
}

export async function endGrant(store: Store, uid: string, id: string) {
  const g = okId(id) ? await store.records.get('role_grants', id) : null;
  if (!g) { throw new AccessError(404, 'Not found'); }
  if (!current({ start: null, end: g.end })) { return { ok: true }; }       // already ended
  const role = await store.records.get('functional_roles', g.roleId);
  if (!role) { throw new AccessError(409, 'Its role is gone'); }
  // ending someone else's grant needs the same right as giving it; anyone may give up their own
  if (g.uid !== uid) { await mayGrant(store, uid, g.uid, role as any, g.orgId, g.scope); }
  if ((role.permissions || []).includes('administer') && !role.administerOnly?.length && g.scope?.kind === 'org') {
    const admins = (await store.records.list('role_grants', { orgId: g.orgId })).filter(x => x.id !== g.id && x.roleId === g.roleId && current({ start: x.start, end: x.end }));
    if (!admins.length) { throw new AccessError(409, 'The organisation needs another administrator first'); }
  }
  await store.records.update('role_grants', id, () => ({ end: new Date(), endedBy: uid }));
  forget(`grants:${g.uid}`);
  await reflect(store, g.orgId, g.scope);
  if (role.accountable) { await require('./accountability').sync(store, g.orgId, uid); }   // vacant now, unless replaced
  return { ok: true };
}

export function identityRoutes(store: Store) {
  const me = Router(), orgs = Router(), grants = Router(), roles = Router();
  const uid = (res: any): string => res.locals.uid;
  // a service account also learns its token's scopes (scopes.ts): null, everything its role allows
  me.get('/permissions', handler(async (req, res) => { res.json({ ...await myPermissions(store, uid(res), req.query),
    ...(res.locals.service ? { scopes: Array.isArray(res.locals.service.scopes) ? res.locals.service.scopes : null } : {}) }); }));
  orgs.get('/:orgId/roles', handler(async (req, res) => { res.json(await listRoles(store, uid(res), req.params.orgId)); }));
  orgs.post('/:orgId/roles', handler(async (req, res) => { res.status(201).json(await createRole(store, uid(res), req.params.orgId, req.body)); }));
  roles.patch('/:id', handler(async (req, res) => { res.json(await updateRole(store, uid(res), req.params.id, req.body)); }));
  roles.post('/:id/retire', handler(async (req, res) => { res.json(await retireRole(store, uid(res), req.params.id)); }));
  roles.get('/:id/versions', handler(async (req, res) => { res.json(await roleVersions(store, uid(res), req.params.id)); }));
  orgs.post('/:orgId/roles/pack', handler(async (req, res) => { res.json(await addPack(store, uid(res), req.params.orgId, req.body)); }));
  orgs.get('/:orgId/grants', handler(async (req, res) => { res.json(await listGrants(store, uid(res), req.params.orgId)); }));
  orgs.post('/:orgId/grants', handler(async (req, res) => { res.status(201).json(await addGrant(store, uid(res), req.params.orgId, req.body)); }));
  grants.delete('/:id', handler(async (req, res) => { res.json(await endGrant(store, uid(res), req.params.id)); }));
  return { me, orgs, grants, roles };
}
