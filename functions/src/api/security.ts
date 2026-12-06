/**
 * Sign-in security (platform plan, identity D4; blueprint 14.7; decisions recorded 2026-11-09): each organisation's
 * MFA policy and session limits, enforced by the API on every signed-in request from the sign-in token itself.
 *
 *   MFA       off (the default), for its signers and administrators (anyone it gives approve, approve-critical,
 *             manage-access or administer), or for everyone in it. Satisfied by a sign-in with a second step in
 *             Keycloak (an authenticator app or a passkey: the token's acr is "mfa"), or by company sign-in (the
 *             company's own sign-in and its MFA count: the token names the identity provider, idp "company-…").
 *   Sessions  12 h idle and 7 days at most (the defaults; Keycloak's realm has the same); an organisation may set
 *             stricter ones. Someone in several organisations has the strictest that applies to them.
 *
 * A request refused for these gets 401 with a code the app acts on: `mfa-required` (it sends the person back to
 * Keycloak for the second step: acr_values=mfa) or `session-expired` (it signs them out). Idle time is the time since
 * the session's (sid) last request through the API; at most 7 days since the sign-in (auth_time).
 *
 *   GET    /v1/me/session                              the caller's policy (not itself refused: the app reads it)
 *   GET    /v1/orgs/:orgId/security                    (administer or manage-access) its policy, its people's MFA
 *   PATCH  /v1/orgs/:orgId/security   { mfa?, idleMinutes?, maxHours? }       (administer)
 *   DELETE /v1/orgs/:orgId/members/:uid/mfa            (manage-access) remove someone's second steps (lost phone):
 *                                                      they set one up again at their next sign-in that needs it
 */
import { Router } from 'express';
import { AccessError, can, forget } from '../access';
import { current, time } from '../identity/permissions';
import * as kc from '../identity/keycloak-admin';
import { Doc, Store } from './store';
import { fromWire, handler } from './http';
import { esc } from './email-look';

export const DEFAULT_IDLE_MINUTES = 12 * 60, DEFAULT_MAX_HOURS = 7 * 24;
const MFA_POLICIES = ['off', 'signers-admins', 'everyone'] as const;
type MfaPolicy = typeof MFA_POLICIES[number];
/** Permissions that make someone a signer or an administrator, for the "signers and administrators" policy. */
const SENSITIVE = ['approve', 'approve-critical', 'manage-access', 'administer'];
const SECOND_STEPS = ['otp', 'webauthn', 'webauthn-passwordless'];
const live = (x: any) => current({ start: x.start, end: x.end, status: x.status || 'active' });
const bad = (m: string) => new AccessError(400, m);
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/') && !v.includes('..');

/** An organisation's settings, with the defaults filled in. */
export function settingsOf(org: Doc | null) {
  const s = org?.security || {};
  return {
    mfa: (MFA_POLICIES as readonly string[]).includes(s.mfa) ? s.mfa as MfaPolicy : 'off' as MfaPolicy,
    idleMinutes: Math.min(DEFAULT_IDLE_MINUTES, Number(s.idleMinutes) || DEFAULT_IDLE_MINUTES),
    maxHours: Math.min(DEFAULT_MAX_HOURS, Number(s.maxHours) || DEFAULT_MAX_HOURS),
  };
}

export interface Policy {
  /** organisations whose policy asks this person for MFA */
  mfaFor: { orgId: string; name: string }[];
  idleMinutes: number;
  maxHours: number;
  /** the organisations setting the stricter limits (none: the defaults) */
  limitsFrom: { orgId: string; name: string }[];
}

/** What applies to someone: from the organisations they are a member of or hold a grant in. */
export async function policyOf(store: Store, uid: string): Promise<Policy> {
  const [ms, grants] = await Promise.all([store.records.list('memberships', { uid }), store.records.list('role_grants', { uid })]);
  const memberOf = new Set(ms.filter(live).map(m => m.orgId).filter(Boolean));
  const held = grants.filter(g => !g.pending && current({ start: g.start, end: g.end }));
  const orgIds = new Set<string>([...Array.from(memberOf), ...held.map(g => g.orgId).filter(Boolean)]);
  const out: Policy = { mfaFor: [], idleMinutes: DEFAULT_IDLE_MINUTES, maxHours: DEFAULT_MAX_HOURS, limitsFrom: [] };
  const roles = new Map<string, Promise<Doc | null>>();
  const role = (id: string) => { if (!roles.has(id)) { roles.set(id, store.records.get('functional_roles', id)); } return roles.get(id)!; };
  for (const orgId of Array.from(orgIds)) {
    const org = await store.records.get('organisations', orgId);
    if (!org) { continue; }
    const s = settingsOf(org), named = { orgId, name: org.name || orgId };
    let needs = s.mfa === 'everyone';
    if (s.mfa === 'signers-admins') {
      for (const g of held.filter(x => x.orgId === orgId)) {
        const r = g.roleId ? await role(g.roleId) : null;
        if ((r?.permissions || []).some((p: string) => SENSITIVE.includes(p))) { needs = true; break; }
      }
    }
    if (needs) { out.mfaFor.push(named); }
    if (s.idleMinutes < DEFAULT_IDLE_MINUTES || s.maxHours < DEFAULT_MAX_HOURS) {
      out.idleMinutes = Math.min(out.idleMinutes, s.idleMinutes);
      out.maxHours = Math.min(out.maxHours, s.maxHours);
      out.limitsFrom.push(named);
    }
  }
  return out;
}

// read at most 30 s ago: a policy change or a new grant takes effect within that
const policies = new Map<string, { at: number; p: Promise<Policy> }>();
function cachedPolicy(store: Store, uid: string): Promise<Policy> {
  const hit = policies.get(uid);
  if (hit && Date.now() - hit.at < 30000) { return hit.p; }
  const p = policyOf(store, uid);
  policies.set(uid, { at: Date.now(), p });
  p.catch(() => policies.delete(uid));
  return p;
}
const forgetPolicies = () => policies.clear();

/** Whether the sign-in had a second step: in Keycloak (acr mfa), or through company sign-in (its MFA counts). */
export const hadMfa = (caller: any) => caller?.acr === 'mfa' || /^company-/.test(String(caller?.idp || ''));
const viaCompany = (caller: any) => /^company-/.test(String(caller?.idp || ''));

// the last request of each session (sid): kept here, and in the store for the API's other instances
const seen = new Map<string, number>();
const TOUCH_MS = 60000;

/**
 * Whether this sign-in may make the request under its organisations' policies; null if so, else the refusal. `touch`:
 * the request counts as activity (a signed-in request; not the live connection signing in again by itself).
 */
export async function refusal(store: Store, caller: any, touch = true): Promise<AccessError | null> {
  const p = await cachedPolicy(store, caller.uid);
  const now = Date.now();
  const authTime = Number(caller.auth_time) * 1000;
  const tooOld = (since: number) => since && now - since > p.maxHours * 3600000
    ? Object.assign(new AccessError(401, `Your sign-in is more than ${p.maxHours} hours old: sign in again`), { code: 'session-expired' }) : null;
  // at most maxHours since the sign-in (auth_time; else since the API first saw the session, below)
  if (tooOld(authTime)) { return tooOld(authTime); }
  // idle: since the session's last request
  const sid = typeof caller.sid === 'string' && caller.sid ? caller.sid : null;
  if (sid) {
    // remembered here for a minute (fewer writes), then read again: the store has what all the API's instances saw
    let last = seen.get(sid), stored: Doc | null = null;
    if (last === undefined || now - last > TOUCH_MS) {
      stored = await store.records.get('session_activity', sid).catch(() => null);
      last = time(stored?.lastSeen) ?? undefined;
    }
    if (!authTime && tooOld(time(stored?.startedAt) || 0)) { return tooOld(time(stored?.startedAt) || 0); }
    if (last !== undefined && now - last > p.idleMinutes * 60000) {
      return Object.assign(new AccessError(401, 'You were away too long: sign in again'), { code: 'session-expired' });
    }
    if (touch && (last === undefined || now - last > TOUCH_MS)) {
      seen.set(sid, now);
      const rec = { uid: caller.uid, lastSeen: new Date(now), authTime: authTime ? new Date(authTime) : null };
      await (stored ? store.records.update('session_activity', sid, () => rec)
                    : store.records.create('session_activity', sid, { ...rec, startedAt: new Date(now) }).catch(() => store.records.update('session_activity', sid, () => rec)))
        .catch(e => console.warn('session activity', e?.message));
    }
  }
  if (p.mfaFor.length && !hadMfa(caller)) {
    const names = p.mfaFor.map(o => o.name).join(', ');
    const fromKeycloak = !!caller.acr;
    return Object.assign(new AccessError(401, fromKeycloak ? `${names} asks for a second step when you sign in (an authenticator app or a passkey)`
                                                           : `${names} asks for a second step when you sign in: use the new sign-in`), { code: 'mfa-required' });
  }
  return null;
}

/** The caller's own policy, for the app (its idle timer, the second step). */
export async function mine(store: Store, caller: any) {
  const p = await policyOf(store, caller.uid);
  let setUp: boolean | null = null;
  if (kc.keycloakConfigured() && caller.acr) {
    setUp = (await kc.credentialsOf(caller.uid).catch(() => [])).some(c => SECOND_STEPS.includes(c.type));
  }
  return {
    mfa: { required: p.mfaFor.length > 0, by: p.mfaFor, done: hadMfa(caller), viaCompanySignIn: viaCompany(caller), setUp },
    idleMinutes: p.idleMinutes, maxHours: p.maxHours, limitsFrom: p.limitsFrom,
    signedInAt: caller.auth_time ? new Date(Number(caller.auth_time) * 1000) : null,
  };
}

async function orgFor(store: Store, orgId: any): Promise<Doc> {
  const org = okId(orgId) ? await store.records.get('organisations', orgId) : null;
  if (!org) { throw new AccessError(404, 'Organisation not found'); }
  return org;
}

/** The organisation's settings and its people: who the policy asks for MFA, and who has a second step set up. */
export async function get(store: Store, uid: string, orgId: string) {
  const org = await orgFor(store, orgId);
  if (!(await can(uid, 'administer', { orgId }, 'organisation')) && !(await can(uid, 'manage-access', { orgId }))) {
    throw new AccessError(403, 'The organisation\'s administrators see its sign-in security');
  }
  const s = settingsOf(org);
  const ms = (await store.records.list('memberships', { orgId })).filter(live);
  const [grants, roles] = await Promise.all([store.records.list('role_grants', { orgId }), store.records.list('functional_roles', { orgId })]);
  const sensitive = new Set(roles.filter(r => (r.permissions || []).some((p: string) => SENSITIVE.includes(p))).map(r => r.id));
  const people: any[] = [];
  for (const m of ms.slice(0, 300)) {
    const u = await store.records.get('users', m.uid);
    const signsOrAdmin = grants.some(g => g.uid === m.uid && !g.pending && current({ start: g.start, end: g.end }) && sensitive.has(g.roleId));
    const needsMfa = s.mfa === 'everyone' || (s.mfa === 'signers-admins' && signsOrAdmin);
    let hasMfa: boolean | null = null;
    if (kc.keycloakConfigured()) { hasMfa = (await kc.credentialsOf(m.uid).catch(() => [])).some(c => SECOND_STEPS.includes(c.type)); }
    people.push({ uid: m.uid, name: u?.displayName || u?.email || m.uid, email: u?.email || null, type: m.type, signsOrAdmin, needsMfa, hasMfa,
                  companySignIn: m.source === 'company-sign-in' || !!org.sso?.kcOrgId && (org.sso?.domains || []).some((d: any) => d.verified && String(u?.email || '').endsWith(`@${d.name}`)) });
  }
  people.sort((a, b) => Number(b.needsMfa) - Number(a.needsMfa) || String(a.name).localeCompare(String(b.name)));
  return { ...s, defaults: { idleMinutes: DEFAULT_IDLE_MINUTES, maxHours: DEFAULT_MAX_HOURS }, people,
           mayChange: await can(uid, 'administer', { orgId }, 'organisation'), keycloak: kc.keycloakConfigured() };
}

export async function update(store: Store, uid: string, orgId: string, body: any) {
  const org = await orgFor(store, orgId);
  if (!(await can(uid, 'administer', { orgId }, 'organisation'))) { throw new AccessError(403, 'The organisation\'s administrators set its sign-in security'); }
  const b = fromWire(body || {});
  const next = { ...(org.security || {}) };
  if (b.mfa !== undefined) {
    if (!(MFA_POLICIES as readonly string[]).includes(b.mfa)) { throw bad('MFA is off, signers-admins or everyone'); }
    next.mfa = b.mfa;
  }
  if (b.idleMinutes !== undefined) {
    const n = Math.round(Number(b.idleMinutes));
    if (!(n >= 5 && n <= DEFAULT_IDLE_MINUTES)) { throw bad(`Idle time is 5 minutes to ${DEFAULT_IDLE_MINUTES / 60} hours`); }
    next.idleMinutes = n;
  }
  if (b.maxHours !== undefined) {
    const n = Math.round(Number(b.maxHours));
    if (!(n >= 1 && n <= DEFAULT_MAX_HOURS)) { throw bad(`A sign-in lasts 1 hour to ${DEFAULT_MAX_HOURS / 24} days`); }
    next.maxHours = n;
  }
  next.updatedBy = uid; next.updatedAt = new Date();
  await store.records.update('organisations', orgId, () => ({ security: next }));
  forget(`org:${orgId}`);
  forgetPolicies();
  return get(store, uid, orgId);
}

/** Remove someone's second steps (a lost phone or key): only an employee or contractor of this organisation. */
export async function resetMfa(store: Store, uid: string, orgId: string, who: string) {
  await orgFor(store, orgId);
  if (!(await can(uid, 'manage-access', { orgId }))) { throw new AccessError(403, 'Those who manage access reset someone\'s second step'); }
  const m = (await store.records.list('memberships', { orgId, uid: who })).find(live);
  if (!m || m.type === 'guest') { throw new AccessError(404, 'Not one of the organisation\'s people'); }
  if (!kc.keycloakConfigured()) { throw new AccessError(409, 'The sign-in service isn\'t set up here'); }
  const removed = await kc.removeCredentials(who, SECOND_STEPS);
  const u = await store.records.get('users', who), by = await store.records.get('users', uid);
  if (u?.email) {
    await store.records.add('mail', { to: [u.email], message: {
      subject: 'Your deepdive second sign-in step was reset',
      html: `${esc(by?.displayName || 'An administrator')} reset your second sign-in step (an authenticator app or a passkey) for deepdive. `
        + 'The next time you sign in and it is needed, you set up a new one.<br><br>If you didn\'t ask for this, tell your administrator.',
    } });
  }
  return { removed };
}

export function securityRoutes(store: Store) {
  const orgs = Router(), me = Router();
  const uid = (res: any): string => res.locals.uid;
  orgs.get('/:orgId/security', handler(async (req, res) => { res.json(await get(store, uid(res), req.params.orgId)); }));
  orgs.patch('/:orgId/security', handler(async (req, res) => { res.json(await update(store, uid(res), req.params.orgId, req.body)); }));
  orgs.delete('/:orgId/members/:uid/mfa', handler(async (req, res) => { res.json(await resetMfa(store, uid(res), req.params.orgId, req.params.uid)); }));
  me.get('/session', handler(async (req, res) => { res.json(await mine(store, res.locals.caller || { uid: uid(res) })); }));
  return { orgs, me };
}
