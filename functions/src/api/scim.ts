/**
 * Provisioning from the company's identity system (platform plan, identity D2; blueprint 14.7, 14.10): SCIM 2.0
 * (RFC 7643/7644) per organisation, so joiners get access, movers get their roles and leavers lose access the same day,
 * from Microsoft Entra ID, Okta or any SCIM client. Each organisation has its own endpoint and token (made by its
 * administrators; only its hash is kept).
 *
 *   Users    the organisation's people. Someone with a deepdive account (by email) becomes a member at once (an employee,
 *            no role until a group gives one); someone new joins at their first company sign-in where the organisation
 *            has one, else gets Keycloak's email to set up their account. active=false, or DELETE, is an unplanned exit
 *            (handover.ts afterExit: their membership ends, their accountabilities are vacant, their sessions end);
 *            never a deletion of the person. Ids are the provisioning records' own.
 *   Groups   the organisation's roles (not its Accountable Owner role: that is one person per scope, named in deepdive):
 *            a member of a group holds that role across the organisation. Roles are made in deepdive, not here.
 *   With provisioning on, only people it provisions join through company sign-in.
 *
 *   GET    /v1/orgs/:orgId/scim                  (administer: sso) its endpoint, whether on, when last used
 *   POST   /v1/orgs/:orgId/scim/token            a new token (shown once; the one before stops working)
 *   DELETE /v1/orgs/:orgId/scim                  off
 *
 *   /scim/v2/:orgId/  ServiceProviderConfig, ResourceTypes, Schemas, Users, Groups   (Authorization: Bearer <token>)
 */
import { createHash, timingSafeEqual } from 'crypto';
import { Router } from 'express';
import { AccessError, can, forget, membershipIn } from '../access';
import { time } from '../identity/permissions';
import * as kc from '../identity/keycloak-admin';
import { Doc, Store } from './store';
import { handler } from './http';

export const USER = 'urn:ietf:params:scim:schemas:core:2.0:User', GROUP = 'urn:ietf:params:scim:schemas:core:2.0:Group';
export const LIST = 'urn:ietf:params:scim:api:messages:2.0:ListResponse', ERROR = 'urn:ietf:params:scim:api:messages:2.0:Error';
export const PATCH = 'urn:ietf:params:scim:api:messages:2.0:PatchOp';
export const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/') && !v.includes('..');
export const hash = (t: string) => createHash('sha256').update(t).digest('hex');
export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const iso = (v: any) => { const t = time(v); return t ? new Date(t).toISOString() : undefined; };

export class ScimError extends Error { constructor(public status: number, public detail: string, public scimType?: string) { super(detail); } }

// ---------- its settings, for the organisation's administrators

export async function mayConfigure(store: Store, uid: string, orgId: string): Promise<Doc> {
  const org = okId(orgId) ? await store.records.get('organisations', orgId) : null;
  if (!org) { throw new AccessError(404, 'Organisation not found'); }
  if (!(await can(uid, 'administer', { orgId }, 'sso'))) { throw new AccessError(403, 'The organisation\'s administrators set up provisioning'); }
  return org;
}

export const baseOf = (req: any, orgId: string) => `${(process.env.API_PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '')}/scim/v2/${encodeURIComponent(orgId)}`;
export const settingsView = (org: Doc, req: any) => ({
  on: !!org.scim?.tokenHash, baseUrl: baseOf(req, org.id), tokenHint: org.scim?.tokenHint || null, since: org.scim?.createdAt || null,
  lastUsedAt: org.scim?.lastUsedAt || null,
});

export async function getSettings(store: Store, uid: string, orgId: string, req: any) { return settingsView(await mayConfigure(store, uid, orgId), req); }

export async function turnOff(store: Store, uid: string, orgId: string, req: any) {
  await mayConfigure(store, uid, orgId);
  await store.records.update('organisations', orgId, () => ({ scim: { tokenHash: null, tokenHint: null, offAt: new Date(), offBy: uid } }));
  return settingsView((await store.records.get('organisations', orgId))!, req);
}

/** Whether only provisioned people join through company sign-in (provisioning is on), and the provisioned one if so. */
export async function provisioned(store: Store, orgId: string, email: string): Promise<{ on: boolean; record: Doc | null }> {
  const org = await store.records.get('organisations', orgId);
  if (!org?.scim?.tokenHash) { return { on: false, record: null }; }
  const rec = (await store.records.list('scim_users', { orgId })).find(u => !u.deleted && u.active !== false && String(u.email || '').toLowerCase() === email.toLowerCase());
  return { on: true, record: rec || null };
}

// ---------- the SCIM side

export async function orgOfToken(store: Store, orgId: string, req: any): Promise<Doc> {
  const org = okId(orgId) ? await store.records.get('organisations', orgId) : null;
  const given = String(req.header('Authorization') || '').replace(/^Bearer\s+/i, '');
  const want = org?.scim?.tokenHash;
  if (!org || !want || !given || !timingSafeEqual(Buffer.from(hash(given)), Buffer.from(want))) { throw new ScimError(401, 'Not a valid token for this organisation'); }
  // when it was last used (at most once a minute)
  if (!org.scim.lastUsedAt || Date.now() - (time(org.scim.lastUsedAt) || 0) > 60000) {
    await store.records.update('organisations', orgId, cur => ({ scim: { ...(cur.scim || {}), lastUsedAt: new Date() } }));
  }
  return org;
}

export const name = (u: Doc) => ({ givenName: u.givenName || '', familyName: u.familyName || '', formatted: [u.givenName, u.familyName].filter(Boolean).join(' ') || u.displayName || '' });

export async function userView(store: Store, base: string, u: Doc, groups?: Doc[]) {
  const roles = groups || await groupList(store, u.orgId);
  return {
    schemas: [USER], id: u.id, externalId: u.externalId || undefined, userName: u.userName, name: name(u), displayName: u.displayName || name(u).formatted || u.userName,
    emails: u.email ? [{ value: u.email, type: 'work', primary: true }] : [], active: u.active !== false,
    groups: roles.filter(r => (u.groups || []).includes(r.id)).map(r => ({ value: r.id, display: r.name, $ref: `${base}/Groups/${r.id}` })),
    meta: { resourceType: 'User', created: iso(u.createdAt), lastModified: iso(u.updatedAt || u.createdAt), location: `${base}/Users/${u.id}` },
  };
}

/** The roles provisioning may give: the organisation's current roles, not its accountable ones. */
/** The roles an identity system may give, as groups: not the accountable one (one person per scope, named in deepdive),
 *  and none that administers the organisation or manages its access. Those are given in deepdive, by people who hold
 *  them, under the no-escalation rules: a token made by an administrator of company sign-in alone must not make anyone
 *  (themselves too) an Organisation Admin. */
export async function groupList(store: Store, orgId: string): Promise<Doc[]> {
  return (await store.records.list('functional_roles', { orgId }))
    .filter(r => !r.retired && !r.accountable && !(r.permissions || []).some((p: string) => p === 'administer' || p === 'manage-access'))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

export async function groupView(store: Store, base: string, orgId: string, r: Doc, users?: Doc[]) {
  const all = users || (await store.records.list('scim_users', { orgId })).filter(u => !u.deleted);
  return { schemas: [GROUP], id: r.id, displayName: r.name,
           members: all.filter(u => (u.groups || []).includes(r.id)).map(u => ({ value: u.id, display: u.displayName || u.userName, $ref: `${base}/Users/${u.id}` })),
           meta: { resourceType: 'Group', location: `${base}/Groups/${r.id}` } };
}

/** A SCIM filter as far as identity systems use it: attr eq "value" (and that joined with "and"). */
export function filterOf(f: any): ((x: any) => boolean) {
  if (!f) { return () => true; }
  const parts = String(f).split(/\s+and\s+/i).map(p => {
    const m = /^\s*([\w.]+)\s+eq\s+"((?:[^"\\]|\\.)*)"\s*$/i.exec(p);
    if (!m) { throw new ScimError(400, 'Only filters like userName eq "someone@example.com"', 'invalidFilter'); }
    const path = m[1].toLowerCase(), want = m[2].replace(/\\(.)/g, '$1').toLowerCase();
    return (x: any) => {
      const vals: any[] = path === 'emails.value' || path === 'emails' ? (x.emails || []).map((e: any) => e.value)
        : path === 'members.value' ? (x.members || []).map((e: any) => e.value)
        : [path.split('.').reduce((o: any, k: string) => o?.[Object.keys(o || {}).find(kk => kk.toLowerCase() === k) || k], x)];
      return vals.some(v => String(v ?? '').toLowerCase() === want);
    };
  });
  return x => parts.every(p => p(x));
}

export function page(req: any, items: any[]) {
  const start = Math.max(1, Number(req.query.startIndex) || 1), count = Math.min(200, Math.max(0, req.query.count === undefined ? 100 : Number(req.query.count) || 0));
  return { schemas: [LIST], totalResults: items.length, startIndex: start, itemsPerPage: Math.min(count, Math.max(0, items.length - start + 1)),
           Resources: items.slice(start - 1, start - 1 + count) };
}

/** A person's details from a SCIM User. */
export function fromScim(b: any) {
  const email = String((b.emails || []).find((e: any) => e.primary)?.value || (b.emails || [])[0]?.value || (EMAIL.test(b.userName || '') ? b.userName : '') || '').trim().toLowerCase();
  return { userName: String(b.userName || email || '').trim(), email, externalId: b.externalId ? String(b.externalId).slice(0, 200) : null,
           givenName: String(b.name?.givenName || '').slice(0, 100), familyName: String(b.name?.familyName || '').slice(0, 100),
           displayName: String(b.displayName || '').slice(0, 200), active: b.active === undefined ? true : b.active === true || b.active === 'true' || b.active === 'True' };
}

/** Make the provisioned person's access match their record: a member with their groups' roles, or gone. */
export async function apply(store: Store, org: Doc, u: Doc): Promise<void> {
  const orgId = org.id;
  if (u.deleted || u.active === false) {
    if (u.uid && await membershipIn(orgId, u.uid)) { await exit(store, orgId, u.uid); }
    return;
  }
  // who it is: someone with an account (by email); else they join at their first company sign-in, or are invited
  let uid: string | null = u.uid || null;
  if (!uid) {
    // the sign-in account with this email first (what the person signs in as); a profile record only without Keycloak:
    // one left behind by an account removed outside deepdive must not be joined in their place
    uid = kc.keycloakConfigured() ? (await kc.findByEmail(u.email))?.id || null
      : ((await store.records.list('users', { email: u.email }))[0] || null)?.id || null;
    // an account that exists already joins only when its email is in one of the organisation's verified domains: its
    // identity system speaks for its own people, never for anyone else's account (security review T8); others are
    // invited the usual way, and accept
    const domain = u.email.split('@')[1] || '';
    if (uid && !(org.sso?.domains || []).some((d: any) => d.verified && d.name === domain)) {
      await store.records.update('scim_users', u.id, () => ({ waiting: 'An account with this email exists outside the organisation\'s verified domains: invite them, and they accept' }));
      return;
    }
    if (!uid && !(org.sso?.kcOrgId && org.sso?.provider?.enabled) && kc.keycloakConfigured()) {
      uid = await kc.createInvitedUser(u.email, { invitedTo: org.name || orgId, invitedBy: 'your company\'s identity system' });
      const app = (process.env.APP_URL || '').replace(/\/$/, '');
      if (app) { await kc.sendSetupEmail(uid, `${app}/dashboard`, 7 * 86400).catch(e => console.warn('scim set-up email', e?.message)); }
    }
    if (uid) {
      await store.records.update('scim_users', u.id, () => ({ uid }));
      if (!(await store.records.get('users', uid))) {
        await store.records.create('users', uid, { email: u.email, displayName: u.displayName || name(u).formatted || u.email, createdAt: new Date(), source: 'scim' }).catch(() => null);
      }
    }
  }
  if (!uid) { return; }                         // waiting for their first company sign-in (sso.ts join)
  await join(store, org, { ...u, uid });
}

/** The provisioned person a member (an employee), holding their groups' roles across the organisation (and no other
 *  roles provisioning gave). Also when they first sign in through company sign-in (sso.ts). */
export async function join(store: Store, org: Doc, u: Doc): Promise<void> {
  const orgId = org.id, uid = u.uid;
  const id = `${orgId}--${uid}`;
  let m = await membershipIn(orgId, uid);
  if (!m) {
    const before = await store.records.get('memberships', id);
    if (before) {
      // back after leaving: what they held before stays ended
      for (const g of (await store.records.list('role_grants', { uid })).filter(x => x.orgId === orgId && !x.end)) {
        await store.records.update('role_grants', g.id, () => ({ end: new Date(), endedBy: 'scim' }));
      }
    }
    const rec = { uid, orgId, type: 'employee', status: 'active', start: new Date(), end: null, source: 'scim', externalId: u.externalId || null, createdAt: new Date() };
    if (before) { await store.records.update('memberships', id, () => rec); } else { await store.records.create('memberships', id, rec); }
    forget(`memberships:${uid}`, `membership:${id}`);
    m = { id, ...rec };
    const me = await store.records.get('users', uid);
    if (!me?.domain) { await store.records.update('users', uid, () => ({ domain: orgId })); }
  }
  const allowed = new Set((await groupList(store, orgId)).map(r => r.id));
  const want = new Set((u.groups || []).filter((g: string) => allowed.has(g)));
  const held = (await store.records.list('role_grants', { uid })).filter(g => g.orgId === orgId && g.via === 'scim' && g.scope?.kind === 'org' && !g.end);
  for (const g of held.filter(g => !want.has(g.roleId))) { await store.records.update('role_grants', g.id, () => ({ end: new Date(), endedBy: 'scim' })); }
  for (const r of Array.from(want).filter(r => !held.some(g => g.roleId === r))) {
    await store.records.add('role_grants', { uid, orgId, membershipId: m.id, roleId: r, scope: { kind: 'org', id: orgId }, start: new Date(), end: null,
                                             grantedBy: 'scim', via: 'scim', createdAt: new Date() });
  }
  forget(`grants:${uid}`);
  const { projectOrg } = require('../identity/teams');
  await projectOrg(store, orgId);
  await require('./accountability').sync(store, orgId);
}

/** Their identity system ended them: an unplanned exit. */
export async function exit(store: Store, orgId: string, uid: string): Promise<void> {
  const { endMembership } = require('../identity/teams');
  try { await endMembership(store, 'scim', orgId, uid); } catch (e: any) { throw new ScimError(409, e?.message || 'Their membership could not end'); }
  await require('./accountability').sync(store, orgId, 'scim');
  await store.records.update('users', uid, cur => cur.domain === orgId ? { domain: null, isDomainOwner: false } : null);
  await require('./handover').afterExit(store, orgId, uid, 'scim');
}

export async function userFor(store: Store, orgId: string, id: string): Promise<Doc> {
  const u = okId(id) ? await store.records.get('scim_users', id) : null;
  if (!u || u.orgId !== orgId || u.deleted) { throw new ScimError(404, 'No such user'); }
  return u;
}

/** A PATCH's operations on a User (as Entra ID and Okta send them). */
export function patchUser(u: Doc, ops: any[]): Doc {
  const next: any = { ...u };
  for (const op of ops || []) {
    const kind = String(op.op || '').toLowerCase();
    const path = String(op.path || '').trim();
    const set = (p: string, v: any) => {
      const k = p.toLowerCase();
      if (k === 'active') { next.active = v === true || v === 'true' || v === 'True'; }
      else if (k === 'username') { next.userName = String(v || ''); }
      else if (k === 'externalid') { next.externalId = v ? String(v) : null; }
      else if (k === 'displayname') { next.displayName = String(v || ''); }
      else if (k === 'name.givenname') { next.givenName = String(v || ''); }
      else if (k === 'name.familyname') { next.familyName = String(v || ''); }
      else if (k === 'name') { next.givenName = String(v?.givenName || next.givenName || ''); next.familyName = String(v?.familyName || next.familyName || ''); }
      else if (k.startsWith('emails')) { const e = Array.isArray(v) ? (v.find((x: any) => x.primary) || v[0])?.value : (typeof v === 'object' ? v?.value : v); if (e) { next.email = String(e).toLowerCase(); } }
    };
    if (kind !== 'add' && kind !== 'replace' && kind !== 'remove') { throw new ScimError(400, `Unknown operation ${op.op}`, 'invalidSyntax'); }
    if (kind === 'remove') { if (path.toLowerCase() === 'externalid') { next.externalId = null; } continue; }
    if (path) { set(path, op.value); } else if (op.value && typeof op.value === 'object') { Object.keys(op.value).forEach(k => set(k, op.value[k])); }
  }
  return next;
}

export function scimSettingsRoutes(store: Store) {
  const orgs = Router();
  const uid = (res: any): string => res.locals.uid;
  orgs.get('/:orgId/scim', handler(async (req, res) => { res.json(await getSettings(store, uid(res), req.params.orgId, req)); }));
  // a new token (turning SCIM on: Enterprise) and the provisioning API itself are the commercial module's (commercial/scim.ts)
  orgs.delete('/:orgId/scim', handler(async (req, res) => { res.json(await turnOff(store, uid(res), req.params.orgId, req)); }));
  return orgs;
}
