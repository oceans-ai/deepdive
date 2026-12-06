/**
 * Service accounts (step C4d): an organisation's scripts and systems calling the platform API without a person signing
 * in (pushing a model built elsewhere, its cameras and ground control; reading findings). Each is a Keycloak client of
 * its own (client credentials: an id and a secret, shown once), a member of the organisation of type 'service', and
 * holds a role at a scope like a person does, granted under the same no-escalation rules (identity.ts addGrant), so
 * the same checks apply and what it does is recorded under its name.
 *
 *   GET    /v1/orgs/:orgId/service-accounts            the organisation's (those who manage its access)
 *   POST   /v1/orgs/:orgId/service-accounts  { name, roleId, scope? }   { account, clientId, secret, tokenUrl, apiUrl }
 *          scope: { kind: org | site | asset | inspection, id } (the organisation when not given)
 *   POST   /v1/service-accounts/:id/secret             a new secret (the old one stops working)   { secret }
 *   PUT    /v1/service-accounts/:id/scopes   { scopes: ['read:findings', …] | null }   what its token may do (scopes.ts;
 *          docs/API-SCOPES.md): null, everything its role allows; also { scopes } when it is made
 *   DELETE /v1/service-accounts/:id                    revoked: its client removed, its grants and membership ended
 *
 * A script signs in with client credentials at the platform's Keycloak and calls the API with the token:
 *   POST {tokenUrl}  grant_type=client_credentials&client_id=…&client_secret=…   →  { access_token, expires_in }
 *   Authorization: Bearer <access_token>
 * Its requests skip the sign-in policies made for people (the second step, idle and session limits: the secret is the
 * credential) but are refused at once once the account is revoked (serviceCaller).
 */
import { randomBytes } from 'crypto';
import { Router } from 'express';
import { AccessError, can, forget } from '../access';
import * as kc from '../identity/keycloak-admin';
import { Store } from './store';
import { handler } from './http';
import { addGrant, mayGrant } from './identity';
import { SCOPE_AREAS, scopesOf } from '../scopes';

const bad = (m: string) => new AccessError(400, m);
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/') && !v.includes('..');

async function mayManage(store: Store, uid: string, orgId: string) {
  const org = okId(orgId) ? await store.records.get('organisations', orgId) : null;
  if (!org) { throw new AccessError(404, 'Organisation not found'); }
  if (!(await can(uid, 'manage-access', { orgId }))) { throw new AccessError(403, 'Only people who manage the organisation\'s access manage its service accounts'); }
  return org;
}

const plain = (a: any, roles: Map<string, string>) => ({
  id: a.id, name: a.name, clientId: a.clientId, uid: a.uid, roleId: a.roleId, roleName: roles.get(a.roleId) || null, scope: a.scope,
  createdBy: a.createdBy, createdAt: a.createdAt, revokedAt: a.revokedAt || null, revokedBy: a.revokedBy || null,
  lastUsedAt: a.lastUsedAt || null, secretSetAt: a.secretSetAt || a.createdAt, scopes: Array.isArray(a.scopes) ? a.scopes : null,
  allowedIps: Array.isArray(a.allowedIps) && a.allowedIps.length ? a.allowedIps : null,
});

/** Scopes as given, or a 400. */
function scopesGiven(v: any): string[] | null {
  try { return scopesOf(v); } catch (e: any) { throw bad(e.message); }
}

export async function listServiceAccounts(store: Store, uid: string, orgId: string) {
  await mayManage(store, uid, orgId);
  const [accounts, roles] = await Promise.all([store.records.list('service_accounts', { orgId }), store.records.list('functional_roles', { orgId })]);
  const names = new Map(roles.map(r => [r.id, r.name] as [string, string]));
  return { accounts: accounts.map(a => plain(a, names)).sort((x, y) => String(x.name).localeCompare(String(y.name))), areas: SCOPE_AREAS };
}

function tokenUrl(): string {
  return `${(process.env.OIDC_ISSUER || '').replace(/\/$/, '')}/protocol/openid-connect/token`;
}

export async function createServiceAccount(store: Store, uid: string, orgId: string, b: any, apiUrl: string) {
  const org = await mayManage(store, uid, orgId);
  if (!kc.keycloakConfigured()) { throw new AccessError(422, 'Sign-in (Keycloak) is not set up on this installation'); }
  const name = String(b?.name || '').trim();
  if (!name || name.length > 80) { throw bad('A name (up to 80 characters), e.g. "Pix4D upload script"'); }
  if ((await store.records.list('service_accounts', { orgId })).some(a => !a.revokedAt && String(a.name).toLowerCase() === name.toLowerCase())) {
    throw new AccessError(409, 'The organisation has a service account of that name');
  }
  const role = okId(b?.roleId) ? await store.records.get('functional_roles', b.roleId) : null;
  if (!role || role.orgId !== orgId) { throw new AccessError(404, 'No such role in the organisation'); }
  if (role.accountable) { throw bad('A service account can\'t be an Accountable Owner'); }
  const scope = b?.scope?.kind ? { kind: b.scope.kind, id: b.scope.id } : { kind: 'org', id: orgId };
  const scopes = scopesGiven(b?.scopes);
  const id = randomBytes(10).toString('hex');
  const clientId = `svc-${String(org.alias || orgId).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'org'}-${randomBytes(4).toString('hex')}`;
  const c = await kc.createServiceClient(clientId, `${name} (${org.name || orgId})`, `deepdive service account of ${org.name || orgId}, made by ${uid}`);
  let membershipId: string | null = null;
  try {
    membershipId = await store.records.add('memberships', { uid: c.uid, orgId, type: 'service', status: 'active', start: new Date(), end: null,
                                                            createdAt: new Date(), serviceAccountId: id });
    forget(`memberships:${c.uid}`);
    // a profile, so what it does shows under its name
    await store.records.create('users', c.uid, { displayName: `${name} (service account)`, email: null, serviceAccount: { orgId, accountId: id },
                                                 isExternalUser: null, photoURL: null }).catch(() => store.records.update('users', c.uid, () => ({ displayName: `${name} (service account)` })));
    const grant = await addGrant(store, uid, orgId, { uid: c.uid, roleId: role.id, scope });
    await store.records.create('service_accounts', id, { orgId, name, clientId, kcClientId: c.internalId, uid: c.uid, roleId: role.id, scope, scopes,
                                                         grantId: grant.id, membershipId, createdBy: uid, createdAt: new Date(), secretSetAt: new Date(), revokedAt: null });
  } catch (e) {
    // nothing half made: the client goes, the membership ends
    await kc.removeServiceClient(c.internalId, clientId).catch(() => null);
    if (membershipId) { await store.records.update('memberships', membershipId, () => ({ status: 'ended', end: new Date() })).catch(() => null); }
    throw e;
  }
  const roles = new Map([[role.id, role.name] as [string, string]]);
  return { account: plain(await store.records.get('service_accounts', id), roles), clientId, secret: c.secret, tokenUrl: tokenUrl(), apiUrl };
}

/** A service account someone manages. To use it (a new secret, what its token may do) they must also be able to grant
 *  what it holds, as when it was made: managing access doesn't hand anyone an account stronger than themselves. */
async function accountFor(store: Store, uid: string, id: string, use = false) {
  const a = okId(id) ? await store.records.get('service_accounts', id) : null;
  if (!a) { throw new AccessError(404, 'Not found'); }
  await mayManage(store, uid, a.orgId);
  if (use) {
    const role = a.roleId ? await store.records.get('functional_roles', a.roleId) : null;
    if (!role) { throw new AccessError(403, 'Its role has gone: revoke it and make a new one'); }
    // (to the account itself, never the caller: an Organisation Admin passes)
    await mayGrant(store, uid, a.uid || '', role as any, a.orgId, a.scope || { kind: 'org', id: a.orgId });
  }
  return a;
}

export async function newSecret(store: Store, uid: string, id: string) {
  const a = await accountFor(store, uid, id, true);
  if (a.revokedAt) { throw new AccessError(409, 'This service account was revoked'); }
  const secret = await kc.newServiceSecret(a.kcClientId, a.clientId);
  await store.records.update('service_accounts', id, () => ({ secretSetAt: new Date(), secretSetBy: uid }));
  return { secret };
}

/** What its token may do, changed (at once: the account is read again on its next call). */
export async function setScopes(store: Store, uid: string, id: string, b: any) {
  const a = await accountFor(store, uid, id, true);
  if (a.revokedAt) { throw new AccessError(409, 'This service account was revoked'); }
  const scopes = scopesGiven(b?.scopes);
  await store.records.update('service_accounts', id, () => ({ scopes, scopesSetAt: new Date(), scopesSetBy: uid }));
  seenAt.delete(a.uid);
  return { id, scopes };
}

export async function revoke(store: Store, uid: string, id: string) {
  const a = await accountFor(store, uid, id);
  if (a.revokedAt) { return { ok: true }; }
  // refused from now on (serviceCaller reads this), then everything it held ended
  await store.records.update('service_accounts', id, () => ({ revokedAt: new Date(), revokedBy: uid }));
  revoked.set(a.uid, true);
  await kc.removeServiceClient(a.kcClientId, a.clientId);
  for (const g of await store.records.list('role_grants', { uid: a.uid })) {
    if (!g.end) { await store.records.update('role_grants', g.id, () => ({ end: new Date(), endedBy: uid })); }
  }
  if (a.membershipId) { await store.records.update('memberships', a.membershipId, () => ({ status: 'ended', end: new Date() })).catch(() => null); }
  forget(`grants:${a.uid}`, `memberships:${a.uid}`, ...(a.membershipId ? [`membership:${a.membershipId}`] : []));
  return { ok: true };
}

// a service account's revocation, remembered for this process (its record is read again every minute)
const revoked = new Map<string, boolean>();
const seenAt = new Map<string, number>();
/** The account as last read (kept between lookups, so a token is always known as a service account's). */
const known = new Map<string, any>();
/** Read an account again on its next call (its scopes or networks changed). */
export function forgetAccount(uid: string) { seenAt.delete(uid); }

/** For a caller whose token is a service account's (one of our svc- clients): its account, or why it is refused.
 *  null for people. Its last use is recorded at most every ten minutes. */
export async function serviceCaller(store: Store, caller: any): Promise<{ account: any } | AccessError | null> {
  const azp = String(caller?.azp || '');
  if (!azp.startsWith('svc-')) { return null; }
  const now = Date.now();
  let a: any = null;
  if (!seenAt.has(caller.uid) || now - (seenAt.get(caller.uid) || 0) > 15000 || revoked.get(caller.uid)) {
    a = (await store.records.list('service_accounts', { uid: caller.uid }))[0] || null;
    revoked.set(caller.uid, !a || !!a.revokedAt || a.clientId !== azp);
    seenAt.set(caller.uid, now);
    if (a) { known.set(caller.uid, a); } else { known.delete(caller.uid); }
    if (a && !a.revokedAt && (!a.lastUsedAt || now - new Date(a.lastUsedAt?.toDate?.() || a.lastUsedAt).getTime() > 600000)) {
      await store.records.update('service_accounts', a.id, () => ({ lastUsedAt: new Date() })).catch(() => null);
    }
  }
  if (revoked.get(caller.uid)) { return new AccessError(401, 'This service account was revoked or is not known'); }
  return { account: a || known.get(caller.uid) || null };
}

export function serviceAccountRoutes(store: Store, apiBase: (req: any) => string) {
  const orgs = Router(), accounts = Router();
  orgs.get('/:orgId/service-accounts', handler(async (req, res) => { res.json(await listServiceAccounts(store, res.locals.uid, req.params.orgId)); }));
  orgs.post('/:orgId/service-accounts', handler(async (req, res) => { res.json(await createServiceAccount(store, res.locals.uid, req.params.orgId, req.body || {}, `${apiBase(req)}/v1`)); }));
  accounts.post('/:id/secret', handler(async (req, res) => { res.json(await newSecret(store, res.locals.uid, req.params.id)); }));
  accounts.put('/:id/scopes', handler(async (req, res) => { res.json(await setScopes(store, res.locals.uid, req.params.id, req.body || {})); }));
  accounts.delete('/:id', handler(async (req, res) => { res.json(await revoke(store, res.locals.uid, req.params.id)); }));
  return { orgs, accounts };
}
