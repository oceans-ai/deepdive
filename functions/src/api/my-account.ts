/**
 * One's own account, in the app (onboarding O4; frontend user-profile, "Sign-in and security"): Keycloak keeps it,
 * the API reads and changes it with its admin client, so nobody needs Keycloak's own account pages (switched off).
 *
 *   GET    /v1/me/account                 email, names, password (set, since), second steps, sessions, company sign-in
 *   PATCH  /v1/me/account   { firstName, lastName }     names (Keycloak and the profile's displayName)
 *   POST   /v1/me/password  { current, next, otp? }     checked against the current one (409 otp-needed: their code too)
 *   DELETE /v1/me/second-steps/:id        one authenticator or passkey removed (adding one: Keycloak's set-up step,
 *                                         which the app starts with kc_action)
 *   DELETE /v1/me/sessions/:id            signed out of one session (another device)
 *   POST   /v1/me/sessions/others         signed out everywhere but here
 *
 * The support contact (shown in the help menu): an organisation's own for its people (set by its administrators), else
 * the installation's (what its operators set, else its first operator's email).
 *
 *   GET    /v1/me/organisations           the organisations one works for, and which is home (the app opens there)
 *   PUT    /v1/me/home { orgId }          work in another of them
 *   GET    /v1/support?org=               { email, name, url, from }   (signed in): the organisation's own (Admin ›
 *                                  Organisation) for its people, else the installation's
 *   PUT    /v1/operator/support { email, name?, url? }           (operators)
 */
import { Router } from 'express';
import { AccessError, membershipIn } from '../access';
import * as kc from '../identity/keycloak-admin';
import { Store } from './store';
import { handler } from './http';
import { isOperator } from './operator';

const SECOND_STEPS = ['otp', 'webauthn', 'webauthn-passwordless'];
const bad = (m: string) => new AccessError(400, m);
const text = (v: any, n = 200) => (typeof v === 'string' ? v : '').trim().slice(0, n);
const okId = (v: any) => typeof v === 'string' && /^[A-Za-z0-9._@-]{1,200}$/.test(v);
const when = (ms?: number) => (ms ? new Date(ms) : null);

function needKeycloak() {
  if (!kc.keycloakConfigured()) { throw new AccessError(501, 'Sign-in (Keycloak) isn\'t set up for this installation'); }
}

export async function account(caller: any) {
  needKeycloak();
  const [u, creds, sessions, linked] = await Promise.all([kc.userOf(caller.uid), kc.credentialsOf(caller.uid), kc.sessionsOf(caller.uid), kc.linkedProviders(caller.uid)]);
  if (!u) { throw new AccessError(404, 'No sign-in account'); }
  const password = creds.find(c => c.type === 'password');
  return {
    email: u.email || null, emailVerified: !!u.emailVerified, firstName: u.firstName || '', lastName: u.lastName || '',
    password: { set: !!password, since: when(password?.createdDate) },
    secondSteps: creds.filter(c => SECOND_STEPS.includes(c.type))
      .map(c => ({ id: c.id, type: c.type, label: c.userLabel || null, created: when(c.createdDate) })),
    sessions: sessions.map(s => ({ id: s.id, ip: s.ipAddress || null, started: when(s.start), lastUsed: when(s.lastAccess),
                                   current: s.id === caller.sid, apps: Object.values(s.clients || {}) }))
      .sort((a, b) => Number(b.current) - Number(a.current) || +(b.lastUsed || 0) - +(a.lastUsed || 0)),
    companySignIn: linked.filter(p => p.startsWith('company-')),
    otherSignIn: linked.filter(p => !p.startsWith('company-')),
  };
}

export async function setNames(store: Store, caller: any, b: any) {
  needKeycloak();
  const first = text(b?.firstName, 100), last = text(b?.lastName, 100);
  if (!first && !last) { throw bad('A name (firstName, lastName)'); }
  await kc.setNames(caller.uid, first, last);
  await store.records.update('users', caller.uid, () => ({ displayName: [first, last].filter(Boolean).join(' ') })).catch(() => null);
  return { ok: true };
}

export async function changePassword(caller: any, b: any) {
  needKeycloak();
  const current = typeof b?.current === 'string' ? b.current : '', next = typeof b?.next === 'string' ? b.next : '';
  if (!current || !next) { throw bad('Your current password and the new one'); }
  if (next === current) { throw bad('The new password is the same as the current one'); }
  const u = await kc.userOf(caller.uid);
  if (!u) { throw new AccessError(404, 'No sign-in account'); }
  const ok = await kc.checkPassword(u.username || u.email, current, text(b?.otp, 12) || undefined);
  if (ok === 'otp') { const e = new AccessError(409, 'Enter the code from your authenticator app too'); e.code = 'otp-needed'; throw e; }
  if (ok === 'wrong') { throw new AccessError(403, b?.otp ? 'That password or code isn\'t right' : 'That isn\'t your current password'); }
  const why = await kc.setPassword(caller.uid, next);
  if (why) { throw bad(/policy|invalid/i.test(why) ? `The new password isn't allowed: ${why}` : why); }
  return { ok: true };
}

export async function removeSecondStep(caller: any, id: string) {
  needKeycloak();
  const mine = (await kc.credentialsOf(caller.uid)).find(c => c.id === id && SECOND_STEPS.includes(c.type));
  if (!mine) { throw new AccessError(404, 'Not one of your second steps'); }
  await kc.removeCredential(caller.uid, id);
  return { ok: true };
}

export async function endSession(caller: any, id: string) {
  needKeycloak();
  if (id === caller.sid) { throw bad('That is this session: sign out instead'); }
  if (!(await kc.sessionsOf(caller.uid)).some(s => s.id === id)) { throw new AccessError(404, 'Not one of your sessions'); }
  await kc.endSession(id);
  return { ok: true };
}

export async function endOtherSessions(caller: any) {
  needKeycloak();
  const others = (await kc.sessionsOf(caller.uid)).filter(s => s.id !== caller.sid);
  for (const s of others) { await kc.endSession(s.id); }
  return { ended: others.length };
}

// ---------- the support contact

/** The support contact someone sees: their organisation's own (Admin › Organisation), else the installation's. */
export async function support(store: Store, uid?: string | null, orgId?: string | null) {
  if (uid && orgId && okId(orgId)) {
    const org: any = await store.records.get('organisations', orgId).catch(() => null);
    const mine = org && ((org.memberIds || []).includes(uid) || !!(await membershipIn(orgId, uid).catch(() => null)));
    if (mine && org.support?.email) {
      return { email: org.support.email, name: org.support.name || null, url: org.support.url || null, set: true, from: 'organisation', orgName: org.name || null };
    }
  }
  const set = await store.records.get('installation', 'support');
  if (set?.email) { return { email: set.email, name: set.name || null, url: set.url || null, set: true, from: 'installation' }; }
  const first = (await store.records.list('operators')).sort((a, b) => +new Date(a.createdAt || 0) - +new Date(b.createdAt || 0))[0];
  return { email: first?.email || null, name: null, url: null, set: false, from: 'installation' };
}

/** A support contact from a form (the installation's, or an organisation's): checked. */
export function supportFrom(b: any): { email: string, name: string | null, url: string | null } {
  const email = text(b?.email, 254).toLowerCase();
  if (!/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(email)) { throw bad('Enter a valid support email address'); }
  const url = text(b?.url, 300);
  if (url && !/^https:\/\/[^\s]+$/.test(url)) { throw bad('A web address starting https://'); }
  return { email, name: text(b?.name, 120) || null, url: url || null };
}

/** The installation's (its operators; and the first run, before there are any). */
export async function saveSupport(store: Store, uid: string, b: any) {
  const rec = { ...supportFrom(b), updatedAt: new Date(), updatedBy: uid };
  if (await store.records.get('installation', 'support')) { await store.records.update('installation', 'support', () => rec); }
  else { await store.records.create('installation', 'support', rec); }
}

export async function setSupport(store: Store, uid: string, b: any) {
  if (!(await isOperator(store, uid))) { throw new AccessError(403, 'Only this installation\'s operators'); }
  await saveSupport(store, uid, b);
  return support(store);
}

// ---------- the organisation one works in (home)

/** The organisations someone works for (an active membership as staff, or before roles and grants, a member), and
 *  which is their home: the one the app opens in. */
export async function myOrganisations(store: Store, uid: string) {
  const me: any = await store.records.get('users', uid).catch(() => null);
  const ids = new Set<string>((await store.records.list('memberships', { uid })).filter((m: any) => m.status === 'active' && m.type !== 'guest').map((m: any) => m.orgId));
  if (me?.domain) { ids.add(me.domain); }
  const out: any[] = [];
  for (const id of ids) {
    const o: any = await store.records.get('organisations', id).catch(() => null);
    if (o && !o.deleted) {
      out.push({ id, name: o.name || id, sample: !!o.sample, home: id === me?.domain });
    }
  }
  return { organisations: out.sort((a, b) => Number(b.home) - Number(a.home) || String(a.name).localeCompare(b.name)) };
}

/** Work in another of one's organisations (the app opens there). */
export async function setHome(store: Store, uid: string, orgId: string) {
  const mine = (await myOrganisations(store, uid)).organisations;
  if (!mine.some((o: any) => o.id === orgId)) { throw new AccessError(403, 'You work for that organisation only once you are a member'); }
  await store.records.update('users', uid, () => ({ domain: orgId }));
  return myOrganisations(store, uid);
}

export function myAccountRoutes(store: Store) {
  const me = Router(), sup = Router(), op = Router();
  const caller = (res: any) => res.locals.caller || { uid: res.locals.uid };
  me.get('/account', handler(async (_req, res) => { res.json(await account(caller(res))); }));
  me.get('/organisations', handler(async (_req, res) => { res.json(await myOrganisations(store, res.locals.uid)); }));
  me.put('/home', handler(async (req, res) => { res.json(await setHome(store, res.locals.uid, String(req.body?.orgId || ''))); }));
  me.patch('/account', handler(async (req, res) => { res.json(await setNames(store, caller(res), req.body)); }));
  me.post('/password', handler(async (req, res) => { res.json(await changePassword(caller(res), req.body)); }));
  me.delete('/second-steps/:id', handler(async (req, res) => { res.json(await removeSecondStep(caller(res), req.params.id)); }));
  me.post('/sessions/others', handler(async (_req, res) => { res.json(await endOtherSessions(caller(res))); }));
  me.delete('/sessions/:id', handler(async (req, res) => { res.json(await endSession(caller(res), req.params.id)); }));
  sup.get('/', handler(async (req: any, res) => { res.json(await support(store, res.locals.uid, typeof req.query.org === 'string' ? req.query.org : null)); }));
  op.put('/support', handler(async (req, res) => { res.json(await setSupport(store, res.locals.uid, req.body)); }));
  return { me, support: sup, operator: op };
}
