/**
 * The signed-in person's own records, other people's profiles, and the organisation's clients, sites and settings,
 * through the API instead of the browser's database SDK (platform plan, step 3).
 *
 *   GET    /v1/people/:id                   a person's profile: whole to those who work with them, else their name only
 *   POST   /v1/people          { ids }      several (up to 500)
 *   POST   /v1/me/profile                     the caller's profile made when they have none (a first Keycloak sign-in)
 *   PATCH  /v1/me              { ... }      the caller's own profile: anything but their organisation (domain,
 *                                           isDomainOwner) and isExternalUser, which may only be set to true
 *   POST   /v1/me/industries   { industry, op: add | only | remove }
 *   POST   /v1/notifications/:id/read       the caller's own notifications
 *   DELETE /v1/notifications/:id
 *   POST   /v1/clients         { companyName, address?, ... }       a client (assets-company) in the caller's organisation
 *   PATCH  /v1/clients/:id     { companyName?, address?, ..., defaultStandards? }   (the standards its inspections start with)
 *   POST   /v1/sites           { name, clientId?, location?, ... }  a site
 *   PATCH  /v1/sites/:id
 *   PATCH  /v1/orgs/:orgId     { name?, deploymentMode?, industryPreset?, industryPresets?, standardsReviewers? }
 *                                           the organisation's owners and admins
 *
 * Times may be sent as {"$time": ISO text} (http.ts fromWire). Records come back with times so tagged (wireJson).
 */
import { CLIENT_VIEWS } from './client-view';
import { checkedDefaults } from '../standards-applied';
import { Router } from 'express';
import { AccessError, canEditInOrg, isManagerOf } from '../access';
import { newManagedEnterprise, ownerFor } from '../identity/teams';
import { Doc, Store } from './store';
import { fromWire, handler, wireJson } from './http';
import { withLinks } from './links';

const bad = (m: string) => new AccessError(400, m);
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/') && !v.includes('..');
const text = (v: any, max = 500) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max);

/** What others see of a person: their record without anything about their sign-in. */
const profile = async (u: Doc | null) => u ? wireJson(await withLinks('users', (({ idToken, ...rest }) => rest)(u))) : null;

/**
 * The people someone works with (security review T7): those of an organisation they belong to (also through an
 * engagement between their organisations) and those on an inspection with them. Others' profiles show their name
 * only: no email, phone or organisation.
 */
async function circleOf(store: Store, uid: string, caller = true): Promise<{ orgs: Set<string>, projects: Set<string>, all: boolean }> {
  const { isOperator } = require('./operator');
  if (!uid) { return { orgs: new Set(), projects: new Set(), all: false }; }
  // an operator (the caller) sees everyone's
  if (caller && await isOperator(store, uid).catch(() => false)) { return { orgs: new Set(), projects: new Set(), all: true }; }
  const { envDb } = require('../environment/env-db');
  const db = await envDb();
  const own: string[] = (await db.query(`select data->>'orgId' as o from records where kind = 'memberships' and data->>'uid' = $1 and coalesce(data->>'status', 'active') <> 'ended'
                                          union select id from records where kind = 'organisations' and (data->'roles' ? $1 or data->'people' ? $1)
                                          union select data->>'domain' from records where kind = 'users' and id = $1`, [uid])).rows.map((r: any) => r.o).filter(Boolean);
  const linked: string[] = own.length ? (await db.query(`select data->>'vendor' as v, data->>'enterprise' as e from records where kind = 'engagements'
                                                          and coalesce(data->>'status', 'active') = 'active' and (data->>'vendor' = any($1) or data->>'enterprise' = any($1))`, [own])).rows
    .flatMap((r: any) => [r.v, r.e]) : [];
  const projects: string[] = (await db.query(`select id from records where kind = 'projects' and data->'people' ? $1`, [uid])).rows.map((r: any) => r.id);
  return { orgs: new Set([...own, ...linked].filter(Boolean)), projects: new Set(projects), all: false };
}
async function sharesWith(store: Store, circle: { orgs: Set<string>, projects: Set<string>, all: boolean }, uid: string, other: Doc): Promise<boolean> {
  if (circle.all || other.id === uid) { return true; }
  const c = await circleOf(store, other.id, false);
  return [...c.orgs].some(o => circle.orgs.has(o)) || [...c.projects].some(p => circle.projects.has(p));
}
const nameOnly = (u: Doc) => wireJson({ id: u.id, displayName: u.displayName || '' });

export async function person(store: Store, id: string, uid = '') {
  if (!okId(id)) { throw bad('Which person (id)'); }
  const u = await store.records.get('users', id);
  if (!u) { return null; }
  return (await sharesWith(store, await circleOf(store, uid), uid, { ...u, id })) ? profile(u) : nameOnly({ ...u, id });
}

export async function people(store: Store, ids: any, uid = '') {
  if (!Array.isArray(ids) || ids.length > 500 || !ids.every(okId)) { throw bad('Which people (ids, up to 500)'); }
  const found = (await Promise.all(Array.from(new Set<string>(ids)).map(async id => { const u = await store.records.get('users', id); return u ? { ...u, id } : null; }))).filter(Boolean) as Doc[];
  const circle = await circleOf(store, uid);
  return Promise.all(found.map(async u => (await sharesWith(store, circle, uid, u)) ? profile(u) : nameOnly(u)));
}

/** Fields of a profile the person may not change themselves (the rules' users update). */
const OWN_FIXED = ['domain', 'isDomainOwner', 'id', '_id', 'memberIds', 'roles',
  // accepting the terms is the server's record (legal.ts acceptTerms: POST /v1/legal/accept)
  'termsAccepted', 'termsAcceptedCurrentTime', 'termsAcceptance'];

export async function updateMe(store: Store, uid: string, body: any) {
  const changes = fromWire(body || {});
  const keys = Object.keys(changes);
  if (!keys.length) { throw bad('Nothing to change'); }
  if (keys.length > 50 || keys.some(k => !/^[A-Za-z][\w-]{0,80}$/.test(k))) { throw bad('Unknown fields'); }
  const fixed = keys.filter(k => OWN_FIXED.includes(k));
  if (fixed.length) { throw new AccessError(403, `You can't change ${fixed.join(', ')}`); }
  if ('isExternalUser' in changes && changes.isExternalUser !== true) { throw new AccessError(403, 'You can\'t change isExternalUser'); }
  if ('idToken' in changes && changes.idToken !== null) { throw bad('idToken may only be cleared'); }
  // a profile photo: one uploaded as a profile picture (filelinks.ts profile-picture), or a web address (the security
  // review of 2026-11-30, T1: a path here is signed for whoever reads the profile)
  if ('photoURL' in changes && changes.photoURL !== null && (typeof changes.photoURL !== 'string'
      || (!/^https?:\/\//.test(changes.photoURL) && !/^profile\/[A-Za-z0-9._-]+$/.test(changes.photoURL)))) {
    throw bad('A profile photo is one uploaded as a profile picture');
  }
  const before = await store.records.update('users', uid, () => changes);
  if (!before) { throw new AccessError(404, 'No profile'); }
  return { ok: true };
}

/** The caller's profile made when they have none, from their verified sign-in: someone signing in for the first
 *  time. Nothing changes when they have one. */
export async function ensureProfile(store: Store, caller: { uid: string, email?: string, name?: string }) {
  let created = false;
  await store.records.transaction(async tx => {
    if (await tx.get('users', caller.uid)) { return; }
    tx.set('users', caller.uid, { email: caller.email || null, displayName: caller.name || null, photoURL: null, phoneNumber: null,
                                  dashPanel: 'panel', defaultView: 'assets', isExternalUser: null });
    created = true;
  });
  return { created };
}

export async function myIndustries(store: Store, uid: string, body: any) {
  const industry = text(body?.industry, 200).trim(), op = body?.op;
  if (!industry || !['add', 'only', 'remove'].includes(op)) { throw bad('Which industry and what to do (op: add, only, remove)'); }
  const before = await store.records.update('users', uid, cur => {
    const now: string[] = Array.isArray(cur.industries) ? cur.industries : [];
    return { industries: op === 'only' ? [industry] : op === 'add' ? (now.includes(industry) ? now : [...now, industry]) : now.filter(i => i !== industry) };
  });
  if (!before) { throw new AccessError(404, 'No profile'); }
  return { ok: true };
}

export async function notification(store: Store, uid: string, id: string, change: 'read' | 'delete') {
  if (!okId(id)) { throw bad('Which notification'); }
  const n = await store.records.get('3D_notification', id);
  if (!n || n.userId !== uid) { throw new AccessError(404, 'Not found'); }
  await store.records.update('3D_notification', id, () => change === 'read' ? { isRead: true } : { deleted: true, deletedDate: new Date() });
  return { ok: true };
}

/** The caller's home organisation (their profile's domain), where what they make belongs. */
async function homeOf(store: Store, uid: string): Promise<string | null> {
  const u = await store.records.get('users', uid);
  return u?.domain || u?.serviceAccount?.orgId || null;          // a service account's: its organisation's
}

/** Work always belongs to an organisation (decided 2026-12-03): someone in none makes nothing. */
export const NO_ORGANISATION = 'Your work is kept in an organisation: accept an invitation to one, or ask this installation\'s operators to set one up';

/** May make records in the organisation: its editors; someone without an organisation, nothing. */
async function mayCreateIn(orgId: string | null, uid: string) {
  if (!orgId) { throw new AccessError(409, NO_ORGANISATION); }
  if (!(await canEditInOrg(orgId, uid))) { throw new AccessError(403, 'You can\'t add to this organisation'); }
}

const CLIENT_FIELDS = ['address', 'city', 'state', 'zip', 'country', 'phone', 'contactName', 'contactEmail', 'contactPhone'];

export async function saveClient(store: Store, uid: string, id: string | null, b: any) {
  const data: any = {};
  if (!id || b?.companyName !== undefined) {
    data.companyName = text(b?.companyName, 300).trim();
    if (!data.companyName) { throw bad('A client has a name (companyName)'); }
  }
  CLIENT_FIELDS.forEach(k => { if (!id || b?.[k] !== undefined) { data[k] = text(b?.[k]); } });
  // the standards its inspections apply to start with (standards-applied.ts)
  if (b?.defaultStandards !== undefined) {
    try { data.defaultStandards = b.defaultStandards === null ? [] : checkedDefaults(b.defaultStandards); } catch (e: any) { throw bad(e.message); }
  }
  if (!id) {
    const domain = await homeOf(store, uid);
    await mayCreateIn(domain, uid);
    const cid = await store.records.add('assets-company', { ...data, createdBy: uid, domain, createdDate: new Date(), users: [uid] });
    // the client is an enterprise of its own, managed by the vendor, its staff engaged
    await newManagedEnterprise(store, domain!, { id: cid, ...data }, uid);
    return { id: cid };
  }
  await editableInOrg(store, 'assets-company', id, uid);
  await store.records.update('assets-company', id, () => ({ ...data, lastUpdatedBy: uid }));
  return { id };
}

/** A client or site the caller may change: listed in it (for a client, or a site of no organisation), or an editor
 *  of its organisation (the rules' update). */
async function editableInOrg(store: Store, kind: 'assets-company' | 'sites', id: string, uid: string): Promise<Doc> {
  if (!okId(id)) { throw bad('Which one (id)'); }
  const r = await store.records.get(kind, id);
  if (!r) { throw new AccessError(404, 'Not found'); }
  const listed = (r.users || []).includes(uid);
  const may = kind === 'assets-company' ? listed || (await canEditInOrg(r.domain, uid))
    : (await canEditInOrg(r.domain, uid)) || (!r.domain && listed);
  if (!may) { throw new AccessError(403, 'You can\'t change this'); }
  return r;
}

/**
 * Deleting a client or a site: only an empty one (the user's decision, 2026-11-30), refused with what is still in it.
 * A site: no assets, no profiles of its own. A client: no sites, no assets, no profiles of its own, and, on roles and
 * grants, no people in the organisation made for it (its engagement and roles go with it).
 */
async function inUse(store: Store, checks: [string, () => Promise<number>][]): Promise<string | null> {
  const left: string[] = [];
  for (const [what, n] of checks) { const c = await n(); if (c) { left.push(`${c} ${what}${c === 1 ? '' : 's'}`); } }
  return left.length ? left.join(', ') : null;
}
const live = (xs: Doc[]) => xs.filter(x => !x.deleted && !x.deletedBy).length;

export async function deleteSite(store: Store, uid: string, id: string) {
  const site = await editableInOrg(store, 'sites', id, uid);
  const busy = await inUse(store, [
    ['asset', async () => live(await store.records.list('assets', { siteId: id }))],
    ['profile of its own', async () => (await store.records.list('asset_profiles', { domain: site.domain || '' })).filter((p: any) => p.scope?.kind === 'site' && p.scope?.id === id && p.status !== 'superseded').length],
  ]);
  if (busy) { throw new AccessError(409, `It still has ${busy}: move or remove them first`); }
  await store.records.remove('sites', id);
  return { ok: true };
}

export async function deleteClient(store: Store, uid: string, id: string) {
  const client = await editableInOrg(store, 'assets-company', id, uid);
  const ent = client.enterpriseId || null;
  const busy = await inUse(store, [
    ['site', async () => live(await store.records.list('sites', { clientId: id }))],
    ['asset', async () => live(await store.records.list('assets', { companyId: id }))],
    ['profile of its own', async () => (await store.records.list('asset_profiles', { domain: client.domain || '' })).filter((p: any) => p.scope?.kind === 'client' && p.scope?.id === id && p.status !== 'superseded').length],
    ['person in its organisation', async () => ent ? (await store.records.list('memberships', { orgId: ent })).filter((m: any) => m.status === 'active').length : 0],
  ]);
  if (busy) { throw new AccessError(409, `It still has ${busy}: move or remove them first`); }
  if (ent) {
    const org = await store.records.get('organisations', ent);
    // the organisation made for it (newManagedEnterprise), managed by this one: its roles, engagement and invitations go too
    if (org && org.managedBy === client.domain) {
      for (const k of ['functional_roles', 'invitations', 'role_grants']) {
        for (const r of await store.records.list(k as any, { orgId: ent })) { await store.records.remove(k as any, r.id); }
      }
      for (const e of await store.records.list('engagements', { enterprise: ent })) { await store.records.remove('engagements', e.id); }
      await store.records.remove('organisations', ent);
    }
  }
  await store.records.remove('assets-company', id);
  return { ok: true };
}

const num = (v: any) => v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);

export async function saveSite(store: Store, uid: string, id: string | null, b: any) {
  const data: any = {};
  const has = (k: string) => !id || b?.[k] !== undefined;
  if (has('name')) { data.name = text(b?.name, 300).trim(); if (!data.name) { throw bad('A site has a name'); } }
  if (has('clientId')) { data.clientId = b?.clientId ? text(b.clientId, 300) : null; }
  if (has('location')) { data.location = text(b?.location); }
  if (has('siteType')) { data.siteType = b?.siteType ? text(b.siteType, 100) : null; }
  if (has('latitude')) { data.latitude = num(b?.latitude); }
  if (has('longitude')) { data.longitude = num(b?.longitude); }
  if (has('description')) { data.description = text(b?.description, 5000); }
  if (data.clientId && !okId(data.clientId)) { throw bad('Which client (clientId)'); }
  if (!id) {
    const domain = await homeOf(store, uid);
    await mayCreateIn(domain, uid);
    const ownerOrg = await ownerFor(store, domain, data.clientId);
    return { id: await store.records.add('sites', { ...data, domain, ...(ownerOrg ? { ownerOrg } : {}), users: [uid], createdBy: uid, createdDate: new Date() }) };
  }
  const site = await editableInOrg(store, 'sites', id, uid);
  if ('clientId' in data) { data.ownerOrg = (await ownerFor(store, site.domain || null, data.clientId)) || site.domain || null; }
  await store.records.update('sites', id, () => ({ ...data, lastUpdatedBy: uid }));
  return { id };
}

const ORG_FIELDS = ['name', 'deploymentMode', 'industryPreset', 'industryPresets', 'standardsReviewers', 'clientView', 'dailyReports', 'support'];

export async function updateOrg(store: Store, uid: string, orgId: string, b: any) {
  if (!okId(orgId)) { throw bad('Which organisation'); }
  const org = await store.records.get('organisations', orgId);
  if (!org) { throw new AccessError(404, 'Not found'); }
  if (!(await isManagerOf({ domain: orgId }, uid))) { throw new AccessError(403, 'Only the organisation\'s owners and admins can change it'); }
  const keys = Object.keys(b || {});
  const unknown = keys.filter(k => !ORG_FIELDS.includes(k));
  if (!keys.length || unknown.length) { throw bad(`Fields: ${ORG_FIELDS.join(', ')}`); }
  const set: any = {};
  if ('name' in b) { set.name = text(b.name, 300).trim(); if (!set.name) { throw bad('An organisation has a name'); } }
  if ('deploymentMode' in b) { set.deploymentMode = b.deploymentMode == null ? null : text(b.deploymentMode, 50); }
  if ('industryPreset' in b) { set.industryPreset = b.industryPreset == null ? null : text(b.industryPreset, 100); }
  const list = (v: any, what: string) => {
    if (!Array.isArray(v) || v.length > 100 || !v.every(okId)) { throw bad(`${what} is a list`); }
    return Array.from(new Set(v));
  };
  if ('industryPresets' in b) { set.industryPresets = list(b.industryPresets, 'industryPresets'); }
  if ('standardsReviewers' in b) { set.standardsReviewers = list(b.standardsReviewers, 'standardsReviewers'); }
  // what its clients see of findings (client-view.ts): checked only (the default), checked for the serious ones, reviewed
  if ('clientView' in b) {
    if (!(CLIENT_VIEWS as readonly string[]).includes(b.clientView)) { throw bad(`clientView: one of ${CLIENT_VIEWS.join(', ')}`); }
    set.clientView = b.clientView;
  }
  // its own support contact, for its people (the help menu; my-account.ts support): null goes back to the installation's
  if ('support' in b) {
    set.support = b.support === null ? null : require('./my-account').supportFrom(b.support);
  }
  await store.records.update('organisations', orgId, () => ({ ...set, updatedAt: new Date(), updatedBy: uid }));
  return { ok: true };
}

/** The caller's activity notifications (notifications: comments, mentions, assignments) read: one, or all. */
export async function activityRead(store: Store, uid: string, id: string | null) {
  const K = (k: string) => k as any;
  if (id !== null) {
    const n = typeof id === 'string' && id && !id.includes('/') ? await store.records.get(K('notifications'), id) : null;
    if (!n || n.userId !== uid) { throw new AccessError(404, 'Not found'); }
    await store.records.update(K('notifications'), id, () => ({ read: true }));
    return { changed: 1 };
  }
  const unread = (await store.records.list(K('notifications'), { userId: uid })).filter(n => !n.read).map(n => n.id);
  await store.records.updateMany(K('notifications'), unread, { read: true });
  return { changed: unread.length };
}

export function accountRoutes(store: Store) {
  const people_ = Router(), me = Router(), notifications = Router(), clients = Router(), sites = Router(), orgs = Router(), activity = Router();
  activity.post('/read-all', handler(async (_req, res) => { res.json(await activityRead(store, res.locals.uid, null)); }));
  activity.post('/:id/read', handler(async (req, res) => { res.json(await activityRead(store, res.locals.uid, req.params.id)); }));
  const uid = (res: any): string => res.locals.uid;
  people_.get('/:id', handler(async (req, res) => {
    const p = await person(store, req.params.id, res.locals.uid);
    if (!p) { throw new AccessError(404, 'Not found'); }
    res.json(p);
  }));
  people_.post('/', handler(async (req, res) => { res.json({ people: await people(store, req.body?.ids, res.locals.uid) }); }));
  me.post('/profile', handler(async (_req, res) => { res.json(await ensureProfile(store, res.locals.caller || { uid: res.locals.uid })); }));
  me.patch('/', handler(async (req, res) => { res.json(await updateMe(store, uid(res), req.body)); }));
  me.post('/industries', handler(async (req, res) => { res.json(await myIndustries(store, uid(res), req.body)); }));
  notifications.post('/:id/read', handler(async (req, res) => { res.json(await notification(store, uid(res), req.params.id, 'read')); }));
  notifications.delete('/:id', handler(async (req, res) => { res.json(await notification(store, uid(res), req.params.id, 'delete')); }));
  clients.post('/', handler(async (req, res) => { res.status(201).json(await saveClient(store, uid(res), null, req.body)); }));
  clients.patch('/:id', handler(async (req, res) => { res.json(await saveClient(store, uid(res), req.params.id, req.body)); }));
  sites.post('/', handler(async (req, res) => { res.status(201).json(await saveSite(store, uid(res), null, req.body)); }));
  sites.patch('/:id', handler(async (req, res) => { res.json(await saveSite(store, uid(res), req.params.id, req.body)); }));
  sites.delete('/:id', handler(async (req, res) => { res.json(await deleteSite(store, uid(res), req.params.id)); }));
  clients.delete('/:id', handler(async (req, res) => { res.json(await deleteClient(store, uid(res), req.params.id)); }));
  orgs.patch('/:orgId', handler(async (req, res) => { res.json(await updateOrg(store, uid(res), req.params.orgId, req.body)); }));
  return { people: people_, me, notifications, clients, sites, orgs, activity };
}
